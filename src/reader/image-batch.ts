/**
 * Image data for one neighbourhood of the book.
 *
 * The document uses available dimension hints for `<img data-src>` elements.
 * Bytes are delivered near the visible page; image load or error, not the
 * batch acknowledgment, determines when their layout has settled.
 */
import { fromByteArray } from 'base64-js';
import type { BookMeta } from '@/epub/types';
import type { ReadEntry } from './content';
import { isPng } from '@/images/raster';

export interface ImageBatchEntry {
  path: string;
  dataUrl: string;
}

const MEDIA_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
};

export function mediaTypeOf(meta: BookMeta, path: string): string | undefined {
  const manifest = Object.values(meta.manifest).find((resource) => resource.path === path);
  if (manifest?.mediaType.startsWith('image/')) return manifest.mediaType;
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return MEDIA_BY_EXTENSION[extension];
}

/**
 * Bytes as they should be delivered: pre-rendered PNGs replace their SVG
 * source, so the MIME type must follow the bytes, not the original path.
 */
export function deliveredImage(meta: BookMeta, path: string, bytes: Uint8Array): { mediaType: string; bytes: Uint8Array } | undefined {
  if (isPng(bytes)) return { mediaType: 'image/png', bytes };
  const mediaType = mediaTypeOf(meta, path);
  return mediaType ? { mediaType, bytes } : undefined;
}

/**
 * Paths used by any of `chapters`, in document order and capped, with their
 * data URLs. Missing or unreachable entries are skipped, not thrown.
 */
export interface ImageBatchResult {
  entries: ImageBatchEntry[];
  /** Eligible paths that cannot currently be read or typed as images. */
  unavailablePaths: string[];
}

export function chapterImageBatchResult(args: {
  meta: BookMeta;
  imageChapters: Map<string, Set<number>>;
  readImage: ReadEntry;
  chapters: number[];
  cap?: number;
  /** Paths already delivered or known unavailable in the current document. */
  excludedPaths?: ReadonlySet<string>;
  /** Arbitrary paths to try before the chapter neighborhood. */
  priorityPaths?: readonly string[];
}): ImageBatchResult {
  const { meta, imageChapters, readImage, chapters, cap = 12, excludedPaths, priorityPaths = [] } = args;
  const entries: ImageBatchEntry[] = [];
  const unavailablePaths: string[] = [];
  const seen = new Set(excludedPaths);
  if (cap <= 0) return { entries, unavailablePaths };
  for (const path of priorityPaths) {
    if (entries.length >= cap) return { entries, unavailablePaths };
    if (seen.has(path)) continue;
    seen.add(path);
    const source = readImage(path);
    const delivered = source ? deliveredImage(meta, path, source) : undefined;
    if (!delivered) {
      unavailablePaths.push(path);
      continue;
    }
    entries.push({ path, dataUrl: `data:${delivered.mediaType};base64,${fromByteArray(delivered.bytes)}` });
  }
  for (const chapter of chapters) {
    for (const [path, owners] of imageChapters) {
      if (entries.length >= cap) return { entries, unavailablePaths };
      if (seen.has(path) || !owners.has(chapter)) continue;
      seen.add(path);
      const source = readImage(path);
      const delivered = source ? deliveredImage(meta, path, source) : undefined;
      if (!delivered) {
        unavailablePaths.push(path);
        continue;
      }
      entries.push({ path, dataUrl: `data:${delivered.mediaType};base64,${fromByteArray(delivered.bytes)}` });
    }
  }
  return { entries, unavailablePaths };
}

export function chapterImageBatch(args: {
  meta: BookMeta;
  imageChapters: Map<string, Set<number>>;
  readImage: ReadEntry;
  chapters: number[];
  cap?: number;
  /** Paths already delivered to the current document. */
  deliveredPaths?: ReadonlySet<string>;
}): ImageBatchEntry[] {
  return chapterImageBatchResult({ ...args, excludedPaths: args.deliveredPaths }).entries;
}

/**
 * Tracks path-level delivery for one built reading document. A chapter may
 * have more images than a single batch can carry, so acknowledged paths are
 * excluded from later batches. Unavailable paths are skipped for this document
 * rather than retried forever. Reset when the WebView document is rebuilt.
 */
export class ImageBatchDelivery {
  private readonly completedPaths = new Set<string>();

  batch(args: Omit<Parameters<typeof chapterImageBatch>[0], 'deliveredPaths'>): ImageBatchEntry[] {
    return this.nextBatch(args).entries;
  }

  nextBatch(args: Omit<Parameters<typeof chapterImageBatchResult>[0], 'excludedPaths'>): ImageBatchResult {
    const result = chapterImageBatchResult({ ...args, excludedPaths: this.completedPaths });
    for (const path of result.unavailablePaths) this.completedPaths.add(path);
    return result;
  }

  isComplete(path: string): boolean {
    return this.completedPaths.has(path);
  }

  isChapterComplete(imageChapters: ReadonlyMap<string, ReadonlySet<number>>, chapter: number): boolean {
    for (const [path, owners] of imageChapters) {
      if (owners.has(chapter) && !this.completedPaths.has(path)) return false;
    }
    return true;
  }

  /** Call only after the document acknowledges applying these entries. */
  markDelivered(entries: readonly ImageBatchEntry[]): void {
    for (const { path } of entries) this.completedPaths.add(path);
  }

  /** Stop retrying paths rejected by the document until its next rebuild. */
  markUnavailable(paths: readonly string[]): void {
    for (const path of paths) this.completedPaths.add(path);
  }

  /** Start fresh after rebuilding/reloading the document. */
  resetForDocument(): void {
    this.completedPaths.clear();
  }
}

/** Readable chapters whose images should be ready, ordered by priority. */
export function imageWindow(
  chapter: number,
  radius = 1,
  readableSpineIndices?: readonly number[],
): number[] {
  if (!readableSpineIndices) {
    const chapters = [chapter];
    for (let offset = 1; offset <= radius; offset++) chapters.push(chapter + offset, chapter - offset);
    return chapters;
  }

  const currentPosition = readableSpineIndices.indexOf(chapter);
  if (currentPosition < 0) return [chapter];

  const chapters = [chapter];
  for (let offset = 1; offset <= radius; offset++) {
    const next = readableSpineIndices[currentPosition + offset];
    const previous = readableSpineIndices[currentPosition - offset];
    if (next !== undefined) chapters.push(next);
    if (previous !== undefined) chapters.push(previous);
  }
  return chapters;
}
