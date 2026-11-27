import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_PAGE_MAP, pageInChapter, pageOfChapter, pageOfOffset, pageTarget } from './page-map';
import type { PageMap } from './page-map';

// Three chapters: pages 1-3 (ch 5), 4-6 (ch 6), 7-8 (ch 7).
const map: PageMap = {
  pages: 8,
  chapters: [5, 5, 5, 6, 6, 6, 7, 7],
  offsets: [0, 900, 1800, 0, 800, 1700, 0, 1200],
  chapterFirstPage: Object.assign([], { 5: 1, 6: 4, 7: 7 }) as number[],
  chapterLengths: Object.assign([], { 5: 2600, 6: 2500, 7: 2400 }) as number[],
};

test('a page reports the chapter and offset it shows', () => {
  assert.deepEqual(pageTarget(map, 1), { chapter: 5, offset: 0 });
  assert.deepEqual(pageTarget(map, 5), { chapter: 6, offset: 800 });
  assert.deepEqual(pageTarget(map, 8), { chapter: 7, offset: 1200 });
  assert.deepEqual(pageTarget(EMPTY_PAGE_MAP, 4), { chapter: 0, offset: 0 });
});

test('chapters map to their first page and back', () => {
  assert.equal(pageOfChapter(map, 5), 1);
  assert.equal(pageOfChapter(map, 6), 4);
  assert.equal(pageOfChapter(map, 9), null);
  assert.equal(pageOfOffset(map, 6, 0), 4, 'chapter start');
  assert.equal(pageOfOffset(map, 6, 850), 5, 'mid-chapter offset');
  assert.equal(pageOfOffset(map, 6, 5000), 6, 'past the chapter end clamps to its last page');
  assert.equal(pageOfOffset(map, 9, 0), 1, 'unknown chapter falls back to page one');
});

test('chapter-local progress counts only the chapter pages', () => {
  assert.deepEqual(pageInChapter(map, 1), { page: 1, pages: 3 });
  assert.deepEqual(pageInChapter(map, 5), { page: 2, pages: 3 });
  assert.deepEqual(pageInChapter(map, 8), { page: 2, pages: 2 });
});
