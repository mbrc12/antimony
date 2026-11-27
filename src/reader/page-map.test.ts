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
  assert.equal(pageOfOffset(map, 6, 800), 5, 'an exact page-start offset selects that page');
  assert.equal(pageOfOffset(map, 6, 850), 5, 'mid-chapter offset');
  assert.equal(pageOfOffset(map, 6, Number.NaN), 4, 'invalid offsets fall back to the chapter start');
  assert.equal(pageOfOffset(map, 6, 5000), 6, 'past the chapter end clamps to its last page');
  assert.equal(pageOfOffset(map, 9, 0), 1, 'unknown chapter falls back to page one');
});

test('offset lookup tolerates nonmonotonic measurements and shared image-page offsets', () => {
  const imagePages: PageMap = {
    pages: 5,
    chapters: [6, 6, 6, 6, 6],
    offsets: [0, 200, 0, 100, 300],
    chapterFirstPage: Object.assign([], { 6: 1 }) as number[],
    chapterLengths: Object.assign([], { 6: 400 }) as number[],
  };

  assert.deepEqual(pageTarget(imagePages, 3), { chapter: 6, offset: 200 }, 'an image page inherits the preceding text offset');
  assert.equal(pageOfOffset(imagePages, 6, 200), 2, 'an offset resolves to its first page by default');
  assert.equal(pageOfOffset(imagePages, 6, 200, 1), 3, 'reflow can preserve a duplicate-offset page occurrence');
  assert.equal(pageOfOffset(imagePages, 6, 250), 2, 'between offsets resolves to the preceding text page, not its trailing image');
});

test('text-page metadata skips a leading illustration for offsets between text pages', () => {
  const imageThenText: PageMap = {
    pages: 3,
    chapters: [6, 6, 6],
    offsets: [0, 0, 200],
    textPages: [false, true, true],
    chapterFirstPage: Object.assign([], { 6: 1 }) as number[],
    chapterLengths: Object.assign([], { 6: 300 }) as number[],
  };

  assert.equal(pageOfOffset(imageThenText, 6, 100), 2);
  assert.equal(pageOfOffset(imageThenText, 6, 0), 2, 'ordinary offset jumps select the text page');
  assert.equal(pageOfOffset(imageThenText, 6, 0, 0), 1, 'reflow can retain the leading image page');
});

test('between-offset and past-end lookups choose the first page in an equal-offset run', () => {
  const duplicateRuns: PageMap = {
    pages: 5,
    chapters: [6, 6, 6, 6, 6],
    offsets: [0, 100, 100, 200, 200],
    chapterFirstPage: Object.assign([], { 6: 1 }) as number[],
    chapterLengths: Object.assign([], { 6: 250 }) as number[],
  };

  assert.equal(pageOfOffset(duplicateRuns, 6, 150), 2, 'use the first page of the preceding offset run');
  assert.equal(pageOfOffset(duplicateRuns, 6, 100), 2, 'an exact offset defaults to its first page');
  assert.equal(pageOfOffset(duplicateRuns, 6, 100, 1), 3, 'explicit reflow occurrence can retain a later duplicate page');
  assert.equal(pageOfOffset(duplicateRuns, 6, 250), 4, 'past-end clamps to the first page of the final run');
});

test('chapter-local progress counts only the chapter pages', () => {
  assert.deepEqual(pageInChapter(map, 1), { page: 1, pages: 3 });
  assert.deepEqual(pageInChapter(map, 5), { page: 2, pages: 3 });
  assert.deepEqual(pageInChapter(map, 8), { page: 2, pages: 2 });
});
