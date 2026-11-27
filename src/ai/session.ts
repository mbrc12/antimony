/**
 * Hand-off state between the reader screen and the AI page. The AI page is
 * a separate route, so it cannot reach the reader's React state; the loaded
 * book and any pending reading context travel through this module.
 */
import type { BookMeta } from '@/epub/types';
import type { ReadEntry } from '@/reader/content';
import type { PageThemeName } from '@/theme/colors';

export interface AiBook {
  meta: BookMeta;
  /** unzipped text entries */
  files: Record<string, Uint8Array>;
  /** prepared chapter text when the caller has it; digests fall back to files */
  texts?: Map<number, string>;
  readImage: ReadEntry;
}

let book: AiBook | null = null;

/** Chapter digests, keyed by spine index; built once per book. */
import type { ChapterDigest } from './digest';
export const aiDigests = new Map<number, ChapterDigest>();

export function setAiBook(next: AiBook): void {
  if (book?.meta !== next.meta) aiDigests.clear();
  book = next;
}

export function getAiBook(): AiBook | null {
  return book;
}

/** Where the reader was, or what it selected, when the AI page was opened. */
export interface PendingContext {
  source: 'selection' | 'viewport';
  chapterIndex: number;
  /** selection only */
  charStart?: number;
  charEnd?: number;
  text?: string;
  /** viewport only */
  charOffset?: number;
  fraction?: number;
}

let pending: PendingContext | null = null;

export function setPendingContext(context: PendingContext): void {
  pending = context;
}

export function takePendingContext(): PendingContext | null {
  const context = pending;
  pending = null;
  return context;
}

/** Stable per-book conversation key. */
export function aiBookId(meta: BookMeta): string {
  const title = meta.titles.find((candidate) => candidate.type === 'main')?.value ?? 'untitled';
  const author = meta.creators[0]?.name ?? 'unknown';
  return `${title} — ${author}`;
}

/** A position the AI page asked the reader to open. */
export interface PendingJump {
  chapterIndex: number;
  charOffset: number;
}

let jump: PendingJump | null = null;

export function setPendingJump(target: PendingJump): void {
  jump = target;
}

export function takePendingJump(): PendingJump | null {
  const target = jump;
  jump = null;
  return target;
}

/** The reader's furthest position, used by spoiler-free mode. */
export interface ReadingProgressMark {
  chapterIndex: number;
  chapterLimit: number;
  charOffset: number;
}
let progressMark: ReadingProgressMark | null = null;

/**
 * The spoiler boundary follows the reader's CURRENT position, not the furthest
 * point they ever reached: scrolling forward and back must not leave later
 * text available to the agent.
 */
export function setReadingProgressMark(mark: ReadingProgressMark): void {
  progressMark = {
    chapterIndex: mark.chapterIndex,
    chapterLimit: mark.chapterIndex,
    charOffset: mark.charOffset,
  };
}

export function getReadingProgressMark(): ReadingProgressMark | null {
  return progressMark;
}

/** The reader's current page theme and font, so the AI route matches the book. */
let activePageTheme: PageThemeName | null = null;
let activeFont: string | null = null;

export function setActivePageTheme(name: PageThemeName, font: string): void {
  activePageTheme = name;
  activeFont = font;
}

export function getActivePageTheme(fallback: PageThemeName): PageThemeName {
  return activePageTheme ?? fallback;
}

export function getActiveFont(fallback: string): string {
  return activeFont ?? fallback;
}
