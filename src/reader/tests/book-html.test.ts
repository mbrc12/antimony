import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookMeta, SpineItem } from '@/epub/types';
import { buildWholeBook, buildWholeBookAsync } from '../book-html';
import { spineChapters } from '../chapters';

test('the book strip and chapter list include the same linear HTML spine items', () => {
  const spine: SpineItem[] = [
    { index: 0, id: 'a', href: 'a.xhtml', path: 'a.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: true, resolved: true },
    { index: 1, id: 'b', href: 'b.xhtml', path: 'b.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: false, resolved: true },
    { index: 2, id: 'c', href: 'c.xhtml', path: 'c.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: true, resolved: true },
  ];
  const meta = { spine, languages: [], toc: [], manifest: {} } as unknown as BookMeta;
  const bytes = new TextEncoder().encode('<html><body><p>Text</p></body></html>');
  const files = { 'a.xhtml': bytes, 'b.xhtml': bytes, 'c.xhtml': bytes };
  const book = buildWholeBook({ meta, files });
  const indices = [...book.body.matchAll(/<section data-chapter="(\d+)"/g)].map((match) => Number(match[1]));
  assert.deepEqual(indices, [0, 2]);
  assert.deepEqual(indices, spineChapters(meta, files).map((chapter) => chapter.index));
});

test('async builder matches synchronous output and reports per-chapter progress', async () => {
  const spine: SpineItem[] = [
    { index: 0, id: 'a', href: 'a.xhtml', path: 'a.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: true, resolved: true },
    { index: 1, id: 'b', href: 'b.xhtml', path: 'b.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: false, resolved: true },
    { index: 2, id: 'c', href: 'c.xhtml', path: 'c.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: true, resolved: true },
  ];
  const meta = { spine, languages: [], toc: [], manifest: {} } as unknown as BookMeta;
  const bytes = new TextEncoder().encode('<html><head><style>p { color: red }</style></head><body><p>Text</p></body></html>');
  const files = { 'a.xhtml': bytes, 'b.xhtml': bytes, 'c.xhtml': bytes };
  const input = { meta, files };
  const progress: Array<[number, number]> = [];
  let yields = 0;

  const asyncBook = await buildWholeBookAsync(input, {
    onProgress: (completed, total) => progress.push([completed, total]),
    yieldControl: async () => { yields++; },
  });

  assert.deepEqual(asyncBook, buildWholeBook(input));
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
  assert.equal(yields, 2);
});

test('async builder stops after cancellation between chapters', async () => {
  const spine: SpineItem[] = [0, 1, 2].map((index) => ({
    index, id: String(index), href: `${index}.xhtml`, path: `${index}.xhtml`,
    mediaType: 'application/xhtml+xml', properties: [], linear: true, resolved: true,
  }));
  const meta = { spine, languages: [], toc: [], manifest: {} } as unknown as BookMeta;
  const bytes = new TextEncoder().encode('<html><body><p>Text</p></body></html>');
  let cancelled = false;
  const progress: Array<[number, number]> = [];
  const book = await buildWholeBookAsync({ meta, files: { '0.xhtml': bytes, '1.xhtml': bytes, '2.xhtml': bytes } }, {
    isCancelled: () => cancelled,
    onProgress: (completed, total) => progress.push([completed, total]),
    yieldControl: async () => { cancelled = true; },
  });

  assert.deepEqual(progress, [[1, 3]]);
  assert.equal(book, undefined);
});
