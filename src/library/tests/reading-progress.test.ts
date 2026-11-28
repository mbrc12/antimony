import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { Database } = createRequire(import.meta.url)('bun:sqlite') as { Database: new (path: string) => {
  exec: (sql: string) => void;
  query: (sql: string) => { get: () => unknown; all: () => unknown[]; run: (...values: unknown[]) => void };
  transaction: (callback: () => void) => () => void;
  close: () => void;
} };
import {
  calculateBookProgress,
  fromReadingProgressRow,
  normalizeReadingPosition,
  normalizeLogicalLocation,
  READING_PROGRESS_SCHEMA,
  READING_PROGRESS_MIGRATION_COLUMNS,
  REBUILD_READING_PROGRESS_SQL,
  UPSERT_IMAGE_READING_LOCATION,
  UPSERT_READING_PROGRESS,
  toReadingProgressRow,
} from '../reading-progress';

test('normalizes and stores a digest position under a per-book key', () => {
  assert.deepEqual(normalizeReadingPosition({ chapterIndex: 1, charOffset: 120 }, 3, 100), {
    chapterIndex: 1,
    charOffset: 100,
  });
  const row = toReadingProgressRow('book-a', { chapterIndex: 1, charOffset: 120 }, 3, 100);
  assert.deepEqual(row, { bookId: 'book-a', chapterIndex: 1, charOffset: 100 });
  assert.deepEqual(fromReadingProgressRow(row!, 3, 100), { chapterIndex: 1, charOffset: 100 });
});

test('rejects malformed or out-of-spine positions', () => {
  assert.equal(normalizeReadingPosition({ chapterIndex: -1, charOffset: 0 }, 2), null);
  assert.equal(normalizeReadingPosition({ chapterIndex: 2, charOffset: 0 }, 2), null);
  assert.equal(normalizeReadingPosition({ chapterIndex: 0, charOffset: -1 }, 2), null);
  assert.equal(toReadingProgressRow('  ', { chapterIndex: 0, charOffset: 0 }, 1), null);
});

test('logical locations distinguish digest offsets from occurrence-specific image positions', () => {
  assert.deepEqual(normalizeLogicalLocation({ kind: 'text', chapterIndex: 1, charOffset: 42 }, 3),
    { kind: 'text', chapterIndex: 1, charOffset: 42 });
  assert.deepEqual(normalizeLogicalLocation({ kind: 'image', chapterIndex: 1, image: { kind: 'ordinal', ordinal: 2 }, imagePosition: 0.75 }, 3),
    { kind: 'image', chapterIndex: 1, image: { kind: 'ordinal', ordinal: 2 }, imagePosition: 0.75 });
  assert.equal(normalizeLogicalLocation({ kind: 'image', chapterIndex: 1, image: { kind: 'id', id: '' }, imagePosition: 0.5 }, 3), null);
  assert.equal(normalizeLogicalLocation({ kind: 'image', chapterIndex: 1, image: { kind: 'id', id: 'figure-3' }, imagePosition: 1.1 }, 3), null);
  assert.match(READING_PROGRESS_SCHEMA, /location_kind TEXT NOT NULL/);
  assert.match(READING_PROGRESS_SCHEMA, /char_offset INTEGER,/);
});

test('SQLite migration preserves legacy text rows and round-trips the single canonical location row', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE reading_progress (book_id TEXT PRIMARY KEY NOT NULL, chapter_index INTEGER NOT NULL, char_offset INTEGER NOT NULL);
    INSERT INTO reading_progress VALUES ('old-book', 2, 418);`);
  for (const sql of READING_PROGRESS_MIGRATION_COLUMNS) db.exec(sql);
  const migrated = db.query("SELECT chapter_index, char_offset, location_kind FROM reading_progress WHERE book_id = 'old-book'").get() as { chapter_index: number; char_offset: number; location_kind: string };
  assert.deepEqual(migrated, { chapter_index: 2, char_offset: 418, location_kind: 'text' });
  db.exec(REBUILD_READING_PROGRESS_SQL);

  db.query(UPSERT_IMAGE_READING_LOCATION).run('old-book', 2, 'ordinal', '4', 0.625);
  const image = db.query("SELECT chapter_index, char_offset, location_kind, image_identity_kind, image_identity, image_position FROM reading_progress WHERE book_id = 'old-book'").get() as Record<string, unknown>;
  assert.deepEqual(image, { chapter_index: 2, char_offset: null, location_kind: 'image', image_identity_kind: 'ordinal', image_identity: '4', image_position: 0.625 });

  db.query(UPSERT_READING_PROGRESS).run('old-book', 1, 91);
  const text = db.query("SELECT chapter_index, char_offset, location_kind, image_identity_kind, image_identity, image_position FROM reading_progress WHERE book_id = 'old-book'").get() as Record<string, unknown>;
  assert.deepEqual(text, { chapter_index: 1, char_offset: 91, location_kind: 'text', image_identity_kind: null, image_identity: null, image_position: null });
  assert.equal((db.query('SELECT COUNT(*) AS count FROM reading_progress').get() as { count: number }).count, 1);
  db.close();
});

test('failed transactional migration rolls back and a reopened database can migrate cleanly', () => {
  const directory = mkdtempSync(join(tmpdir(), 'antimony-progress-'));
  const path = join(directory, 'test.db');
  try {
    let db = new Database(path);
    db.exec(`CREATE TABLE reading_progress (book_id TEXT PRIMARY KEY NOT NULL, chapter_index INTEGER NOT NULL, char_offset INTEGER NOT NULL);
      INSERT INTO reading_progress VALUES ('saved', 3, 777);`);
    assert.throws(() => db.transaction(() => {
      for (const sql of READING_PROGRESS_MIGRATION_COLUMNS) db.exec(sql);
      db.exec(REBUILD_READING_PROGRESS_SQL);
      throw new Error('simulated interruption');
    })());
    db.close();

    db = new Database(path);
    const columnsAfterRollback = db.query('PRAGMA table_info(reading_progress)').all() as { name: string }[];
    assert.deepEqual(columnsAfterRollback.map((column) => column.name), ['book_id', 'chapter_index', 'char_offset']);
    assert.deepEqual(db.query("SELECT chapter_index, char_offset FROM reading_progress WHERE book_id = 'saved'").get(), { chapter_index: 3, char_offset: 777 });
    db.transaction(() => {
      for (const sql of READING_PROGRESS_MIGRATION_COLUMNS) db.exec(sql);
      db.exec(REBUILD_READING_PROGRESS_SQL);
    })();
    db.query(UPSERT_IMAGE_READING_LOCATION).run('saved', 3, 'id', 'figure-2', 0.4);
    assert.equal((db.query('SELECT COUNT(*) AS count FROM reading_progress').get() as { count: number }).count, 1);
    db.close();
    db = new Database(path);
    assert.deepEqual(db.query("SELECT location_kind, image_identity, image_position FROM reading_progress WHERE book_id = 'saved'").get(),
      { location_kind: 'image', image_identity: 'figure-2', image_position: 0.4 });
    db.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('weights book progress by digest character lengths', () => {
  assert.equal(calculateBookProgress({ chapterIndex: 1, charOffset: 25 }, [75, 125]), 0.5);
  assert.equal(calculateBookProgress({ chapterIndex: 0, charOffset: 75 }, [75, 125]), 0.375);
  assert.equal(calculateBookProgress({ chapterIndex: 0, charOffset: 10_000 }, [75, 125]), 0.375);
  assert.equal(calculateBookProgress({ chapterIndex: 1, charOffset: 25 }, [75, 125]), 0.5,
    'the visible end can be in a later chapter than the saved midpoint');
});

test('does not estimate percentage when digest lengths are incomplete', () => {
  assert.equal(calculateBookProgress({ chapterIndex: 0, charOffset: 10 }, [100, null]), null);
  assert.equal(calculateBookProgress({ chapterIndex: 0, charOffset: 0 }, [0, 0]), null);
});
