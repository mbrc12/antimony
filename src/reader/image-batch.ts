/**
 * Image data for one neighbourhood of the book.
 *
 * The document reserves an exact box for every `<img data-src>`; bytes are
 * handed over only when their chapter is near the visible page, so an
 * illustrated book never has its whole artwork in memory.
 */
import { fromByteArray } from 'base64-js';
import type { BookMeta } from '@/epub/types';
import type { ReadEntry } from './content';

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
 * Paths used by any of `chapters`, in document order and capped, with their
 * data URLs. Missing or unreachable entries are skipped, not thrown.
 */
export function chapterImageBatch(args: {
  meta: BookMeta;
  imageChapters: Map<string, Set<number>>;
  readImage: ReadEntry;
  chapters: number[];
  cap?: number;
}): ImageBatchEntry[] {
  const { meta, imageChapters, readImage, chapters, cap = 12 } = args;
  const wanted = new Set(chapters);
  const entries: ImageBatchEntry[] = [];
  for (const [path, owners] of imageChapters) {
    if (entries.length >= cap) break;
    if (![...owners].some((chapter) => wanted.has(chapter))) continue;
    const mediaType = mediaTypeOf(meta, path);
    if (!mediaType) continue;
    const bytes = readImage(path);
    if (!bytes) continue;
    entries.push({ path, dataUrl: `data:${mediaType};base64,${fromByteArray(bytes)}` });
  }
  return entries;
}

/** Chapters whose images should be ready for `chapter`: it and its neighbours. */
export function imageWindow(chapter: number, radius = 1): number[] {
  const chapters: number[] = [];
  for (let offset = -radius; offset <= radius; offset++) chapters.push(chapter + offset);
  return chapters;
}
