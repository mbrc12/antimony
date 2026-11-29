/** Derive chapter-local page labels and book-wide text lengths. */

export interface ChapterPagePosition {
  /** 1-based page within the chapter, or null when the strip page has no owner. */
  pageNumber: number | null;
  /** Number of strip pages owned by this chapter, or 0 when the page has no owner. */
  pageCount: number;
}

/**
 * Convert a 1-based strip page to its chapter-local page position.
 * `pageChapters` has one chapter index per strip page; null denotes an unknown owner.
 * Image-only pages still have a chapter owner. A chapter's pages must form one
 * contiguous run. Invalid pages return { pageNumber: null, pageCount: 0 }.
 */
export function chapterPagePosition(
  pageChapters: readonly (number | null)[],
  stripPage: number,
): ChapterPagePosition {
  if (!Number.isInteger(stripPage) || stripPage < 1 || stripPage > pageChapters.length) {
    return { pageNumber: null, pageCount: 0 };
  }
  const chapter = pageChapters[stripPage - 1];
  if (chapter === null || chapter === undefined) return { pageNumber: null, pageCount: 0 };

  let firstPage = stripPage - 1;
  let lastPage = stripPage - 1;
  while (firstPage > 0 && pageChapters[firstPage - 1] === chapter) firstPage--;
  while (lastPage + 1 < pageChapters.length && pageChapters[lastPage + 1] === chapter) lastPage++;
  return { pageNumber: stripPage - firstPage, pageCount: lastPage - firstPage + 1 };
}

/** Fill non-readable spine gaps with zero while retaining unknown readable lengths. */
export function bookChapterLengths(
  spineCount: number,
  readableIndices: readonly number[],
  measuredLengths: readonly (number | null | undefined)[],
): (number | null)[] {
  const readable = new Set(readableIndices);
  return Array.from({ length: spineCount }, (_, index) =>
    measuredLengths[index] ?? (readable.has(index) ? null : 0),
  );
}
