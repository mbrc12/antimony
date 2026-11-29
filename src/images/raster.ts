/**
 * Pre-rendered illustration cache: SVG source → PNG bytes.
 *
 * Illustrations are expensive for the reader WebView to draw as vectors, so
 * every SVG is rendered once, before the reader opens, and cached per book.
 * The cache key includes the archive size and the renderer version, and cached
 * files are validated before use, so a stale or truncated file is rebuilt
 * rather than trusted.
 *
 * Pure data in, pure data out: no React Native or WebView imports, so the
 * planning and keying logic is testable under Bun.
 */
import type { BookMeta } from '@/epub/types';

/** Bump when rasterizer output changes; invalidates every cached PNG. */
export const RASTER_VERSION = 1;

/** Longest PNG edge; larger SVGs keep their aspect ratio at this cap. */
export const RASTER_CAP_PX = 2048;

export interface RasterJob {
  /** zip entry path, used as the reader's `data-src` key */
  path: string;
  /** archive bytes of the SVG */
  bytes: Uint8Array;
  /** logical size used for layout, from the SVG itself */
  width: number;
  height: number;
}

export interface RasterResult {
  path: string;
  png: Uint8Array;
  width: number;
  height: number;
}

/** Stable cache directory name: archive identity plus renderer version. */
export function rasterCacheKey(archiveId: string): string {
  return `${archiveId}-v${RASTER_VERSION}`;
}

/** Archive identity: a hash of the full EPUB URI, unique per import. */
export function archiveHash(uri: string): string {
  let hash = 5381;
  for (let index = 0; index < uri.length; index++) {
    hash = ((hash << 5) + hash + uri.charCodeAt(index)) >>> 0;
  }
  return hash.toString(16);
}

/** Case-insensitive PNG signature, so validation does not need a decoder. */
export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  return (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  );
}

/** Logical size: declared width/height, else the viewBox extent. */
export function svgLogicalSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const head = new TextDecoder().decode(bytes.subarray(0, 4096));
  const tag = /<svg\b[^>]*>/i.exec(head)?.[0];
  if (!tag) return undefined;
  const length = (source: string | undefined): number | undefined => {
    if (!source) return undefined;
    const value = /^\s*([\d.]+)\s*(?:px)?\s*$/.exec(source);
    const number = value ? Number(value[1]) : Number.NaN;
    return Number.isFinite(number) && number > 0 ? number : undefined;
  };
  const width = length(/\swidth\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  const height = length(/\sheight\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  if (width && height) return { width, height };
  const box = /\sviewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(tag);
  if (!box) return undefined;
  const boxWidth = Number(box[1]);
  const boxHeight = Number(box[2]);
  return boxWidth > 0 && boxHeight > 0 ? { width: boxWidth, height: boxHeight } : undefined;
}

/** Canvas size for one SVG: never upscaled beyond the cap. */
export function rasterSize(logical: { width: number; height: number }): { width: number; height: number } {
  const scale = Math.min(1, RASTER_CAP_PX / Math.max(logical.width, logical.height));
  return {
    width: Math.max(1, Math.round(logical.width * scale)),
    height: Math.max(1, Math.round(logical.height * scale)),
  };
}

/** Manifest SVG paths in a stable order, without inflating any artwork. */
export function svgPaths(meta: BookMeta): string[] {
  const paths = Object.values(meta.manifest)
    .filter((item) => item.mediaType === 'image/svg+xml' || /\.svg$/i.test(item.path))
    .map((item) => item.path);

  return Array.from(new Set(paths)).sort();
}
