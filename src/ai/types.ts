import type { BookMeta } from '@/epub/types';
import type { ReadEntry } from '@/reader/content';

export interface AiBook {
  meta: BookMeta;
  files: Record<string, Uint8Array>;
  texts?: Map<number, string>;
  readImage: ReadEntry;
}

export interface PendingContext {
  source: 'selection' | 'viewport';
  chapterIndex: number;
  charStart?: number;
  charEnd?: number;
  text?: string;
  charOffset?: number;
  fraction?: number;
}

export interface PendingJump {
  chapterIndex: number;
  charOffset: number;
}

export interface ReadingProgressMark {
  chapterIndex: number;
  chapterLimit: number;
  charOffset: number;
}

/** Stable per-book conversation key. */
export function aiBookId(meta: BookMeta): string {
  const title = meta.titles.find((candidate) => candidate.type === 'main')?.value ?? 'untitled';
  const author = meta.creators[0]?.name ?? 'unknown';
  return `${title} — ${author}`;
}
