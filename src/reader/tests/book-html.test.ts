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

test('chapter images do not retain browser lazy loading', () => {
  const meta = { spine: [{ index: 0, id: 'a', href: 'a.xhtml', path: 'a.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: true, resolved: true }], languages: [], toc: [], manifest: {} } as unknown as BookMeta;
  const html = '<html><body><img src="image.jpg" loading="lazy"><img src="data:image/png;base64,AA==" loading=lazy></body></html>';
  const book = buildWholeBook({ meta, files: { 'a.xhtml': new TextEncoder().encode(html) } });
  assert.doesNotMatch(book.body, /\sloading\s*=/);
  assert.match(book.body, /data-src="image.jpg"/);
  assert.match(book.body, /src="data:image\/png;base64,AA=="/);
});

test('image dimensions reserve aspect ratio without duplicating inline styles', () => {
  const spine: SpineItem[] = [
    { index: 0, id: 'a', href: 'a.xhtml', path: 'a.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: true, resolved: true },
  ];
  const meta = { spine, languages: [], toc: [], manifest: {} } as unknown as BookMeta;
  const html = '<html><body><img src="image.jpg" width="300" height="200" style="width: 100%; height: auto"></body></html>';
  const book = buildWholeBook({ meta, files: { 'a.xhtml': new TextEncoder().encode(html) } });

  assert.match(book.body, /data-image-loading="true" data-src="image.jpg"/);
  assert.match(book.body, /width="300" height="200"/);
  assert.match(book.body, /style="width: 100%; height: auto; aspect-ratio: 300 \/ 200"/);
  assert.equal((book.body.match(/\sstyle=/g) ?? []).length, 1);
});

test('image preparation never reads lazy image entries for dimensions', () => {
  const meta = { spine: [{ index: 0, id: 'a', href: 'a.xhtml', path: 'a.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: true, resolved: true }], languages: [], toc: [], manifest: {} } as unknown as BookMeta;
  const html = '<html><body><img src="lazy.jpg" width="300" height="200"><img src="missing.jpg"></body></html>';
  let readCount = 0;
  const book = buildWholeBook({
    meta,
    files: { 'a.xhtml': new TextEncoder().encode(html) },
    readImage: () => { readCount++; throw new Error('must stay lazy'); },
  });

  assert.equal(readCount, 0);
  assert.match(book.body, /data-src="lazy.jpg"[^>]*width="300" height="200"[^>]*aspect-ratio: 300 \/ 200/);
  assert.match(book.body, /data-src="missing.jpg"/);
  assert.deepEqual([...book.imageChapters.keys()], ['lazy.jpg', 'missing.jpg']);
});

test('image reservation preserves publisher aspect ratio and multiline styles', () => {
  const meta = { spine: [{ index: 0, id: 'a', href: 'a.xhtml', path: 'a.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: true, resolved: true }], languages: [], toc: [], manifest: {} } as unknown as BookMeta;
  const html = '<html><body><img src="image.png" width="300" height="200" style="width: 100%;\n aspect-ratio: 3 / 2;\n height: auto"></body></html>';
  const png = new Uint8Array(24);
  png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  new DataView(png.buffer).setUint32(16, 1050);
  new DataView(png.buffer).setUint32(20, 530);
  const book = buildWholeBook({ meta, files: { 'a.xhtml': new TextEncoder().encode(html), 'image.png': png } });
  assert.match(book.body, /aspect-ratio: 3 \/ 2/);
  assert.doesNotMatch(book.body, /aspect-ratio: 300 \/ 200/);
  assert.equal((book.body.match(/\sstyle=/g) ?? []).length, 1);
});

test('width-only declarations use natural ratio and preserve percentage dimensions', () => {
  const meta = { spine: [{ index: 0, id: 'a', href: 'a.xhtml', path: 'a.xhtml', mediaType: 'application/xhtml+xml', properties: [], linear: true, resolved: true }], languages: [], toc: [], manifest: {} } as unknown as BookMeta;
  const png = new Uint8Array(24);
  png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  new DataView(png.buffer).setUint32(16, 1050);
  new DataView(png.buffer).setUint32(20, 530);
  const html = '<html><body><img src="image.png" width="300"><img src="image.png" width="100%" height="auto"></body></html>';
  const book = buildWholeBook({ meta, files: { 'a.xhtml': new TextEncoder().encode(html), 'image.png': png } });
  assert.match(book.body, /width="300"/);
  assert.match(book.body, /height="530"/);
  assert.match(book.body, /style="aspect-ratio: 1050 \/ 530"/);
  assert.match(book.body, /width="100%" height="auto" style="aspect-ratio: 1050 \/ 530"/);
  assert.equal((book.body.match(/\swidth=/g) ?? []).length, 2);
  assert.equal((book.body.match(/\sheight=/g) ?? []).length, 2);
  assert.equal((book.body.match(/\sstyle=/g) ?? []).length, 2);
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
