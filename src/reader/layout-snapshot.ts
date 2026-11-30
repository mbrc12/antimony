/** Pure layout snapshot: pages are 1-based; chapter indices and text offsets are 0-based. */
import type { LogicalLocation } from '../library/reading-progress';
import type { ContinuousAnchorInput } from './page-map';

export interface TextRange {
  chapterIndex: number;
  startOffset: number;
  /** End-exclusive digest offset. */
  endOffset: number;
}

export type ImageIdentity = { kind: 'id'; id: string } | { kind: 'ordinal'; ordinal: number };

export interface ImageOccurrence {
  chapterIndex: number;
  identity: ImageIdentity;
  /** Fraction of the image visible on this page, in [0, 1]. */
  startFraction: number;
  /** End-exclusive fraction, in (startFraction, 1]; 1 belongs to the final segment. */
  endFraction: number;
}

export interface LayoutPageInput {
  /** Owner and measured text offset preserve navigation on empty/image-only pages. */
  owner?: { chapterIndex: number; offset: number };
  /** A page can contain ranges from multiple spine chapters. */
  textRanges: readonly TextRange[];
  imageOccurrences?: readonly ImageOccurrence[];
}

export interface LayoutAnchorInput {
  chapterIndex: number;
  /** HTML id or legacy named anchor, without a leading '#'. */
  name: string;
  /** 1-based page number. */
  page: number;
}

export interface LayoutSnapshotInput {
  pages: readonly LayoutPageInput[];
  /** Owning chapter and first text offset for each page, as measured by the runtime. */
  pageChapters?: readonly number[];
  pageOffsets?: readonly number[];
  textPages?: readonly boolean[];
  anchors?: readonly LayoutAnchorInput[];
  /** First page (1-based) for every spine chapter; null means no measured page. */
  chapterStarts: readonly (number | null)[];
  /** Digest character count for each spine chapter. */
  chapterLengths: readonly number[];
  /** Absolute continuous-flow chapter and anchor coordinates. */
  continuousChapterStarts?: readonly (number | null)[];
  continuousAnchors?: readonly ContinuousAnchorInput[];
  continuousScrollTop?: number;
  continuousScrollLimit?: number;
}

export interface LayoutPage extends LayoutPageInput {
  page: number;
  imageOccurrences: readonly ImageOccurrence[];
}

interface IndexedImageOccurrence extends ImageOccurrence {
  page: number;
}

interface IndexedTextRange extends TextRange {
  page: number;
}

export interface LayoutSnapshot {
  readonly pages: readonly LayoutPage[];
  readonly chapterStarts: readonly (number | null)[];
  readonly chapterLengths: readonly number[];
  readonly continuousChapterStarts: readonly (number | null)[];
  readonly continuousAnchorsByChapter: ReadonlyMap<number, ReadonlyMap<string, number>>;
  readonly continuousScrollTop: number | null;
  readonly continuousScrollLimit: number | null;
  /** Derived indexes, not separate authoritative page/anchor data. */
  readonly textRangesByChapter: ReadonlyMap<number, readonly IndexedTextRange[]>;
  readonly anchorsByChapter: ReadonlyMap<number, ReadonlyMap<string, number>>;
  readonly imagePagesByChapter: ReadonlyMap<number, ReadonlyMap<string, readonly IndexedImageOccurrence[]>>;
}

function imageKey(identity: ImageIdentity): string {
  return identity.kind === 'id' ? `id:${identity.id}` : `ordinal:${identity.ordinal}`;
}

export function createLayoutSnapshot(input: LayoutSnapshotInput): LayoutSnapshot {
  const pageChapters = input.pageChapters ?? input.pages.map((page) =>
    page.owner?.chapterIndex
      ?? page.textRanges[0]?.chapterIndex
      ?? page.imageOccurrences?.[0]?.chapterIndex
      ?? 0,
  );
  const pageOffsets = input.pageOffsets ?? input.pages.map((page) =>
    page.owner?.offset ?? page.textRanges[0]?.startOffset ?? 0,
  );
  const textRangesByChapter = new Map<number, IndexedTextRange[]>();
  const imagePagesByChapter = new Map<number, Map<string, IndexedImageOccurrence[]>>();
  const pages = input.pages.map((entry, index): LayoutPage => {
    const page: LayoutPage = {
      page: index + 1,
      owner: { chapterIndex: pageChapters[index] ?? 0, offset: pageOffsets[index] ?? 0 },
      textRanges: entry.textRanges.map((range) => ({ ...range })),
      imageOccurrences: (entry.imageOccurrences ?? []).map((image) => ({ ...image, identity: { ...image.identity } })),
    };
    for (const range of page.textRanges) {
      const chapterRanges = textRangesByChapter.get(range.chapterIndex) ?? [];
      chapterRanges.push({ ...range, page: page.page });
      textRangesByChapter.set(range.chapterIndex, chapterRanges);
    }
    for (const image of page.imageOccurrences) {
      const chapterImages = imagePagesByChapter.get(image.chapterIndex) ?? new Map<string, IndexedImageOccurrence[]>();
      const key = imageKey(image.identity);
      const occurrences = chapterImages.get(key) ?? [];
      occurrences.push({ ...image, page: page.page });
      chapterImages.set(key, occurrences);
      imagePagesByChapter.set(image.chapterIndex, chapterImages);
    }
    return page;
  });
  const offsetsByChapter = new Map<number, number>();
  for (const page of pages) {
    const owner = page.owner!;
    const measured = owner.offset;
    if (Number.isFinite(measured)) {
      const previousOffset = offsetsByChapter.get(owner.chapterIndex) ?? 0;
      offsetsByChapter.set(owner.chapterIndex, Math.max(previousOffset, Math.max(0, measured)));
    }
    owner.offset = offsetsByChapter.get(owner.chapterIndex) ?? 0;
  }
  const anchorsByChapter = new Map<number, Map<string, number>>();
  for (const anchor of input.anchors ?? []) {
    if (!anchor.name || !Number.isSafeInteger(anchor.page) || anchor.page < 1 || anchor.page > pages.length) continue;
    const chapter = anchorsByChapter.get(anchor.chapterIndex) ?? new Map<string, number>();
    if (!chapter.has(anchor.name)) chapter.set(anchor.name, anchor.page);
    anchorsByChapter.set(anchor.chapterIndex, chapter);
  }
  const continuousAnchorsByChapter = new Map<number, Map<string, number>>();
  for (const anchor of input.continuousAnchors ?? []) {
    if (!anchor.name || !Number.isFinite(anchor.top) || anchor.top < 0) continue;
    const chapter = continuousAnchorsByChapter.get(anchor.chapterIndex) ?? new Map<string, number>();
    if (!chapter.has(anchor.name)) chapter.set(anchor.name, anchor.top);
    continuousAnchorsByChapter.set(anchor.chapterIndex, chapter);
  }
  return {
    pages,
    chapterStarts: [...input.chapterStarts],
    chapterLengths: [...input.chapterLengths],
    continuousChapterStarts: [...(input.continuousChapterStarts ?? [])],
    continuousAnchorsByChapter,
    continuousScrollTop: Number.isFinite(input.continuousScrollTop) ? Math.max(0, input.continuousScrollTop!) : null,
    continuousScrollLimit: Number.isFinite(input.continuousScrollLimit) ? Math.max(0, input.continuousScrollLimit!) : null,
    textRangesByChapter, anchorsByChapter, imagePagesByChapter,
  };
}

/** Chapter and effective text offset shown on a 1-based page. */
export function pageTarget(snapshot: LayoutSnapshot, page: number): { chapter: number; offset: number } {
  const index = Math.min(snapshot.pages.length - 1, Math.max(0, page - 1));
  if (index < 0) return { chapter: 0, offset: 0 };
  const chapter = Math.max(0, snapshot.pages[index].owner?.chapterIndex ?? 0);
  return { chapter, offset: Math.max(0, snapshot.pages[index].owner?.offset ?? 0) };
}

/** Page associated with a chapter and text offset, preserving duplicate-page occurrence on reflow. */
export function pageOfTextOffset(snapshot: LayoutSnapshot, chapter: number, offset: number, occurrence?: number): number {
  const pages = snapshot.pages.flatMap((entry, index) =>
    entry.owner?.chapterIndex === chapter
      ? [{ page: index + 1, offset: entry.owner.offset, hasText: entry.textRanges.length > 0 }]
      : [],
  );
  if (!pages.length) return 1;
  const anchors = pages.filter((entry) => entry.hasText);
  const candidates = anchors.length ? anchors : pages;
  const target = Number.isFinite(offset) ? Math.max(0, offset) : 0;
  const exact = candidates.filter((entry) => entry.offset === target);
  let anchor = exact[0];
  if (!anchor) {
    for (const entry of candidates) {
      if (entry.offset > target) break;
      anchor = entry;
    }
    anchor ??= candidates[0];
  }
  const runOffset = exact.length ? target : anchor.offset;
  const run = pages.filter((entry) => entry.offset === runOffset);
  if (occurrence !== undefined) {
    const occurrencePages = run.length ? run : [anchor];
    const occurrenceIndex = Math.min(
      occurrencePages.length - 1,
      Math.max(0, Math.floor(occurrence)),
    );
    return occurrencePages[occurrenceIndex].page;
  }
  return exact.length
    ? anchor.page
    : candidates.find((entry) => entry.offset === anchor.offset)?.page ?? anchor.page;
}

/** Occurrence within the run of pages that share a page's effective offset. */
export function pageTextOccurrence(snapshot: LayoutSnapshot, page: number): number {
  const target = pageTarget(snapshot, page);
  const run = snapshot.pages
    .map((entry, index) => ({
      chapter: entry.owner?.chapterIndex ?? 0,
      page: index + 1,
      offset: entry.owner?.offset ?? 0,
    }))
    .filter((entry) => entry.chapter === target.chapter && entry.offset === target.offset);
  return Math.max(0, run.findIndex((entry) => entry.page === page));
}

/** Page description from a 1-based page number, or null when out of range. */
export function pageAt(snapshot: LayoutSnapshot, page: number): LayoutPage | null {
  return Number.isSafeInteger(page) && page >= 1 ? snapshot.pages[page - 1] ?? null : null;
}

/** Resolve an end-exclusive text range using binary search over chapter pages. */
export function pageOfTextLocation(snapshot: LayoutSnapshot, location: Extract<LogicalLocation, { kind: 'text' }>): number | null {
  const ranges = snapshot.textRangesByChapter.get(location.chapterIndex);
  if (!ranges?.length) return null;
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const range = ranges[mid];
    if (location.charOffset >= range.endOffset) low = mid + 1;
    else if (location.charOffset < range.startOffset) high = mid;
    else return range.page;
  }
  return null;
}

/** Resolve identity and fraction to the page segment containing that point. */
export function pageOfImageLocation(snapshot: LayoutSnapshot, location: Extract<LogicalLocation, { kind: 'image' }>): number | null {
  const identity = location.image.kind === 'id' ? `id:${location.image.id}` : `ordinal:${location.image.ordinal}`;
  const occurrences = snapshot.imagePagesByChapter.get(location.chapterIndex)?.get(identity);
  const fraction = location.imagePosition;
  if (!occurrences?.length || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return null;
  let low = 0;
  let high = occurrences.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const segment = occurrences[mid];
    if (fraction < segment.startFraction) high = mid;
    else if (fraction >= segment.endFraction && !(fraction === 1 && segment.endFraction === 1)) low = mid + 1;
    else {
      // Horizontal overflow can put the same vertical interval on several
      // pages. The location has no horizontal coordinate, so use the first.
      let first = mid;
      while (first > 0) {
        const previous = occurrences[first - 1];
        if (fraction < previous.startFraction || (fraction >= previous.endFraction && !(fraction === 1 && previous.endFraction === 1))) break;
        first--;
      }
      return occurrences[first].page;
    }
  }
  return null;
}

/** Anchor names are chapter-scoped; duplicate names keep the first measured target. */
export function pageOfAnchor(snapshot: LayoutSnapshot, chapterIndex: number, name: string): number | null {
  return snapshot.anchorsByChapter.get(chapterIndex)?.get(name) ?? null;
}

/** Return the measured start page of a zero-based spine chapter. */
export function pageOfChapterStart(snapshot: LayoutSnapshot, chapterIndex: number): number | null {
  return snapshot.chapterStarts[chapterIndex] ?? null;
}

/** Return the absolute continuous-flow start coordinate for a chapter. */
export function continuousChapterStart(snapshot: LayoutSnapshot, chapterIndex: number): number | null {
  return snapshot.continuousChapterStarts[chapterIndex] ?? null;
}

/** Whether this chapter is present in the current continuous measurement. */
export function continuousChapterMeasured(snapshot: LayoutSnapshot, chapterIndex: number): boolean {
  return snapshot.continuousChapterStarts[chapterIndex] != null;
}

/** Return a chapter-scoped absolute anchor coordinate. */
export function continuousAnchorTop(snapshot: LayoutSnapshot, chapterIndex: number, name: string): number | null {
  return snapshot.continuousAnchorsByChapter.get(chapterIndex)?.get(name) ?? null;
}
