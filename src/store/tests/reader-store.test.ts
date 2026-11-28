import assert from 'node:assert/strict';
// @ts-ignore Bun supplies this test-only module; the app uses Expo's TypeScript types.
import { mock, test } from 'bun:test';
import type { ReaderPreferences } from '@/reader/preferences';
import type { PageMap } from '@/reader/page-map';

// The store only needs the reading-mode default from preferences. Mock this
// module before loading the store so tests do not evaluate its Expo/RN font
// imports; this mock exists only in Bun's test runtime.
const testPreferences = { readingMode: 'paginated' } as ReaderPreferences;
const persistedPreferences = new Map<number, string>();
mock.module('@/reader/preferences', () => ({ defaultReaderPreferences: testPreferences, normalizeReaderPreferences: (value: ReaderPreferences) => value }));
mock.module('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    execSync() {},
    getFirstSync: () => {
      const value = persistedPreferences.get(1);
      return value === undefined ? null : { value };
    },
    runSync: (_sql: string, value: string) => persistedPreferences.set(1, value),
  }),
}));
const { useReader } = await import('../reader-store');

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

test('startup position readiness resets per session and is acknowledged in the store', () => {
  resetReader();
  assert.equal(useReader.getState().initialPositionApplied, false);
  useReader.getState().initialPositionAppliedNow();
  assert.equal(useReader.getState().initialPositionApplied, true);
  useReader.getState().documentStarted();
  assert.equal(useReader.getState().initialPositionApplied, false);
  useReader.getState().initialPositionAppliedNow();
  resetReader();
  assert.equal(useReader.getState().initialPositionApplied, false, 'a new book cannot inherit the prior session acknowledgment');
});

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
  useReader.getState().gotoChapter(2);
  assert.equal(useReader.getState().paging.page, 7);
  assert.equal(useReader.getState().paging.entryTarget, null);
});

test('cross-chapter anchor jumps retain whole-book paging geometry until anchor resolution', () => {
  resetReader();
  useReader.getState().layout(map);

  useReader.getState().gotoAnchor('target-id', 2);
  const pending = useReader.getState();
  assert.equal(pending.anchor, 'target-id');
  assert.equal(pending.anchorChapter, 2);
  assert.equal(pending.paging.entryTarget, 'anchor');
  assert.equal(pending.paging.pages, map.pages, 'chapter entry does not discard whole-book geometry');

  useReader.getState().resolveAnchorPage(8, useReader.getState().navigationRevision);
  assert.equal(useReader.getState().paging.page, 8);
  assert.equal(useReader.getState().paging.pages, map.pages);
});

test('layout re-applies the same native page after geometry changes', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().goToPage(5, false);
  const revision = useReader.getState().pageRevision;

  useReader.getState().layout({
    ...map,
    offsets: [0, 800, 1600, 0, 700, 1500, 0, 1000],
  });

  assert.equal(useReader.getState().paging.page, 5);
  assert.equal(useReader.getState().pageRevision, revision + 1, 'geometry invalidates the native page even when its number is unchanged');
});

test('preview and progress messages are gated by the current mode', () => {
  resetReader();
  const store = useReader.getState();
  store.previewPage(3, 8, useReader.getState().navigationRevision);
  assert.deepEqual(useReader.getState().progress, { mode: 'paginated', page: 3, pages: 8 });

  store.setPreferences({ readingMode: 'continuous' });
  store.previewPage(4, 9, useReader.getState().navigationRevision);
  store.acceptProgress({ mode: 'paginated', page: 4, pages: 9 }, useReader.getState().navigationRevision);
  store.acceptProgress({ mode: 'continuous', fraction: 0.5 }, useReader.getState().navigationRevision);
  assert.deepEqual(useReader.getState().progress, { mode: 'continuous', fraction: 0.5 });

  store.setPreferences({ readingMode: 'paginated' });
  const progressAfterSwitch = useReader.getState().progress;
  store.acceptProgress({ mode: 'continuous', fraction: 0.9 }, useReader.getState().navigationRevision);
  assert.deepEqual(useReader.getState().progress, progressAfterSwitch, 'late progress from the previous mode is ignored');
});

test('settled pages use current mode and centralized paging transitions', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().settlePage(4, useReader.getState().navigationRevision);
  assert.equal(useReader.getState().paging.page, 4);
  assert.equal(useReader.getState().paging.entryTarget, null);

  useReader.getState().setPreferences({ readingMode: 'continuous' });
  const pageAfterModeChange = useReader.getState().paging.page;
  useReader.getState().settlePage(6, useReader.getState().navigationRevision);
  assert.equal(useReader.getState().paging.page, pageAfterModeChange, 'late settled-page messages cannot change continuous-mode paging');
});

test('reported location and current chapter follow session entry and active mode', () => {
  useReader.getState().begin({
    chapterIndex: 2,
    preferences: testPreferences,
    saved: { chapterIndex: 2, charOffset: 321 },
  });
  assert.deepEqual(useReader.getState().location, { chapterIndex: 2, charOffset: 321, fraction: 0 });
  assert.equal(useReader.getState().currentChapter(), 2);

  useReader.getState().layout(map);
  useReader.getState().goToPage(5, false);
  assert.equal(useReader.getState().currentChapter(), 1, 'paginated chapter comes from the selected page');

  useReader.getState().setPreferences({ readingMode: 'continuous' });
  useReader.getState().reportLocation({ chapterIndex: 2, charOffset: 777, fraction: 0.4 }, useReader.getState().navigationRevision);
  assert.equal(useReader.getState().currentChapter(), 2);
  const oldRevision = useReader.getState().navigationRevision;
  useReader.getState().setPreferences({ readingMode: 'paginated' });
  const chapterAfterModeChange = useReader.getState().currentChapter();
  useReader.getState().reportLocation({ chapterIndex: 0, charOffset: 12, fraction: 0.1 }, oldRevision);
  assert.equal(useReader.getState().currentChapter(), chapterAfterModeChange, 'a late continuous location does not override paginated page ownership');
});

test('offset and anchor scroll results are accepted only for the active continuous target', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  useReader.getState().gotoOffset(2, 400);
  useReader.getState().settleScroll('anchor', 20, useReader.getState().navigationRevision);
  assert.equal(useReader.getState().paging.entryTarget, 'offset');
  useReader.getState().settleScroll('offset', 250, useReader.getState().navigationRevision);
  assert.equal(useReader.getState().paging.entryTarget, 'offset');
  assert.equal(useReader.getState().paging.targetResolved, true);
  assert.equal(useReader.getState().scrollCommand?.top, 250);
  assert.equal(useReader.getState().visibleChapter, 2);
});

test('reader preferences load once and persist edits in shared storage', () => {
  persistedPreferences.clear();
  persistedPreferences.set(1, JSON.stringify({ readingMode: 'continuous' }));
  useReader.setState({ preferencesLoaded: false });

  assert.equal(useReader.getState().loadPreferences(), null);
  assert.equal(useReader.getState().preferences.readingMode, 'continuous');
  persistedPreferences.set(1, JSON.stringify({ readingMode: 'paginated' }));
  assert.equal(useReader.getState().loadPreferences(), null);
  assert.equal(useReader.getState().preferences.readingMode, 'continuous', 'a second load does not overwrite live state');

  assert.equal(useReader.getState().setPreferences({ readingMode: 'paginated' }), null);
  assert.equal(JSON.parse(persistedPreferences.get(1)!).readingMode, 'paginated');
});

test('new native navigation rejects delayed page and anchor results', () => {
  resetReader();
  useReader.getState().layout(map);
  const oldRevision = useReader.getState().navigationRevision;
  useReader.getState().goToPage(7, false);
  const pageRevision = useReader.getState().navigationRevision;
  useReader.getState().settlePage(2, oldRevision);
  assert.equal(useReader.getState().paging.page, 7);
  useReader.getState().goToPage(7, false);
  assert.ok(useReader.getState().navigationRevision > pageRevision, 'same-page jumps issue a new command');

  useReader.getState().gotoAnchor('old', 1);
  const oldAnchor = useReader.getState().navigationRevision;
  useReader.getState().gotoAnchor('new', 2);
  useReader.getState().resolveAnchorPage(4, oldAnchor);
  assert.equal(useReader.getState().paging.targetResolved, false);
  useReader.getState().resolveAnchorPage(8, useReader.getState().navigationRevision);
  assert.equal(useReader.getState().paging.page, 8);
});

test('new continuous offset rejects a delayed result for an earlier target', () => {
  resetReader();
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  useReader.getState().gotoOffset(1, 10);
  const oldRevision = useReader.getState().navigationRevision;
  useReader.getState().gotoOffset(2, 20);
  useReader.getState().settleScroll('offset', 42, oldRevision);
  assert.equal(useReader.getState().scrollCommand, undefined);
  useReader.getState().settleScroll('offset', 250, useReader.getState().navigationRevision);
  assert.equal(useReader.getState().scrollCommand?.top, 250);
});

test('continuous targets clear only after their matching scroll command is applied', () => {
  resetReader();
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  useReader.getState().gotoOffset(2, 0);
  const revision = useReader.getState().navigationRevision;
  useReader.getState().settleScroll('offset', 500, revision);
  const command = useReader.getState().scrollCommand!;
  useReader.getState().scrollApplied(command.revision, revision - 1);
  assert.equal(useReader.getState().paging.entryTarget, 'offset');
  useReader.getState().scrollApplied(command.revision, revision);
  assert.equal(useReader.getState().paging.entryTarget, null);
  useReader.getState().reportLocation({ chapterIndex: 2, charOffset: 1500, fraction: 0.3 }, revision);
  useReader.getState().reflowTarget();
  assert.equal(useReader.getState().offsetJump, null, 'completed jump is not replayed after scrolling');
});

test('page turns are rejected outside pagination and at book boundaries', () => {
  resetReader();
  useReader.getState().turnPage(1);
  assert.equal(useReader.getState().paging.page, 1, 'unmeasured pages cannot turn');
  useReader.getState().layout(map);
  useReader.getState().turnPage(-1);
  assert.equal(useReader.getState().paging.page, 1, 'first page is a boundary');
  useReader.getState().turnPage(1);
  assert.equal(useReader.getState().paging.page, 2);
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  const pageAfterModeChange = useReader.getState().paging.page;
  useReader.getState().turnPage(1);
  assert.equal(useReader.getState().paging.page, pageAfterModeChange, 'continuous scrolling does not turn paginated pages');
});

test('stale locations cannot replace the latest reported position', () => {
  resetReader();
  const oldRevision = useReader.getState().navigationRevision;
  useReader.getState().gotoOffset(2, 100);
  const currentRevision = useReader.getState().navigationRevision;
  assert.equal(useReader.getState().reportLocation({ chapterIndex: 2, charOffset: 100, fraction: 0.5 }, currentRevision), true);
  assert.equal(useReader.getState().reportLocation({ chapterIndex: 0, charOffset: 0, fraction: 0 }, oldRevision), false);
  assert.equal(useReader.getState().location.chapterIndex, 2);
});

test('progress from an earlier navigation cannot overwrite the current preview', () => {
  resetReader();
  useReader.getState().layout(map);
  const oldRevision = useReader.getState().navigationRevision;
  useReader.getState().goToPage(7, false);
  const revision = useReader.getState().navigationRevision;
  useReader.getState().previewPage(7, 8, revision);
  useReader.getState().acceptProgress({ mode: 'paginated', page: 2, pages: 8 }, oldRevision);
  assert.deepEqual(useReader.getState().progress, { mode: 'paginated', page: 7, pages: 8 });
});

test('mode changes use the selected page when its location report is still pending', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().goToPage(5, false);
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  assert.deepEqual(
    { chapter: useReader.getState().offsetJump?.chapterIndex, offset: useReader.getState().offsetJump?.offset },
    { chapter: 1, offset: 800 },
  );
});

test('continuous typography reflow returns to the latest reported text, not an old jump', () => {
  resetReader();
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  useReader.getState().gotoOffset(2, 0);
  let revision = useReader.getState().navigationRevision;
  useReader.getState().settleScroll('offset', 500, revision);
  useReader.getState().scrollApplied(useReader.getState().scrollCommand!.revision, revision);
  useReader.getState().reportLocation({ chapterIndex: 2, charOffset: 1500, fraction: 0.4 }, revision);
  useReader.getState().fontReadyNow();
  useReader.getState().setPreferences({ fontSize: 20 });
  useReader.getState().reflowTarget();
  assert.deepEqual(
    { chapter: useReader.getState().offsetJump?.chapterIndex, offset: useReader.getState().offsetJump?.offset },
    { chapter: 2, offset: 1500 },
  );
  revision = useReader.getState().navigationRevision;
  useReader.getState().settleScroll('offset', 900, revision);
  assert.equal(useReader.getState().scrollCommand?.top, 900);
});

test('chapter selection is resolved in the store for both reading modes', () => {
  resetReader();
  useReader.getState().layout(map);
  const turnKey = useReader.getState().turnKey;
  useReader.getState().gotoChapter(2);
  assert.equal(useReader.getState().paging.page, 7);
  assert.equal(useReader.getState().turnKey, turnKey, 'contents jumps do not animate');
  useReader.getState().gotoChapter(1, 'section');
  assert.equal(useReader.getState().anchorChapter, 1);
  assert.equal(useReader.getState().anchor, 'section');
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  useReader.getState().gotoChapter(2);
  assert.equal(useReader.getState().offsetJump?.chapterIndex, 2);
  assert.equal(useReader.getState().offsetJump?.offset, 0);
});

test('offset navigation publishes its target and page as one state transition', () => {
  resetReader();
  useReader.getState().layout(map);
  const snapshots: { chapter?: number; offset?: number; page: number }[] = [];
  const unsubscribe = useReader.subscribe((state) => snapshots.push({
    chapter: state.offsetJump?.chapterIndex, offset: state.offsetJump?.offset, page: state.paging.page,
  }));
  try {
    useReader.getState().gotoOffset(1, 850);
  } finally {
    unsubscribe();
  }
  assert.deepEqual(snapshots, [{ chapter: 1, offset: 850, page: 5 }]);
});

test('mode switch publishes its new flow and location target together', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().goToPage(5, false);
  const snapshots: { mode: string; chapter?: number; offset?: number }[] = [];
  const unsubscribe = useReader.subscribe((state) => snapshots.push({
    mode: state.preferences.readingMode, chapter: state.offsetJump?.chapterIndex, offset: state.offsetJump?.offset,
  }));
  try {
    useReader.getState().setPreferences({ readingMode: 'continuous' });
  } finally {
    unsubscribe();
  }
  assert.deepEqual(snapshots, [{ mode: 'continuous', chapter: 1, offset: 800 }]);
});

test('contents chosen before measurement includes an opening illustration', () => {
  resetReader();
  useReader.getState().gotoChapter(2);
  assert.equal(useReader.getState().offsetJump?.chapterStart, true);
  useReader.getState().layout({
    pages: 4,
    chapters: [0, 0, 2, 2],
    offsets: [0, 100, 0, 0],
    textPages: [true, true, false, true],
    chapterFirstPage: Object.assign([], { 0: 1, 2: 3 }) as number[],
    chapterLengths: Object.assign([], { 0: 200, 2: 100 }) as number[],
  });
  assert.equal(useReader.getState().paging.page, 3, 'the chapter opening, not its first text page');
});

test('a new chapter target wins over a pending continuous typography reflow', () => {
  resetReader();
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  useReader.getState().fontReadyNow();
  useReader.getState().reportLocation({ chapterIndex: 2, charOffset: 500, fraction: 0.5 }, useReader.getState().navigationRevision);
  useReader.getState().setPreferences({ fontSize: 20 });
  useReader.getState().gotoChapter(1);
  useReader.getState().reflowTarget();
  assert.equal(useReader.getState().offsetJump?.chapterIndex, 1);
  assert.equal(useReader.getState().offsetJump?.offset, 0);
});

test('paginated layout messages cannot mutate a continuous session', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  const before = useReader.getState();
  useReader.getState().layout({ ...map, pages: 20 });
  assert.equal(useReader.getState().pageMap, before.pageMap);
  assert.equal(useReader.getState().pageRevision, before.pageRevision);
});

test('store actions update committed page progress and replace transient previews', () => {
  resetReader();
  useReader.getState().layout(map);
  assert.deepEqual(useReader.getState().progress, { mode: 'paginated', page: 1, pages: 8 });
  useReader.getState().gotoChapter(1);
  assert.deepEqual(useReader.getState().progress, { mode: 'paginated', page: 4, pages: 8 });
  const revision = useReader.getState().navigationRevision;
  useReader.getState().previewPage(5, 8, revision);
  assert.equal(useReader.getState().paging.page, 4);
  useReader.getState().settlePage(4, revision);
  assert.deepEqual(useReader.getState().progress, { mode: 'paginated', page: 4, pages: 8 });
});

test('a page turn requests an animation while a direct jump does not', () => {
  resetReader();
  useReader.getState().layout(map);
  const start = useReader.getState().turnKey;
  useReader.getState().turnPage(1);
  assert.equal(useReader.getState().paging.page, 2);
  assert.equal(useReader.getState().turnKey, start + 1, 'a tap or swipe animates the turn');
  useReader.getState().goToPage(6, false);
  assert.equal(useReader.getState().turnKey, start + 1, 'a contents jump stays instant');
  useReader.getState().goToPage(7);
  assert.equal(useReader.getState().turnKey, start + 2);
});
