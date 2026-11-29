import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookMeta } from '@/epub/types';
import { ImageBatchDelivery, chapterImageBatch, imageWindow } from '../image-batch';

function fixture(paths: string[]) {
  const meta = {
    manifest: Object.fromEntries(paths.map((path, index) => [String(index), {
      id: String(index), href: path, path, mediaType: 'image/png', properties: [],
    }])),
  } as unknown as BookMeta;
  const imageChapters = new Map(paths.map((path, index) => [path, new Set([index < 13 ? 4 : 5])]));
  const bytesByPath = new Map(paths.map((path) => [path, Uint8Array.of(1, 2, 3)]));
  return {
    meta,
    imageChapters,
    readImage: (path: string) => bytesByPath.get(path),
    bytesByPath,
  };
}

test('delivers more than one capped batch of chapter images without skipping paths', () => {
  const paths = Array.from({ length: 15 }, (_, index) => `images/${index}.png`);
  const data = fixture(paths);
  const delivery = new ImageBatchDelivery();
  const first = delivery.batch({ ...data, chapters: [4, 4] });

  assert.equal(first.length, 12);
  assert.equal(delivery.isChapterComplete(data.imageChapters, 4), false);
  assert.deepEqual(first.map(({ path }) => path), paths.slice(0, 12));
  delivery.markDelivered(first);

  const second = delivery.batch({ ...data, chapters: [4] });
  assert.deepEqual(second.map(({ path }) => path), [paths[12]]);
  delivery.markDelivered(second);
  assert.equal(delivery.isChapterComplete(data.imageChapters, 4), true);
  assert.equal(delivery.isChapterComplete(data.imageChapters, 5), false);

  const laterChapter = delivery.batch({ ...data, chapters: [5] });
  assert.deepEqual(laterChapter.map(({ path }) => path), paths.slice(13));
});

test('skips missing paths for this document and deduplicates shared chapter paths', () => {
  const paths = ['images/shared.png', 'images/missing.png', 'images/other.png'];
  const data = fixture(paths);
  data.imageChapters.set(paths[0], new Set([4, 5]));
  data.bytesByPath.delete(paths[1]);
  const delivery = new ImageBatchDelivery();

  const first = delivery.batch({ ...data, chapters: [4, 5] });
  assert.deepEqual(first.map(({ path }) => path), [paths[0], paths[2]]);
  assert.equal(first.filter(({ path }) => path === paths[0]).length, 1);
  delivery.markDelivered(first);

  data.bytesByPath.set(paths[1], Uint8Array.of(9));
  assert.deepEqual(delivery.batch({ ...data, chapters: [4, 5] }), []);
  delivery.resetForDocument();
  const rebuilt = delivery.batch({ ...data, chapters: [4, 5] });
  assert.deepEqual(rebuilt.map(({ path }) => path), paths);
});

test('prioritizes visible images outside the chapter window and tracks completion', () => {
  const paths = ['images/current.png', 'images/visible-elsewhere.png'];
  const data = fixture(paths);
  data.imageChapters.set(paths[1], new Set([9]));
  const delivery = new ImageBatchDelivery();

  const result = delivery.nextBatch({ ...data, chapters: [4], priorityPaths: [paths[1]] });
  assert.deepEqual(result.entries.map(({ path }) => path), [paths[1], paths[0]]);
  assert.equal(delivery.isComplete(paths[1]), false);
  delivery.markDelivered(result.entries);
  assert.equal(delivery.isComplete(paths[1]), true);
  assert.deepEqual(delivery.nextBatch({ ...data, chapters: [4], priorityPaths: [paths[1]] }).entries, []);
});

test('batches visible paths by cap and deduplicates them against each other and the neighborhood', () => {
  const paths = ['images/current.png', 'images/visible-a.png', 'images/visible-b.png'];
  const data = fixture(paths);
  data.imageChapters.set(paths[1], new Set([9]));
  data.imageChapters.set(paths[2], new Set([9]));
  const delivery = new ImageBatchDelivery();

  const first = delivery.nextBatch({ ...data, chapters: [4], cap: 2, priorityPaths: [paths[1], paths[1], paths[0], paths[2]] });
  assert.deepEqual(first.entries.map(({ path }) => path), [paths[1], paths[0]]);
  delivery.markDelivered(first.entries);
  const second = delivery.nextBatch({ ...data, chapters: [4], cap: 2, priorityPaths: [paths[1], paths[2]] });
  assert.deepEqual(second.entries.map(({ path }) => path), [paths[2]]);
  delivery.markDelivered(second.entries);
  assert.equal(delivery.isComplete(paths[1]), true);
  assert.equal(delivery.isComplete(paths[2]), true);
});

test('reports missing paths as unavailable even when no batch entries are valid', () => {
  const paths = ['images/missing.png'];
  const data = fixture(paths);
  data.bytesByPath.delete(paths[0]);
  const delivery = new ImageBatchDelivery();

  const result = delivery.nextBatch({ ...data, chapters: [4] });
  assert.deepEqual(result.entries, []);
  assert.deepEqual(result.unavailablePaths, paths);
  assert.equal(delivery.isChapterComplete(data.imageChapters, 4), true);
});

test('a rebuilt document starts with no paths delivered', () => {
  const paths = ['images/a.png'];
  const data = fixture(paths);
  const delivery = new ImageBatchDelivery();
  const initial = delivery.batch({ ...data, chapters: [4] });
  delivery.markDelivered(initial);

  assert.deepEqual(delivery.batch({ ...data, chapters: [4] }), []);
  delivery.resetForDocument();
  assert.deepEqual(delivery.batch({ ...data, chapters: [4] }).map(({ path }) => path), paths);
});

test('prioritizes the current chapter before its neighbours even when they appear earlier in the archive', () => {
  const paths = ['images/previous.png', 'images/current.png', 'images/next.png'];
  const data = fixture(paths);
  data.imageChapters.set(paths[0], new Set([3]));
  data.imageChapters.set(paths[1], new Set([4]));
  data.imageChapters.set(paths[2], new Set([5]));
  assert.deepEqual(imageWindow(4, 1), [4, 5, 3]);
  assert.deepEqual(chapterImageBatch({ ...data, chapters: imageWindow(4, 1), cap: 1 }).map(({ path }) => path), [paths[1]]);
});

test('imageWindow follows readable spine neighbors across gaps with radius two', () => {
  const readable = [2, 5, 8, 11, 14];
  assert.deepEqual(imageWindow(8, 2, readable), [8, 11, 5, 14, 2]);
});

test('imageWindow limits readable neighbors at either edge', () => {
  const readable = [2, 5, 8];
  assert.deepEqual(imageWindow(2, 2, readable), [2, 5, 8]);
  assert.deepEqual(imageWindow(8, 2, readable), [8, 5, 2]);
});

test('imageWindow keeps current chapter first, then alternates next and previous by priority', () => {
  const readable = [1, 4, 7, 10, 13];
  assert.deepEqual(imageWindow(7, 2, readable), [7, 10, 4, 13, 1]);
});

test('chapterImageBatch returns no entries for a non-positive cap', () => {
  const data = fixture(['images/a.png']);
  assert.deepEqual(chapterImageBatch({ ...data, chapters: [4], cap: 0 }), []);
});

test('pre-rendered PNG bytes are delivered with a PNG MIME type', () => {
  const meta = {
    manifest: { i0: { id: 'i0', href: 'a.svg', path: 'images/a.svg', mediaType: 'image/svg+xml', properties: [] } },
  } as unknown as BookMeta;
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const entries = chapterImageBatch({
    meta,
    imageChapters: new Map([['images/a.svg', new Set([0])]]),
    readImage: () => png,
    chapters: [0],
  });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].path, 'images/a.svg', 'the document key stays the original path');
  assert.match(entries[0].dataUrl, /^data:image\/png;base64,/);
});

test('an SVG without a pre-rendered replacement keeps its SVG MIME type', () => {
  const meta = {
    manifest: { i0: { id: 'i0', href: 'a.svg', path: 'images/a.svg', mediaType: 'image/svg+xml', properties: [] } },
  } as unknown as BookMeta;
  const entries = chapterImageBatch({
    meta,
    imageChapters: new Map([['images/a.svg', new Set([0])]]),
    readImage: () => new TextEncoder().encode('<svg/>'),
    chapters: [0],
  });
  assert.match(entries[0].dataUrl, /^data:image\/svg\+xml;base64,/);
});
