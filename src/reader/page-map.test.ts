import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageEnd, pageForOffset, pageOffset } from './page-map';

// A three-page chapter: offsets 0, 900 and 1800, text ending at 2700.
const chars = [0, 900, 1800];
const length = 2700;

test('a page maps to the text it starts with and the text after it', () => {
  assert.equal(pageOffset(chars, 1, length), 0);
  assert.equal(pageEnd(chars, 1, length), 900);
  assert.equal(pageOffset(chars, 2, length), 900);
  assert.equal(pageEnd(chars, 2, length), 1800);
  assert.equal(pageEnd(chars, 3, length), 2700, 'the last page ends with the chapter');
});

test('an offset maps to the page that shows it', () => {
  assert.equal(pageForOffset(chars, 0), 1);
  assert.equal(pageForOffset(chars, 899), 1);
  assert.equal(pageForOffset(chars, 900), 2);
  assert.equal(pageForOffset(chars, 1799), 2);
  assert.equal(pageForOffset(chars, 1800), 3);
  assert.equal(pageForOffset(chars, 99999), 3, 'offsets past the map stay on the last page');
});

test('an empty map is page one and keeps offsets valid', () => {
  assert.equal(pageForOffset([], 500), 1);
  assert.equal(pageOffset([], 1, 500), 0);
  assert.equal(pageEnd([], 1, 500), 500);
  assert.equal(pageOffset(chars, 99, length), 1800, 'out-of-range pages clamp');
});
