import assert from 'node:assert/strict';
// @ts-ignore Bun supplies this test-only module; the app uses Expo's TypeScript types.
import { mock, test } from 'bun:test';
import type { ReaderPreferences } from '@/reader/preferences';
import type { PageMap } from '@/reader/page-map';

// The store only needs the reading-mode default from preferences. Mock this
// module before loading the store so tests do not evaluate its Expo/RN font
// imports; this mock exists only in Bun's test runtime.
const testPreferences = { readingMode: 'paginated' } as ReaderPreferences;
mock.module('@/reader/preferences', () => ({ defaultReaderPreferences: testPreferences }));
const { useReader } = await import('./reader-store');

const map: PageMap = {
  pages: 8,
  chapters: [0, 0, 0, 1, 1, 1, 2, 2],
  offsets: [0, 900, 1800, 0, 800, 1700, 0, 1200],
  chapterFirstPage: Object.assign([], { 0: 1, 1: 4, 2: 7 }) as number[],
  chapterLengths: Object.assign([], { 0: 2600, 1: 2500, 2: 2400 }) as number[],
};

function resetReader(): void {
  useReader.getState().begin({ chapterIndex: 0, preferences: testPreferences, saved: null });
}

test('a direct page jump survives later page-map remeasurement', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().gotoOffset(1, 850);
  useReader.getState().goToPage(7);

  const resized: PageMap = {
    ...map,
    pages: 9,
    chapters: [0, 0, 0, 1, 1, 1, 2, 2, 2],
    offsets: [0, 700, 1500, 0, 700, 1500, 0, 900, 1800],
    chapterFirstPage: Object.assign([], { 0: 1, 1: 4, 2: 7 }) as number[],
  };
  useReader.getState().layout(resized);

  assert.equal(useReader.getState().paging.page, 7);
  assert.equal(useReader.getState().paging.entryTarget, null);
});

test('remeasurement preserves position among image-only pages sharing an offset', () => {
  resetReader();
  const imageMap: PageMap = {
    pages: 5,
    chapters: [0, 0, 0, 0, 0],
    offsets: [0, 200, 0, 100, 300],
    chapterFirstPage: Object.assign([], { 0: 1 }) as number[],
    chapterLengths: Object.assign([], { 0: 400 }) as number[],
  };
  useReader.getState().layout(imageMap);
  useReader.getState().goToPage(3, false);

  useReader.getState().layout({
    ...imageMap,
    pages: 6,
    chapters: [0, 0, 0, 0, 0, 0],
    offsets: [0, 200, 0, 100, 300, 500],
  });

  assert.equal(useReader.getState().paging.page, 3, 'the duplicate-offset occurrence remains selected');
});

test('reflow preserves occurrence zero while normal offset jumps prefer text', () => {
  resetReader();
  const imageThenText: PageMap = {
    pages: 3,
    chapters: [0, 0, 0],
    offsets: [0, 0, 200],
    textPages: [false, true, true],
    chapterFirstPage: Object.assign([], { 0: 1 }) as number[],
    chapterLengths: Object.assign([], { 0: 300 }) as number[],
  };
  useReader.getState().layout(imageThenText);
  useReader.getState().goToPage(1, false);
  useReader.getState().layout(imageThenText);
  assert.equal(useReader.getState().paging.page, 1, 'an explicit zero occurrence keeps the image page');

  useReader.getState().gotoOffset(0, 0);
  assert.equal(useReader.getState().paging.page, 2, 'an ordinary offset jump chooses the text page');
});

test('reflow preserves an image page occurrence when text offsets move', () => {
  resetReader();
  useReader.getState().layout({
    pages: 5,
    chapters: [0, 0, 0, 0, 0],
    offsets: [0, 200, 200, 200, 400],
    textPages: [true, true, false, false, true],
    chapterFirstPage: Object.assign([], { 0: 1 }) as number[],
    chapterLengths: Object.assign([], { 0: 500 }) as number[],
  });
  useReader.getState().goToPage(4, false);

  useReader.getState().layout({
    pages: 5,
    chapters: [0, 0, 0, 0, 0],
    offsets: [0, 150, 150, 150, 400],
    textPages: [true, true, false, false, true],
    chapterFirstPage: Object.assign([], { 0: 1 }) as number[],
    chapterLengths: Object.assign([], { 0: 500 }) as number[],
  });

  assert.equal(useReader.getState().paging.page, 4);
});

test('chapter-local offset jump resolves against the whole-book map immediately', () => {
  resetReader();
  useReader.getState().layout(map);

  useReader.getState().gotoOffset(1, 850);
  assert.equal(useReader.getState().chapterIndex, 1);
  assert.equal(useReader.getState().paging.page, 5);
  assert.equal(useReader.getState().paging.pages, map.pages, 'known total pages are retained without waiting for layout');
  assert.equal(useReader.getState().paging.targetResolved, true);
  const jump = useReader.getState().offsetJump;
  assert.ok(jump);
  assert.deepEqual({ chapterIndex: jump.chapterIndex, offset: jump.offset }, { chapterIndex: 1, offset: 850 });
  assert.equal(useReader.getState().pageMap, map, 'chapter navigation keeps the whole-book map');
});

test('chapter start navigation uses the chapter first page, not book page one', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().openStart(2);
  assert.equal(useReader.getState().paging.page, 7);
  assert.equal(useReader.getState().paging.entryTarget, null);
});

test('cross-chapter anchor jumps retain whole-book paging geometry until anchor resolution', () => {
  resetReader();
  useReader.getState().layout(map);

  useReader.getState().gotoAnchor('target-id', true, 2);
  const pending = useReader.getState();
  assert.equal(pending.anchor, 'target-id');
  assert.equal(pending.anchorChapter, 2);
  assert.equal(pending.paging.entryTarget, 'anchor');
  assert.equal(pending.paging.pages, map.pages, 'chapter entry does not discard whole-book geometry');

  useReader.getState().pagingAction({ type: 'resolvedPage', page: 8 });
  assert.equal(useReader.getState().paging.page, 8);
  assert.equal(useReader.getState().paging.pages, map.pages);
});
