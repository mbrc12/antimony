import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createLayoutSnapshot, continuousAnchorTop, continuousChapterStart, pageAt, pageOfAnchor, pageOfChapterStart,
  pageOfImageLocation, pageOfTextLocation,
} from '../layout-snapshot';

test('pages support multiple chapter spans and retain one-based page numbering', () => {
  const snapshot = createLayoutSnapshot({
    pages: [
      { textRanges: [{ chapterIndex: 0, startOffset: 0, endOffset: 100 }] },
      { textRanges: [
        { chapterIndex: 0, startOffset: 100, endOffset: 140 },
        { chapterIndex: 2, startOffset: 0, endOffset: 60 },
      ] },
    ], chapterStarts: [1, null, 2], chapterLengths: [140, 0, 60],
  });
  assert.equal(pageAt(snapshot, 2)?.page, 2);
  assert.equal(pageAt(snapshot, 0), null);
  assert.equal(pageOfChapterStart(snapshot, 2), 2);
  assert.equal(pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 2, charOffset: 10 }), 2);
});

test('text lookup indexes individual ranges on a page and leaves gaps unresolved', () => {
  const snapshot = createLayoutSnapshot({
    pages: [
      { textRanges: [
        { chapterIndex: 0, startOffset: 0, endOffset: 10 },
        { chapterIndex: 0, startOffset: 20, endOffset: 30 },
      ] },
      { textRanges: [{ chapterIndex: 0, startOffset: 30, endOffset: 40 }] },
    ], chapterStarts: [1], chapterLengths: [40],
  });
  assert.equal(pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 0, charOffset: 5 }), 1);
  assert.equal(pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 0, charOffset: 25 }), 1);
  assert.equal(
    pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 0, charOffset: 10 }),
    null,
    'a gap is not covered by either end-exclusive range',
  );
  assert.equal(pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 0, charOffset: 30 }), 2);
  assert.equal(pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 0, charOffset: 40 }), null, 'the final range end is excluded');
});

test('text ranges use end-exclusive boundaries', () => {
  const snapshot = createLayoutSnapshot({
    pages: [
      { textRanges: [{ chapterIndex: 0, startOffset: 0, endOffset: 100 }] },
      { textRanges: [{ chapterIndex: 0, startOffset: 100, endOffset: 200 }] },
    ], chapterStarts: [1], chapterLengths: [200],
  });
  assert.equal(pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 0, charOffset: 0 }), 1);
  assert.equal(pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 0, charOffset: 99 }), 1);
  assert.equal(pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 0, charOffset: 100 }), 2);
  assert.equal(pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 0, charOffset: 200 }), null);
  assert.equal(pageOfTextLocation(snapshot, { kind: 'text', chapterIndex: 5, charOffset: 0 }), null);
});

test('image identity lookups support ids, ordinals, and occurrences spanning pages', () => {
  const snapshot = createLayoutSnapshot({
    pages: [
      { textRanges: [], imageOccurrences: [
        { chapterIndex: 4, identity: { kind: 'ordinal', ordinal: 3 }, startFraction: 0, endFraction: 0.4 },
        { chapterIndex: 4, identity: { kind: 'id', id: 'fig-a' }, startFraction: 0, endFraction: 0.25 },
      ] },
      { textRanges: [], imageOccurrences: [
        { chapterIndex: 4, identity: { kind: 'ordinal', ordinal: 3 }, startFraction: 0.4, endFraction: 1 },
        { chapterIndex: 4, identity: { kind: 'id', id: 'fig-a' }, startFraction: 0.25, endFraction: 1 },
      ] },
    ], chapterStarts: [null, null, null, null, 1], chapterLengths: [0, 0, 0, 0, 0],
  });
  const ordinalLocation = (imagePosition: number) => ({
    kind: 'image' as const, chapterIndex: 4, image: { kind: 'ordinal' as const, ordinal: 3 }, imagePosition,
  });
  assert.equal(pageOfImageLocation(snapshot, ordinalLocation(0)), 1);
  assert.equal(pageOfImageLocation(snapshot, ordinalLocation(0.4)), 2, 'a shared boundary belongs to the next segment');
  assert.equal(pageOfImageLocation(snapshot, ordinalLocation(0.8)), 2);
  assert.equal(pageOfImageLocation(snapshot, ordinalLocation(1)), 2, 'fraction 1 belongs to the final segment');
  assert.equal(pageOfImageLocation(snapshot, ordinalLocation(-0.1)), null);
  assert.equal(pageOfImageLocation(snapshot, {
    kind: 'image', chapterIndex: 4, image: { kind: 'id', id: 'fig-a' }, imagePosition: 0.8,
  }), 2);
  assert.equal(pageOfImageLocation(snapshot, {
    kind: 'image', chapterIndex: 0, image: { kind: 'ordinal', ordinal: 3 }, imagePosition: 0,
  }), null);
  assert.deepEqual(snapshot.pages[1].imageOccurrences[0], {
    chapterIndex: 4, identity: { kind: 'ordinal', ordinal: 3 }, startFraction: 0.4, endFraction: 1,
  });
});

test('horizontal image overflow resolves to the first page with the same vertical interval', () => {
  const image = { chapterIndex: 0, identity: { kind: 'ordinal' as const, ordinal: 0 }, startFraction: 0, endFraction: 1 };
  const snapshot = createLayoutSnapshot({
    pages: [{ textRanges: [], imageOccurrences: [image] }, { textRanges: [], imageOccurrences: [image] }],
    chapterStarts: [1], chapterLengths: [0],
  });
  assert.equal(pageOfImageLocation(snapshot, { kind: 'image', chapterIndex: 0, image: image.identity, imagePosition: 0.5 }), 1);
  assert.equal(pageOfImageLocation(snapshot, { kind: 'image', chapterIndex: 0, image: image.identity, imagePosition: 1 }), 1);
});

test('continuous chapter starts and anchors retain absolute, chapter-scoped coordinates', () => {
  const snapshot = createLayoutSnapshot({
    pages: [], chapterStarts: [], chapterLengths: [0, 120, 240],
    continuousChapterStarts: [0, 410, 980], continuousScrollTop: 320, continuousScrollLimit: 1500,
    continuousAnchors: [
      { chapterIndex: 1, name: 'section', top: 560 },
      { chapterIndex: 2, name: 'section', top: 1110 },
      { chapterIndex: 2, name: 'chapter-name', top: 1120 },
      { chapterIndex: 2, name: 'invalid', top: -1 },
    ],
  });
  assert.equal(snapshot.pages.length, 0);
  assert.equal(snapshot.chapterLengths[2], 240, 'digest lengths do not depend on a page map');
  assert.equal(continuousChapterStart(snapshot, 2), 980);
  assert.equal(continuousAnchorTop(snapshot, 1, 'section'), 560);
  assert.equal(continuousAnchorTop(snapshot, 2, 'section'), 1110);
  assert.equal(continuousAnchorTop(snapshot, 2, 'chapter-name'), 1120);
  assert.equal(continuousAnchorTop(snapshot, 1, 'missing'), null);
  assert.equal(snapshot.continuousScrollTop, 320);
  assert.equal(snapshot.continuousScrollLimit, 1500);
});

test('anchors are chapter-scoped and invalid page targets are ignored', () => {
  const snapshot = createLayoutSnapshot({
    pages: [{ textRanges: [] }, { textRanges: [] }],
    anchors: [
      { chapterIndex: 1, name: 'part', page: 1 },
      { chapterIndex: 4, name: 'part', page: 2 },
      { chapterIndex: 4, name: 'invalid', page: 3 },
    ], chapterStarts: [null, 1, null, null, 2], chapterLengths: [0, 0, 0, 0, 0],
  });
  assert.equal(pageOfAnchor(snapshot, 1, 'part'), 1);
  assert.equal(pageOfAnchor(snapshot, 4, 'part'), 2);
  assert.equal(pageOfAnchor(snapshot, 4, 'invalid'), null);
});
