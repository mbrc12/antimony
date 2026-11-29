import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as SQLite from 'expo-sqlite';
import { unzipSync } from 'fflate';
import { bookCover, type BookCover } from '@/reader/cover';
import { parseEpub } from '../epub';
import type { BookMeta } from '../epub/types';
import { normalizeLogicalLocation, normalizeReadingPosition, READING_PROGRESS_MIGRATION_COLUMNS, READING_PROGRESS_SCHEMA, REBUILD_READING_PROGRESS_SQL, UPSERT_IMAGE_READING_LOCATION, UPSERT_READING_PROGRESS, type LogicalLocation, type ReadingPosition } from './reading-progress';
import { serializeWrite } from './write-queue';
import { archiveHash, rasterCacheKey } from '@/images/raster';

/** A book imported into the app's durable document storage. */
export interface LibraryBook {
  id: string;
  filename: string;
  uri: string;
  title: string;
  authors: string[];
  importedAt: number;
  lastOpenedAt: number | null;
  cover?: BookCover;
  percent?: number | null;
}

export type PickImportResult =
  | { canceled: true }
  | { canceled: false; book: LibraryBook };

const libraryDirectory = new Directory(Paths.document, 'library');
const booksDirectory = new Directory(libraryDirectory, 'books');
let databasePromise: Promise<SQLite.SQLiteDatabase> | undefined;

function createId(): string {
  // Persisted IDs do not depend on EPUB metadata, which may be duplicated or absent.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

async function database(): Promise<SQLite.SQLiteDatabase> {
  databasePromise ??= (async () => {
    libraryDirectory.create({ intermediates: true, idempotent: true });
    booksDirectory.create({ intermediates: true, idempotent: true });
    const db = await SQLite.openDatabaseAsync('antimony-library.db');
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS imported_books (
        id TEXT PRIMARY KEY NOT NULL,
        filename TEXT NOT NULL,
        uri TEXT NOT NULL,
        title TEXT NOT NULL,
        authors_json TEXT NOT NULL,
        imported_at INTEGER NOT NULL,
        last_opened_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS imported_books_last_opened
      ON imported_books(last_opened_at DESC, imported_at DESC);
      ${READING_PROGRESS_SCHEMA}
      CREATE TABLE IF NOT EXISTS book_percent (book_id TEXT PRIMARY KEY NOT NULL, percent REAL);
    `);
    await db.withTransactionAsync(async () => {
      const columns = await db.getAllAsync<{ name: string; notnull: number }>('PRAGMA table_info(reading_progress)');
      const names = new Set(columns.map((column) => column.name));
      const legacyCharOffsetRequired = columns.find((column) => column.name === 'char_offset')?.notnull === 1;
      for (const [index, sql] of READING_PROGRESS_MIGRATION_COLUMNS.entries()) {
        const columnName = ['location_kind', 'image_identity_kind', 'image_identity', 'image_position'][index];
        if (!names.has(columnName)) await db.execAsync(sql);
      }
      if (legacyCharOffsetRequired) await db.execAsync(REBUILD_READING_PROGRESS_SQL);
    });
    return db;
  })().catch((error: unknown) => {
    databasePromise = undefined;
    throw error;
  });
  return databasePromise;
}

function rowToBook(row: {
  id: string;
  filename: string;
  uri: string;
  title: string;
  authors_json: string;
  imported_at: number;
  last_opened_at: number | null;
}): LibraryBook {
  return {
    id: row.id,
    filename: row.filename,
    uri: row.uri,
    title: row.title,
    authors: JSON.parse(row.authors_json) as string[],
    importedAt: row.imported_at,
    lastOpenedAt: row.last_opened_at,
  };
}

function displayTitle(meta: BookMeta, filename: string): string {
  return meta.titles.find((title) => title.type === 'main')?.value ?? meta.titles[0]?.value ?? filename;
}

/** Show the system picker, validate and copy the EPUB into persistent app storage. */
export async function pickAndImportEpub(): Promise<PickImportResult> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/epub+zip', 'application/octet-stream', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled) return { canceled: true };

  const asset = result.assets[0];
  if (!asset) throw new Error('The document picker returned no file.');
  if (!asset.name.toLowerCase().endsWith('.epub')) {
    throw new Error('Please choose a file with the .epub extension.');
  }

  const db = await database();
  const source = new File(asset.uri);
  const bytes = await source.bytes();
  const meta = parseEpub(bytes);
  const id = createId();
  const destination = new File(booksDirectory, `${id}.epub`);
  const coverFile = new File(booksDirectory, `${id}.cover.json`);
  const cover = bookCover(meta, (path) => unzipSync(bytes, { filter: (entry) => entry.name === path })[path]);
  const importedAt = Date.now();

  try {
    source.copy(destination);
    if (cover) coverFile.write(JSON.stringify(cover));
    await serializeWrite(() => db.runAsync(
      `INSERT INTO imported_books
        (id, filename, uri, title, authors_json, imported_at, last_opened_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      id,
      asset.name,
      destination.uri,
      displayTitle(meta, asset.name),
      JSON.stringify(meta.creators.map((creator) => creator.name)),
      importedAt,
    ));
  } catch (error) {
    if (destination.info().exists) destination.delete();
    if (coverFile.info().exists) coverFile.delete();
    throw error;
  }

  return {
    canceled: false,
    book: {
      id,
      filename: asset.name,
      uri: destination.uri,
      title: displayTitle(meta, asset.name),
      authors: meta.creators.map((creator) => creator.name),
      importedAt,
      lastOpenedAt: null,
      cover,
    },
  };
}

/** List imported books, most recently opened first; never-opened books follow by import time. */
export async function listImportedBooks(): Promise<LibraryBook[]> {
  const db = await database();
  const rows = await db.getAllAsync<{
    id: string;
    filename: string;
    uri: string;
    title: string;
    authors_json: string;
    imported_at: number;
    last_opened_at: number | null;
  }>(`SELECT id, filename, uri, title, authors_json, imported_at, last_opened_at
      FROM imported_books
      ORDER BY last_opened_at DESC, imported_at DESC, id ASC`);
  const percentages = await db.getAllAsync<{ book_id: string; percent: number | null }>('SELECT book_id, percent FROM book_percent');
  const percentById = new Map(percentages.map((row) => [row.book_id, row.percent]));
  return Promise.all(rows.map(async (row) => {
    const book = rowToBook(row);
    book.percent = percentById.get(book.id) ?? null;
    const file = new File(booksDirectory, `${book.id}.cover.json`);
    if (file.exists) {
      try {
        book.cover = JSON.parse(await file.text()) as BookCover;
      } catch {
        // Use the title fallback when the saved cover cannot be read.
      }
    }
    return book;
  }));
}

/** Record that the book was opened and return its current catalog entry. */
export async function markBookOpened(id: string): Promise<LibraryBook> {
  const db = await database();
  const openedAt = Date.now();
  const update = await serializeWrite(() => db.runAsync(
    'UPDATE imported_books SET last_opened_at = ? WHERE id = ?',
    openedAt,
    id,
  ));
  if (update.changes === 0) throw new Error(`No imported book found for ID: ${id}`);
  const row = await db.getFirstAsync<{
    id: string;
    filename: string;
    uri: string;
    title: string;
    authors_json: string;
    imported_at: number;
    last_opened_at: number | null;
  }>(`SELECT id, filename, uri, title, authors_json, imported_at, last_opened_at
      FROM imported_books WHERE id = ?`, id);
  if (!row) throw new Error(`Imported book disappeared after opening: ${id}`);
  return rowToBook(row);
}

/** Delete the imported copy and its saved position; the original file is untouched. */
export function deleteImportedBook(id: string): Promise<void> {
  return serializeWrite(async () => {
    const db = await database();
    const row = await db.getFirstAsync<{ uri: string }>('SELECT uri FROM imported_books WHERE id = ?', id);
    if (!row) throw new Error('The book is no longer in the library.');
    const bookFile = new File(row.uri);
    const coverFile = new File(booksDirectory, `${id}.cover.json`);
    // The durable illustration cache belongs to this book alone.
    const illustrations = new Directory(Paths.document, 'illustrations', rasterCacheKey(archiveHash(row.uri)));
    if (bookFile.exists) bookFile.delete();
    if (coverFile.exists) coverFile.delete();
    if (illustrations.exists) illustrations.delete();
    await db.withTransactionAsync(async () => {
      await db.runAsync('DELETE FROM reading_progress WHERE book_id = ?', id);
      await db.runAsync('DELETE FROM book_percent WHERE book_id = ?', id);
      await db.runAsync('DELETE FROM imported_books WHERE id = ?', id);
    });
  });
}

/** Delete only saved positions and displayed progress percentages. */
export function clearAllReadingData(): Promise<void> {
  return serializeWrite(async () => {
    const db = await database();
    await db.withTransactionAsync(async () => {
      await db.runAsync('DELETE FROM reading_progress');
      await db.runAsync('DELETE FROM book_percent');
    });
  });
}

export async function loadReadingPosition(bookId: string): Promise<ReadingPosition | null> {
  const db = await database();
  const row = await db.getFirstAsync<ReadingPosition>(
    "SELECT chapter_index AS chapterIndex, char_offset AS charOffset FROM reading_progress WHERE book_id = ? AND location_kind = 'text'", bookId,
  );
  return row ? normalizeReadingPosition(row, Number.MAX_SAFE_INTEGER) : null;
}

export async function loadLogicalLocation(bookId: string): Promise<LogicalLocation | null> {
  const db = await database();
  const row = await db.getFirstAsync<{
    chapterIndex: number;
    kind: 'text' | 'image';
    charOffset: number | null;
    identityKind: 'id' | 'ordinal' | null;
    identity: string | null;
    imagePosition: number | null;
  }>(
    `SELECT chapter_index AS chapterIndex, location_kind AS kind, char_offset AS charOffset,
      image_identity_kind AS identityKind, image_identity AS identity, image_position AS imagePosition
      FROM reading_progress WHERE book_id = ?`,
    bookId,
  );
  if (!row) return null;
  let location: LogicalLocation;
  if (row.kind === 'text') {
    if (row.charOffset === null) return null;
    location = { kind: 'text', chapterIndex: row.chapterIndex, charOffset: row.charOffset };
  } else if (row.identityKind === 'id' && row.identity !== null && row.imagePosition !== null) {
    location = { kind: 'image', chapterIndex: row.chapterIndex, image: { kind: 'id', id: row.identity }, imagePosition: row.imagePosition };
  } else if (row.identityKind === 'ordinal' && row.identity !== null && row.imagePosition !== null) {
    const ordinal = Number(row.identity);
    if (!Number.isSafeInteger(ordinal) || ordinal < 0) return null;
    location = { kind: 'image', chapterIndex: row.chapterIndex, image: { kind: 'ordinal', ordinal }, imagePosition: row.imagePosition };
  } else return null;
  return normalizeLogicalLocation(location, Number.MAX_SAFE_INTEGER);
}

export function saveLogicalLocation(bookId: string, location: LogicalLocation, fraction: number | null): Promise<void> {
  const normalized = normalizeLogicalLocation(location, Number.MAX_SAFE_INTEGER);
  if (!bookId.trim() || !normalized) return Promise.reject(new Error('Invalid reading location.'));
  return serializeWrite(async () => {
    const db = await database();
    await db.withTransactionAsync(async () => {
      if (normalized.kind === 'image') {
        const identityKind = normalized.image.kind;
        const identity = identityKind === 'id' ? normalized.image.id : String(normalized.image.ordinal);
        await db.runAsync(
          UPSERT_IMAGE_READING_LOCATION,
          bookId, normalized.chapterIndex, identityKind, identity, normalized.imagePosition,
        );
      } else {
        await db.runAsync(UPSERT_READING_PROGRESS, bookId, normalized.chapterIndex, normalized.charOffset);
      }
      await db.runAsync(
        'INSERT INTO book_percent (book_id, percent) VALUES (?, ?) ON CONFLICT(book_id) DO UPDATE SET percent = excluded.percent',
        bookId, fraction === null ? null : fraction * 100,
      );
    });
  });
}

export function saveReadingPosition(bookId: string, position: ReadingPosition, fraction: number | null): Promise<void> {
  return saveLogicalLocation(bookId, { kind: 'text', ...position }, fraction);
}

/** Read the durable EPUB bytes in the Uint8Array form accepted by parseEpub. */
export async function loadImportedBookBytes(id: string): Promise<Uint8Array> {
  const db = await database();
  const row = await db.getFirstAsync<{ uri: string }>(
    'SELECT uri FROM imported_books WHERE id = ?',
    id,
  );
  if (!row) throw new Error(`No imported book found for ID: ${id}`);
  const file = new File(row.uri);
  if (!file.info().exists) throw new Error(`Imported EPUB file is missing for ID: ${id}`);
  return file.bytes();
}

/** Load and parse an imported EPUB using the app's existing parser. */
export async function loadImportedBook(id: string): Promise<BookMeta> {
  return parseEpub(await loadImportedBookBytes(id));
}
