/**
 * Materialize a book's images into the cache: rasterize SVG, pass rasters
 * through, record dimensions. Runs on-device via expo-file-system; the plan
 * itself is built by the pure planner (plan.ts).
 */

import { unzipSync } from 'fflate';
import { Directory, File, Paths } from 'expo-file-system';
import type { BookMeta } from '../epub/types';
import { buildImagePlan, type ImageAction, type ImagePlanItem } from './plan';
import { base64ToBytes, bytesToBase64 } from './base64';

export interface RasterizeFn {
  (req: { dataUrl: string; width: number; height: number }): Promise<Uint8Array>;
}

export interface ImageResult {
  id: string;
  /** manifest id → cache entry name */
  cacheName: string;
  /** file:// URI of the cache entry */
  cacheUri?: string;
  action: ImageAction;
  width?: number;
  height?: number;
  tintable: boolean;
  status: 'written' | 'cached' | 'failed';
  error?: string;
}

export interface ImageImportReport {
  bookId: string;
  cacheDir: string;
  results: ImageResult[];
  warnings: string[];
  counts: { written: number; cached: number; failed: number; tintable: number };
  /** manifest id → result, for the content model to consume */
  byId: Record<string, ImageResult>;
}

/** Stable per-book cache identity: djb2 of the EPUB identifier (or OPF path). */
export function bookCacheId(meta: BookMeta): string {
  const source = meta.identifier ?? meta.opfPath;
  let h = 5381;
  for (let i = 0; i < source.length; i++) {
    h = ((h << 5) + h + source.charCodeAt(i)) >>> 0;
  }
  return h.toString(16);
}

function svgDataUrl(svgText: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
}

export async function materializeImages(opts: {
  zipBytes: Uint8Array;
  meta: BookMeta;
  rasterize: RasterizeFn;
  bookId?: string;
  force?: boolean;
}): Promise<ImageImportReport> {
  const { zipBytes, meta, rasterize } = opts;
  const bookId = opts.bookId ?? bookCacheId(meta);

  const files = unzipSync(zipBytes);
  const plan = buildImagePlan(meta, files);
  const warnings = [...plan.warnings];

  const dir = new Directory(Paths.cache, 'images', bookId);
  dir.create({ intermediates: true, idempotent: true });

  const results: ImageResult[] = [];
  const byId: Record<string, ImageResult> = {};
  let written = 0;
  let cached = 0;
  let failed = 0;
  let tintableCount = 0;
  const decoder = new TextDecoder();

  for (const item of plan.items) {
    const result = await materializeOne(item, files, dir, rasterize, decoder, opts.force ?? false);
    byId[item.id] = result;
    results.push(result);
    if (result.status === 'written') written++;
    else if (result.status === 'cached') cached++;
    else {
      failed++;
      warnings.push(`${item.zipPath}: ${result.error}`);
    }
    if (result.tintable) tintableCount++;
  }

  return {
    bookId,
    cacheDir: dir.uri,
    results,
    warnings,
    counts: { written, cached, failed, tintable: tintableCount },
    byId,
  };
}

async function materializeOne(
  item: ImagePlanItem,
  files: Record<string, Uint8Array>,
  dir: Directory,
  rasterize: RasterizeFn,
  decoder: TextDecoder,
  force: boolean,
): Promise<ImageResult> {
  const base: ImageResult = {
    id: item.id,
    cacheName: item.cacheName,
    action: item.action,
    width: item.intrinsic?.width,
    height: item.intrinsic?.height,
    tintable: item.tintable,
    status: 'failed',
  };

  const file = new File(dir, item.cacheName);
  if (!force && file.info().exists) {
    return { ...base, cacheUri: file.uri, status: 'cached' };
  }

  try {
    const source = files[item.zipPath];
    if (!source) throw new Error('missing from zip');

    let bytes: Uint8Array;
    if (item.action === 'pass-through') {
      bytes = source;
    } else {
      const dataUrl =
        item.action === 'rasterize-svg'
          ? svgDataUrl(decoder.decode(source))
          : `data:${item.mediaType};base64,${bytesToBase64(source)}`;
      const png = await rasterize({
        dataUrl,
        width: item.rasterWidth ?? 1024,
        height: item.rasterHeight ?? 1024,
      });
      if (png.length < 8) throw new Error('rasterizer returned empty PNG');
      bytes = png;
    }

    file.write(bytes);
    return {
      ...base,
      cacheUri: file.uri,
      width: item.rasterWidth ?? item.intrinsic?.width,
      height: item.rasterHeight ?? item.intrinsic?.height,
      status: 'written',
    };
  } catch (e) {
    return { ...base, status: 'failed', error: e instanceof Error ? e.message : String(e) };
  }
}

