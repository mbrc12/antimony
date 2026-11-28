import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookMeta } from '@/epub/types';
import { archiveHash, isPng, rasterCacheKey, rasterSize, svgLogicalSize, svgPaths } from '../raster';
import { bytesToBase64, base64ToBytes } from '../base64';

const encoder = new TextEncoder();

function meta(paths: string[]): BookMeta {
  const manifest = Object.fromEntries(paths.map((path, index) => [
    `i${index}`, {
      id: `i${index}`, href: path, path, properties: [],
      mediaType: /\.svg$/i.test(path) ? 'image/svg+xml' : 'image/png',
    },
  ]));
  return { manifest } as unknown as BookMeta;
}

test('logical SVG size prefers explicit dimensions over the viewBox', () => {
  const sized = encoder.encode('<svg width="120" height="80" viewBox="0 0 600 400"><path d="M0 0h1"/></svg>');
  assert.deepEqual(svgLogicalSize(sized), { width: 120, height: 80 });
  const boxed = encoder.encode('<svg viewBox="0 0 600 400"></svg>');
  assert.deepEqual(svgLogicalSize(boxed), { width: 600, height: 400 });
  assert.equal(svgLogicalSize(encoder.encode('<svg viewBox="0 0 0 0"></svg>')), undefined);
});

test('raster size caps the longest edge without changing aspect ratio', () => {
  assert.deepEqual(rasterSize({ width: 600, height: 400 }), { width: 600, height: 400 });
  assert.deepEqual(rasterSize({ width: 4096, height: 2048 }), { width: 2048, height: 1024 });
  assert.deepEqual(rasterSize({ width: 100, height: 4000 }), { width: 51, height: 2048 });
});

test('manifest SVG paths are listed once, sorted, without reading bytes', () => {
  const paths = svgPaths(meta(['b.svg', 'a.svg', 'c.png', 'a.svg']));
  assert.deepEqual(paths, ['a.svg', 'b.svg']);
});

test('the illustration cache key carries archive identity and renderer version', () => {
  const first = rasterCacheKey('book');
  assert.notEqual(first, rasterCacheKey('other'));
  assert.match(first, /-v\d+$/);
  assert.notEqual(archiveHash('a.epub'), archiveHash('b.epub'));
  assert.equal(archiveHash('a.epub'), archiveHash('a.epub'));
});

test('PNG validation rejects truncated or foreign bytes', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  assert.equal(isPng(png), true);
  assert.equal(isPng(png.subarray(0, 6)), false);
  assert.equal(isPng(encoder.encode('<svg/>')), false);
});

test('base64 helpers round-trip every byte value', () => {
  const bytes = new Uint8Array(256);
  for (let index = 0; index < 256; index++) bytes[index] = index;
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
  assert.equal(bytesToBase64(new Uint8Array([0])), 'AA==');
});
