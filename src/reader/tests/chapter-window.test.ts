import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookChapterLengths, chapterPagePosition } from '../chapter-window';

test('chapter-local page position counts the contiguous ownership run', () => {
  const pageChapters = [3, 3, null, 8, 8, 8, 12];
  assert.deepEqual(chapterPagePosition(pageChapters, 5), { pageNumber: 2, pageCount: 3 });
  assert.deepEqual(chapterPagePosition(pageChapters, 7), { pageNumber: 1, pageCount: 1 });
});

test('unknown-owner and invalid strip pages have no chapter-local position', () => {
  const pages = [3, null, 8];
  for (const page of [0, -1, 1.5, 4, Number.NaN]) {
    assert.deepEqual(chapterPagePosition(pages, page), { pageNumber: null, pageCount: 0 });
  }
  assert.deepEqual(chapterPagePosition(pages, 2), { pageNumber: null, pageCount: 0 });
  assert.deepEqual(chapterPagePosition([], 1), { pageNumber: null, pageCount: 0 });
});

test('book lengths fill non-readable spine gaps without guessing readable lengths', () => {
  assert.deepEqual(bookChapterLengths(6, [0, 2, 4], [100, null, 200, null, undefined]),
    [100, 0, 200, 0, null, 0]);
});
