/**
 * The book's page map: for each page, the chapter it shows and the
 * chapter-local digest offset of its first text.
 *
 * Built by the WebView on every layout revision; React Native owns it, so page
 * numbers, chapter jumps, saved positions and progress are all lookups.
 */

export interface PageMap {
  pages: number;
  chapters: number[];
  offsets: number[];
  /** Whether each page contains text; absent in maps from older runtimes. */
  textPages?: boolean[];
  /** Indexed by chapter: first page (1-based), or undefined when unreadable. */
  chapterFirstPage: number[];
  /** Indexed by chapter: digest length. */
  chapterLengths: number[];
}

export const EMPTY_PAGE_MAP: PageMap = {
  pages: 0,
  chapters: [],
  offsets: [],
  chapterFirstPage: [],
  chapterLengths: [],
};

function chapterPages(map: PageMap, chapter: number): { page: number; offset: number; hasText: boolean }[] {
  const first = pageOfChapter(map, chapter);
  if (first === null) return [];
  const pages: { page: number; offset: number; hasText: boolean }[] = [];
  let offset = 0;
  for (let page = first; page <= Math.min(map.pages, map.chapters.length); page++) {
    const owner = map.chapters[page - 1];
    if (typeof owner === 'number' && owner > chapter) break;
    if (owner !== chapter) continue;
    const measured = map.offsets[page - 1];
    // Image-only pages can share an earlier text offset; malformed or older
    // measurements can even make that offset decrease. Carry forward the last
    // text position so page-to-offset lookups remain monotonic.
    if (Number.isFinite(measured)) offset = Math.max(offset, Math.max(0, measured));
    pages.push({ page, offset, hasText: map.textPages?.[page - 1] ?? true });
  }
  return pages;
}

/** Chapter and chapter-local offset shown on a page (1-based). */
export function pageTarget(map: PageMap, page: number): { chapter: number; offset: number } {
  if (map.chapters.length === 0) return { chapter: 0, offset: 0 };
  const index = Math.min(map.chapters.length - 1, Math.max(0, page - 1));
  const chapter = Math.max(0, map.chapters[index]);
  const chapterPage = chapterPages(map, chapter).find((entry) => entry.page === index + 1);
  return { chapter, offset: chapterPage?.offset ?? 0 };
}

/** Zero-based position in a run of pages sharing the same effective text offset. */
export function pageOffsetOccurrence(map: PageMap, page: number): number {
  const target = pageTarget(map, page);
  const pages = chapterPages(map, target.chapter);
  const entry = pages.find((candidate) => candidate.page === page);
  if (!entry) return 0;
  const sameOffset = pages.filter((candidate) => candidate.offset === entry.offset);
  return Math.max(0, sameOffset.findIndex((candidate) => candidate.page === page));
}

/** First page of a chapter, or null when the chapter has no pages. */
export function pageOfChapter(map: PageMap, chapter: number): number | null {
  const first = map.chapterFirstPage[chapter];
  return typeof first === 'number' && first >= 1 ? first : null;
}

/** The page that shows (chapter, offset); the chapter's first page when unsure.
 * An explicit `occurrence` preserves the position among pages sharing an
 * offset during reflow; omit it for a normal text-offset jump.
 */
export function pageOfOffset(map: PageMap, chapter: number, offset: number, occurrence?: number): number {
  const pages = chapterPages(map, chapter);
  if (pages.length === 0) return 1;
  const targetOffset = Number.isFinite(offset) ? Math.max(0, offset) : 0;
  const textPages = pages.filter((entry) => entry.hasText);
  const anchors = textPages.length ? textPages : pages;
  const exact = anchors.filter((entry) => entry.offset === targetOffset);
  const exactOffset = exact.length ? targetOffset : undefined;
  let anchor: { page: number; offset: number; hasText: boolean } | undefined;
  if (exact.length) {
    // A normal text-offset jump should land on the first text-bearing page at
    // that offset, not an illustration that happens to share its offset.
    anchor = exact[0];
  } else {
    for (const entry of anchors) {
      if (entry.offset > targetOffset) break;
      anchor = entry;
    }
    anchor ??= anchors[0];
  }

  if (!anchor) return pages[0].page;
  // Reflow holds pass the old duplicate-run occurrence. If text offsets moved,
  // use that occurrence in the new run at the nearest preceding text offset.
  const runOffset = exactOffset ?? anchor.offset;
  const run = pages.filter((entry) => entry.offset === runOffset);
  const selectedRun = run.length ? run : [anchor];
  if (occurrence !== undefined) {
    const runIndex = Math.min(selectedRun.length - 1, Math.max(0, Math.floor(occurrence)));
    return selectedRun[runIndex].page;
  }
  return exact.length ? anchor.page : (anchors.find((entry) => entry.offset === anchor.offset)?.page ?? anchor.page);
}

/** Which page of its own chapter a page shows, for chapter-local progress. */
export function pageInChapter(map: PageMap, page: number): { page: number; pages: number } {
  const { chapter } = pageTarget(map, page);
  const first = pageOfChapter(map, chapter) ?? 1;
  let last = first;
  for (let candidate = first; candidate <= map.pages; candidate++) {
    const owner = map.chapters[candidate - 1];
    if (owner > chapter) break;
    if (owner === chapter) last = candidate;
  }
  return { page: Math.max(1, page - first + 1), pages: Math.max(1, last - first + 1) };
}
