/**
 * Platform-independent reading progress helpers.
 *
 * Positions use the reader's zero-based spine chapter index and digest
 * character offset. SQLite callers can persist one row per stable book ID;
 * this module deliberately does not open a database or depend on Expo.
 */

export interface TextLocation {
  kind: 'text';
  /** Zero-based index into the book's spine. */
  chapterIndex: number;
  /** Digest character offset within that chapter. */
  charOffset: number;
}

export interface ImageLocation {
  kind: 'image';
  /** Zero-based index into the book's spine. */
  chapterIndex: number;
  /** Image element identity within the chapter; never an asset path. */
  image: { kind: 'id'; id: string } | { kind: 'ordinal'; ordinal: number };
  /** Position within the image, normalized to [0, 1]. */
  imagePosition: number;
}

/** Shared logical position contract for continuous and paged reading. */
export type LogicalLocation = TextLocation | ImageLocation;

/** Legacy text-only position shape retained for existing callers and rows. */
export interface ReadingPosition {
  chapterIndex: number;
  charOffset: number;
}

export function normalizeLogicalLocation(location: LogicalLocation, spineLength: number): LogicalLocation | null {
  const validSpine = Number.isSafeInteger(spineLength) && spineLength > 0;
  const validChapter = Number.isSafeInteger(location.chapterIndex)
    && location.chapterIndex >= 0
    && location.chapterIndex < spineLength;
  if (!validSpine || !validChapter) return null;
  if (location.kind === 'text') {
    if (!Number.isSafeInteger(location.charOffset) || location.charOffset < 0) return null;
    return { ...location };
  }
  const imageValid = location.image.kind === 'id'
    ? location.image.id.trim().length > 0
    : Number.isSafeInteger(location.image.ordinal) && location.image.ordinal >= 0;
  const validImagePosition = Number.isFinite(location.imagePosition)
    && location.imagePosition >= 0
    && location.imagePosition <= 1;
  if (!imageValid || !validImagePosition) return null;
  return { ...location };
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
  char_offset INTEGER,
  location_kind TEXT NOT NULL DEFAULT 'text' CHECK (location_kind IN ('text', 'image')),
  image_identity_kind TEXT,
  image_identity TEXT,
  image_position REAL
);
`;

export const UPSERT_READING_PROGRESS = `
INSERT INTO reading_progress (book_id, chapter_index, char_offset, location_kind)
VALUES (?, ?, ?, 'text')
ON CONFLICT(book_id) DO UPDATE SET
  chapter_index = excluded.chapter_index,
  char_offset = excluded.char_offset,
  location_kind = 'text', image_identity_kind = NULL, image_identity = NULL, image_position = NULL;
`;

/** SQL used to migrate the old two-column text position table in place. */
export const UPSERT_IMAGE_READING_LOCATION = `
INSERT INTO reading_progress (book_id, chapter_index, char_offset, location_kind, image_identity_kind, image_identity, image_position)
VALUES (?, ?, NULL, 'image', ?, ?, ?)
ON CONFLICT(book_id) DO UPDATE SET chapter_index = excluded.chapter_index, char_offset = NULL,
  location_kind = 'image', image_identity_kind = excluded.image_identity_kind,
  image_identity = excluded.image_identity, image_position = excluded.image_position;
`;

export const READING_PROGRESS_MIGRATION_COLUMNS = [
  `ALTER TABLE reading_progress ADD COLUMN location_kind TEXT NOT NULL DEFAULT 'text' CHECK (location_kind IN ('text', 'image'))`,
  'ALTER TABLE reading_progress ADD COLUMN image_identity_kind TEXT',
  'ALTER TABLE reading_progress ADD COLUMN image_identity TEXT',
  'ALTER TABLE reading_progress ADD COLUMN image_position REAL',
] as const;

/** Rebuild legacy tables so image locations can set char_offset to NULL. */
export const REBUILD_READING_PROGRESS_SQL = `
CREATE TABLE reading_progress_v2 (
  book_id TEXT PRIMARY KEY NOT NULL,
  chapter_index INTEGER NOT NULL,
  char_offset INTEGER,
  location_kind TEXT NOT NULL DEFAULT 'text' CHECK (location_kind IN ('text', 'image')),
  image_identity_kind TEXT,
  image_identity TEXT,
  image_position REAL
);
INSERT INTO reading_progress_v2 (book_id, chapter_index, char_offset, location_kind, image_identity_kind, image_identity, image_position)
SELECT book_id, chapter_index, char_offset, location_kind, image_identity_kind, image_identity, image_position FROM reading_progress;
DROP TABLE reading_progress;
ALTER TABLE reading_progress_v2 RENAME TO reading_progress;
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
