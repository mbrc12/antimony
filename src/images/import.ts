/**
 * Image pipeline — raw extraction to the per-book cache.
 *
 * The reading WebView (WebKit) renders SVG natively, so the reader's import
 * step is a byte-for-byte copy: unzip → plan → write each manifest image to
 * `<cache>/images/<bookId>/` under its original name. The planner also
 * records intrinsic dimensions and the tintable flag per image.
 *
 * (A WebView-based SVG→PNG rasterizer existed for the reading path until the
 * WebView-rendering pivot; it lives in git history — commit e8de002 — for
 * the day a non-WebView surface (library covers, AI image input) needs it.)
 */

import { Directory, File, Paths } from 'expo-file-system';
import type { BookMeta } from '../epub/types';
import { buildImagePlan } from './plan';

// ─────────────────────────────────────────────── cache identity

/** Stable per-book cache identity: djb2 of the EPUB identifier (or OPF path). */
export function bookCacheId(meta: BookMeta): string {
  const source = meta.identifier ?? meta.opfPath;
  let h = 5381;
  for (let i = 0; i < source.length; i++) {
    h = ((h << 5) + h + source.charCodeAt(i)) >>> 0;
  }
  return h.toString(16);
}

// ─────────────────────────────────────────────── extraction

export interface ExtractedImageResult {
  id: string;
  /** cache file name — the ORIGINAL zip basename (svg stays svg) */
  cacheName: string;
  cacheUri?: string;
  width?: number;
  height?: number;
  tintable: boolean;
  status: 'written' | 'cached' | 'failed';
  error?: string;
}

export interface RawImageReport {
  cacheDir: string;
  byId: Record<string, ExtractedImageResult>;
  counts: { written: number; cached: number; failed: number; tintable: number };
  warnings: string[];
}

/**
 * Extract every manifest image RAW to the per-book cache dir. Idempotent:
 * existing files are kept (status 'cached'), so re-opens are fast.
 */
export async function extractImages(opts: {
  files: Record<string, Uint8Array>;
  meta: BookMeta;
  bookId?: string;
  force?: boolean;
}): Promise<RawImageReport> {
  const bookId = opts.bookId ?? bookCacheId(opts.meta);
  const { files, meta, force } = opts;

  const plan = buildImagePlan(meta, files);
  const warnings = [...plan.warnings];

  const dir = new Directory(Paths.cache, 'images', bookId);
  dir.create({ intermediates: true, idempotent: true });

  const byId: Record<string, ExtractedImageResult> = {};
  let written = 0;
  let cached = 0;
  let failed = 0;
  let tintableCount = 0;

  for (const item of plan.items) {
    const base: ExtractedImageResult = {
      id: item.id,
      cacheName: item.zipPath.split('/').pop() ?? item.id,
      width: item.intrinsic?.width,
      height: item.intrinsic?.height,
      tintable: item.tintable,
      status: 'failed',
    };

    if (item.tintable) tintableCount++;

    const source = files[item.zipPath];
    if (!source) {
      warnings.push(`${item.zipPath}: missing from zip`);
      failed++;
      byId[item.id] = base;
      continue;
    }

    const file = new File(dir, base.cacheName);
    if (!force && file.info().exists) {
      byId[item.id] = { ...base, cacheUri: file.uri, status: 'cached' };
      cached++;
      continue;
    }

    try {
      file.write(source);
      byId[item.id] = { ...base, cacheUri: file.uri, status: 'written' };
      written++;
    } catch (e) {
      warnings.push(`${item.zipPath}: ${e instanceof Error ? e.message : String(e)}`);
      byId[item.id] = { ...base, status: 'failed', error: String(e) };
      failed++;
    }
  }

  return {
    cacheDir: dir.uri,
    byId,
    counts: { written, cached, failed, tintable: tintableCount },
    warnings,
  };
}
