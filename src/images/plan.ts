/**
 * Image normalization planner — pure TS, no RN imports, testable under Bun.
 *
 * Given a BookMeta and the unzipped epub entries, produce one ImagePlanItem
 * per manifest image: what to do with it, its intrinsic dimensions, and
 * whether it may ever be tinted with the theme ink.
 *
 * Tinting policy (approved): tintable only when explicitly marked
 * (epub:type="se:image.color-depth.black-on-transparent" on an <img>) or when
 * a conservative SVG scan proves the art is monochrome (no gradients, no
 * non-black fill/stroke/color values, has <path>). Color art and raster
 * images are never tintable.
 */

import type { BookMeta } from '../epub/types';
import { resolvePath } from '../epub/parse';
import { imageDimensions, type Dimensions } from './dimensions';

export const RASTER_CAP_PX = 2048;

export type ImageAction = 'rasterize-svg' | 'pass-through' | 'convert';

export interface ImagePlanItem {
  /** manifest item id */
  id: string;
  /** zip entry path of the source */
  zipPath: string;
  mediaType: string;
  action: ImageAction;
  /** file name in the book image cache (extension included) */
  cacheName: string;
  /** intrinsic size; for SVG this is the viewBox / declared size */
  intrinsic?: Dimensions;
  /** rasterization target (action === rasterize-svg | convert) */
  rasterWidth?: number;
  rasterHeight?: number;
  tintable: boolean;
  tintSource: 'marked' | 'scan' | 'none';
  sourceBytes: number;
}

export interface ImagePlan {
  items: ImagePlanItem[];
  warnings: string[];
}

// ---------------------------------------------------------------- svg sizes

function svgIntrinsic(svgText: string): Dimensions | undefined {
  const vb = /viewBox\s*=\s*["']\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)\s*["']/.exec(
    svgText,
  );
  if (vb) {
    const w = Number.parseFloat(vb[3]);
    const h = Number.parseFloat(vb[4]);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  const wAttr = /<svg\b[^>]*\bwidth\s*=\s*["']([\d.]+)/.exec(svgText);
  const hAttr = /<svg\b[^>]*\bheight\s*=\s*["']([\d.]+)/.exec(svgText);
  if (wAttr && hAttr) {
    const w = Number.parseFloat(wAttr[1]);
    const h = Number.parseFloat(hAttr[1]);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  return undefined;
}

function scaleToCap(w: number, h: number, cap = RASTER_CAP_PX): Dimensions {
  const longest = Math.max(w, h);
  const s = longest > cap ? cap / longest : 1;
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

// ------------------------------------------------------------- tintability

const BLACK_VALUES = new Set([
  'black',
  '#000',
  '#000000',
  'none',
  'currentColor',
  'transparent',
]);

/** Conservative scan: is this SVG monochrome ink-on-transparent? */
function svgScanTintable(svgText: string): boolean {
  // an embedded raster or a CSS <style> block can carry colors we cannot see
  // from attributes alone (covers do both) — never tint those
  if (/<image[\s>]/i.test(svgText)) return false;
  if (/<style[\s>]/i.test(svgText)) return false;
  if (/<(linear|radial)Gradient/i.test(svgText)) return false;
  if (!/<path[\s>]/i.test(svgText)) return false;
  // every fill/stroke/color value must be a known "black-ish" value
  const colorAttrs =
    svgText.match(/\b(?:fill|stroke|color|stop-color|flood-color)\s*=\s*["']([^"']*)["']/gi) ?? [];
  for (const attr of colorAttrs) {
    const value = /["']([^"']*)["']\s*$/.exec(attr)?.[1]?.trim().toLowerCase() ?? '';
    if (!BLACK_VALUES.has(value)) return false;
  }
  return true;
}

function attrOfTag(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag);
  return m ? m[1] : undefined;
}

/** Map of zip path → tintable-via-marker for images referenced from chapters. */
function markedImages(
  meta: BookMeta,
  files: Record<string, Uint8Array>,
): Map<string, true> {
  const marked = new Map<string, true>();
  const decoder = new TextDecoder();
  for (const item of Object.values(meta.manifest)) {
    if (item.mediaType !== 'application/xhtml+xml') continue;
    const bytes = files[item.path];
    if (!bytes) continue;
    const html = decoder.decode(bytes);
    const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
    for (const tag of imgTags) {
      const type = attrOfTag(tag, 'epub:type') ?? '';
      if (!/black-on-transparent/i.test(type)) continue;
      const src = attrOfTag(tag, 'src');
      if (!src) continue;
      const file = src.split('#')[0];
      // src resolves against the chapter file's own directory, not the OPF dir
      const itemDir = item.path.includes('/')
        ? item.path.slice(0, item.path.lastIndexOf('/'))
        : '';
      marked.set(resolvePath(itemDir, file), true);
    }
  }
  return marked;
}

// ------------------------------------------------------------------- main

export function buildImagePlan(
  meta: BookMeta,
  files: Record<string, Uint8Array>,
): ImagePlan {
  const warnings: string[] = [];
  const marked = markedImages(meta, files);
  const items: ImagePlanItem[] = [];
  const decoder = new TextDecoder();

  for (const ref of Object.values(meta.manifest)) {
    if (!ref.mediaType.startsWith('image/')) continue;
    const bytes = files[ref.path];
    if (!bytes) {
      warnings.push(`image missing from zip: ${ref.path}`);
      continue;
    }
    const base = ref.path.split('/').pop() ?? ref.id;
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;

    const isSvg = ref.mediaType === 'image/svg+xml';
    const passThrough =
      ref.mediaType === 'image/png' ||
      ref.mediaType === 'image/jpeg' ||
      ref.mediaType === 'image/gif';

    const item: ImagePlanItem = {
      id: ref.id,
      zipPath: ref.path,
      mediaType: ref.mediaType,
      action: isSvg ? 'rasterize-svg' : passThrough ? 'pass-through' : 'convert',
      cacheName: passThrough ? base : `${stem}.png`,
      tintable: false,
      tintSource: 'none',
      sourceBytes: bytes.byteLength,
    };

    if (isSvg) {
      const svgText = decoder.decode(bytes);
      item.intrinsic = svgIntrinsic(svgText);
      if (!item.intrinsic) {
        warnings.push(`svg without usable size, rasterizing at 1024×1024: ${ref.path}`);
        item.intrinsic = { width: 1024, height: 1024 };
      }
      const target = scaleToCap(item.intrinsic.width, item.intrinsic.height);
      item.rasterWidth = target.width;
      item.rasterHeight = target.height;
      if (marked.has(ref.path)) {
        item.tintable = true;
        item.tintSource = 'marked';
      } else if (svgScanTintable(svgText)) {
        item.tintable = true;
        item.tintSource = 'scan';
      }
    } else if (passThrough) {
      item.intrinsic = imageDimensions(bytes);
      if (!item.intrinsic) {
        warnings.push(`could not read intrinsic dimensions: ${ref.path}`);
      }
    } else {
      // convert (bmp/webp): WebView canvas path
      const dims = imageDimensions(bytes);
      if (dims) {
        item.intrinsic = dims;
        const target = scaleToCap(dims.width, dims.height);
        item.rasterWidth = target.width;
        item.rasterHeight = target.height;
      } else {
        warnings.push(`unknown dims for conversion, using 1024×1024: ${ref.path}`);
        item.intrinsic = { width: 1024, height: 1024 };
        item.rasterWidth = 1024;
        item.rasterHeight = 1024;
      }
    }

    items.push(item);
  }

  return { items, warnings };
}
