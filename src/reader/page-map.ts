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

/** Chapter and chapter-local offset shown on a page (1-based). */
export function pageTarget(map: PageMap, page: number): { chapter: number; offset: number } {
  if (map.chapters.length === 0) return { chapter: 0, offset: 0 };
  const index = Math.min(map.chapters.length - 1, Math.max(0, page - 1));
  return {
    chapter: Math.max(0, map.chapters[index]),
    offset: Math.max(0, map.offsets[index] ?? 0),
  };
}

/** First page of a chapter, or null when the chapter has no pages. */
export function pageOfChapter(map: PageMap, chapter: number): number | null {
  const first = map.chapterFirstPage[chapter];
  return typeof first === 'number' && first >= 1 ? first : null;
}

/** The page that shows (chapter, offset); the chapter's first page when unsure. */
export function pageOfOffset(map: PageMap, chapter: number, offset: number): number {
  const first = pageOfChapter(map, chapter);
  if (first === null) return 1;
  for (let page = first; page <= map.pages; page++) {
    if (map.chapters[page - 1] !== chapter) break;
    if ((map.offsets[page - 1] ?? 0) > offset) return Math.max(first, page - 1);
  }
  // Offset lies past the last measured page of the chapter: use the final one.
  let last = first;
  for (let page = first; page <= map.pages; page++) {
    if (map.chapters[page - 1] !== chapter) break;
    last = page;
  }
  return last;
}

/** Which page of its own chapter a page shows, for chapter-local progress. */
export function pageInChapter(map: PageMap, page: number): { page: number; pages: number } {
  const { chapter } = pageTarget(map, page);
  const first = pageOfChapter(map, chapter) ?? 1;
  let last = first;
  for (let candidate = first; candidate <= map.pages; candidate++) {
    if (map.chapters[candidate - 1] !== chapter) break;
    last = candidate;
  }
  return { page: Math.max(1, page - first + 1), pages: Math.max(1, last - first + 1) };
}
