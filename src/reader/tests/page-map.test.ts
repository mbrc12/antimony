import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLayoutSnapshot, pageAt, pageOfChapterStart, pageOfTextOffset, pageTarget } from '../layout-snapshot';

const snapshot = createLayoutSnapshot({
  pages: [0, 1, 2, 3, 4, 5, 6, 7].map((index) => ({
    textRanges: [{ chapterIndex: index < 3 ? 5 : index < 6 ? 6 : 7, startOffset: [0, 900, 1800, 0, 800, 1700, 0, 1200][index], endOffset: 3000 }],
  })),
  pageChapters: [5, 5, 5, 6, 6, 6, 7, 7],
  pageOffsets: [0, 900, 1800, 0, 800, 1700, 0, 1200],
  chapterStarts: [null, null, null, null, null, 1, 4, 7],
  chapterLengths: [],
});

test('layout snapshot describes measured pages and chapter starts', () => {
  assert.deepEqual(pageTarget(snapshot, 1), { chapter: 5, offset: 0 });
  assert.deepEqual(pageTarget(snapshot, 5), { chapter: 6, offset: 800 });
  assert.deepEqual(pageTarget(snapshot, 8), { chapter: 7, offset: 1200 });
  assert.equal(pageOfChapterStart(snapshot, 5), 1);
  assert.equal(pageOfChapterStart(snapshot, 6), 4);
  assert.equal(pageOfChapterStart(snapshot, 8), null);
  assert.equal(pageAt(snapshot, 8)?.page, 8);
  assert.equal(pageAt(snapshot, 9), null);
});

test('text offsets resolve through measured end-exclusive text ranges', () => {
  const measured = createLayoutSnapshot({
    pages: [
      { textRanges: [{ chapterIndex: 1, startOffset: 0, endOffset: 100 }] },
      { textRanges: [{ chapterIndex: 1, startOffset: 100, endOffset: 200 }] },
    ], chapterStarts: [null, 1], chapterLengths: [0, 200],
  });
  assert.equal(pageOfTextOffset(measured, 1, 0), 1);
  assert.equal(pageOfTextOffset(measured, 1, 100), 2);
  assert.equal(pageOfTextOffset(measured, 1, 200), 2, 'past-end text offsets clamp to the final measured page');
});
