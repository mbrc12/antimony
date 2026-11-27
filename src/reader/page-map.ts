/**
 * The page map: for each page of a chapter, the digest offset of the first text
 * on it. Built by the WebView on every layout revision and owned by React
 * Native, so page numbers, progress and jumps are all pure lookups.
 */

/** Global offset of the text visible on `page` (1-based). */
export function pageOffset(chars: readonly number[], page: number, chapterLength: number): number {
  if (chars.length === 0) return 0;
  const index = Math.min(chars.length - 1, Math.max(0, page - 1));
  return Math.max(0, Math.min(chars[index], chapterLength));
}

/** Offset just past the last text on `page`. */
export function pageEnd(chars: readonly number[], page: number, chapterLength: number): number {
  const index = Math.min(chars.length - 1, Math.max(0, page - 1));
  const end = index + 1 < chars.length ? chars[index + 1] : chapterLength;
  return Math.max(pageOffset(chars, page, chapterLength), Math.min(end, chapterLength));
}

/** The page that shows `offset`, 1-based. */
export function pageForOffset(chars: readonly number[], offset: number): number {
  if (chars.length === 0) return 1;
  let low = 0;
  let high = chars.length - 1;
  let found = 0;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (chars[middle] <= offset) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found + 1;
}
