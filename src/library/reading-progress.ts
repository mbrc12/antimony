/**
 * Platform-independent reading progress helpers.
 *
 * Positions use the reader's zero-based spine chapter index and digest
 * character offset. SQLite callers can persist one row per stable book ID;
 * this module deliberately does not open a database or depend on Expo.
 */

export interface ReadingPosition {
  /** Zero-based index into the book's spine. */
  chapterIndex: number;
  /** Digest character offset within that chapter. */
  charOffset: number;
}

export interface ReadingProgressRow extends ReadingPosition {
  /** Stable ID for this imported book, chosen by the library layer. */
  bookId: string;
}

/**
 * SQLite schema and upsert for one current position per book.
 * Run the schema once, then bind (bookId, chapterIndex, charOffset) to the
 * upsert whenever the reader reports a new location.
 */
export const READING_PROGRESS_SCHEMA = `
CREATE TABLE IF NOT EXISTS reading_progress (
  book_id TEXT PRIMARY KEY NOT NULL,
  chapter_index INTEGER NOT NULL,
  char_offset INTEGER NOT NULL
);
`;

export const UPSERT_READING_PROGRESS = `
INSERT INTO reading_progress (book_id, chapter_index, char_offset)
VALUES (?, ?, ?)
ON CONFLICT(book_id) DO UPDATE SET
  chapter_index = excluded.chapter_index,
  char_offset = excluded.char_offset;
`;

/** Return a valid, spine-bounded position, or null for invalid input. */
export function normalizeReadingPosition(
  position: ReadingPosition,
  spineLength: number,
  chapterCharCount?: number,
): ReadingPosition | null {
  if (!Number.isSafeInteger(spineLength) || spineLength <= 0) return null;
  if (!Number.isSafeInteger(position.chapterIndex) || position.chapterIndex < 0 || position.chapterIndex >= spineLength) {
    return null;
  }
  if (!Number.isSafeInteger(position.charOffset) || position.charOffset < 0) return null;
  if (chapterCharCount !== undefined) {
    if (!Number.isSafeInteger(chapterCharCount) || chapterCharCount < 0) return null;
    return { chapterIndex: position.chapterIndex, charOffset: Math.min(position.charOffset, chapterCharCount) };
  }
  return { chapterIndex: position.chapterIndex, charOffset: position.charOffset };
}

/** Add the book key used by the per-book SQLite row. */
export function toReadingProgressRow(
  bookId: string,
  position: ReadingPosition,
  spineLength: number,
  chapterCharCount?: number,
): ReadingProgressRow | null {
  if (!bookId.trim()) return null;
  const normalized = normalizeReadingPosition(position, spineLength, chapterCharCount);
  return normalized ? { bookId, ...normalized } : null;
}

/** Validate a SQLite row before restoring it into the reader. */
export function fromReadingProgressRow(
  row: ReadingProgressRow,
  spineLength: number,
  chapterCharCount?: number,
): ReadingPosition | null {
  if (typeof row.bookId !== 'string' || !row.bookId.trim()) return null;
  return normalizeReadingPosition(row, spineLength, chapterCharCount);
}

/**
 * Compute whole-book progress from digest text lengths in spine order.
 *
 * Every spine entry must have a known, non-negative digest character count.
 * Returning null rather than estimating from chapter count keeps the displayed
 * percentage honest when some chapter digests have not been loaded yet.
 */
export function calculateBookProgress(
  position: ReadingPosition,
  chapterCharCounts: readonly (number | null | undefined)[],
): number | null {
  if (chapterCharCounts.length === 0) return null;
  const normalized = normalizeReadingPosition(position, chapterCharCounts.length);
  if (!normalized) return null;

  let total = 0;
  let beforeCurrent = 0;
  for (let index = 0; index < chapterCharCounts.length; index += 1) {
    const count = chapterCharCounts[index];
    if (count === null || count === undefined || !Number.isSafeInteger(count) || count < 0) return null;
    total += count;
    if (!Number.isSafeInteger(total)) return null;
    if (index < normalized.chapterIndex) beforeCurrent += count;
  }
  if (total === 0) return null;

  const currentLength = chapterCharCounts[normalized.chapterIndex] as number;
  const currentOffset = Math.min(normalized.charOffset, currentLength);
  return Math.min(1, Math.max(0, (beforeCurrent + currentOffset) / total));
}
