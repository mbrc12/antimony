import assert from 'node:assert/strict';
// @ts-ignore Bun supplies this test-only module; the app uses Expo's TypeScript types.
import { mock, test } from 'bun:test';
import type { ReaderPreferences } from '@/reader/preferences';
import type { LayoutMeasurement } from '@/reader/page-map';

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

const map: LayoutMeasurement = {
  pages: 8,
  chapters: [0, 0, 0, 1, 1, 1, 2, 2],
  offsets: [0, 900, 1800, 0, 800, 1700, 0, 1200],
  chapterFirstPage: Object.assign([], { 0: 1, 1: 4, 2: 7 }) as number[],
  chapterLengths: Object.assign([], { 0: 2600, 1: 2500, 2: 2400 }) as number[],
  anchors: [
    { chapterIndex: 1, name: 'old', page: 4 },
    { chapterIndex: 2, name: 'target-id', page: 8 },
    { chapterIndex: 2, name: 'new', page: 7 },
  ],
  measuredPages: [
    { textRanges: [{ chapterIndex: 0, startOffset: 0, endOffset: 900 }] },
    { textRanges: [{ chapterIndex: 0, startOffset: 900, endOffset: 1800 }] },
    { textRanges: [{ chapterIndex: 0, startOffset: 1800, endOffset: 2600 }] },
    { textRanges: [{ chapterIndex: 1, startOffset: 0, endOffset: 800 }], imageOccurrences: [{ chapterIndex: 1, identity: { kind: 'ordinal', ordinal: 2 }, startFraction: 0.5, endFraction: 1 }] },
    { textRanges: [{ chapterIndex: 1, startOffset: 800, endOffset: 1700 }] },
    { textRanges: [{ chapterIndex: 1, startOffset: 1700, endOffset: 2500 }] },
    { textRanges: [{ chapterIndex: 2, startOffset: 0, endOffset: 1200 }] },
    { textRanges: [{ chapterIndex: 2, startOffset: 1200, endOffset: 2400 }] },
  ],
};

test('restores canonical image locations and resolves them to the measured page', () => {
  useReader.getState().begin({ chapterIndex: 1, preferences: testPreferences, saved: {
    kind: 'image', chapterIndex: 1, image: { kind: 'ordinal', ordinal: 2 }, imagePosition: 0.75,
  } });
  assert.deepEqual(useReader.getState().location, { kind: 'image', chapterIndex: 1, image: { kind: 'ordinal', ordinal: 2 }, imagePosition: 0.75 });
  useReader.getState().layout(map, useReader.getState().layoutRevision);
  assert.equal(useReader.getState().layoutSnapshot?.pages.length, map.pages);
  assert.equal(useReader.getState().paging.page, 4, 'the canonical snapshot resolves the saved image identity and fraction');
});

test('restored text offsets carry center alignment while explicit TOC offsets stay top-aligned', () => {
  useReader.getState().begin({ chapterIndex: 1, preferences: testPreferences, saved: { chapterIndex: 1, charOffset: 321 } });
  assert.equal(useReader.getState().offsetJump?.alignment, 'center');
  useReader.getState().gotoOffset(1, 321);
  assert.equal(useReader.getState().offsetJump?.alignment, undefined, 'direct chapter/TOC targets use the runtime top default');
});

function resetReader(): void {
  useReader.getState().begin({ chapterIndex: 0, preferences: testPreferences, saved: null });
}

test('reading-mode changes preserve the canonical image target and issue a new bridge command', () => {
  useReader.getState().begin({ chapterIndex: 1, preferences: testPreferences, saved: {
    kind: 'image', chapterIndex: 1, image: { kind: 'ordinal', ordinal: 2 }, imagePosition: 0.75,
  } });
  useReader.getState().layout(map, useReader.getState().layoutRevision);
  const firstJump = useReader.getState().imageJump?.bump ?? 0;
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  const state = useReader.getState();
  assert.deepEqual(state.location, { kind: 'image', chapterIndex: 1, image: { kind: 'ordinal', ordinal: 2 }, imagePosition: 0.75 });
  assert.deepEqual(state.imageJump?.location, state.location);
  assert.ok((state.imageJump?.bump ?? 0) > firstJump);
});

test('image restore gets a fresh identity after acknowledgment and continuous reflow', () => {
  useReader.getState().begin({ chapterIndex: 1, preferences: testPreferences, saved: {
    kind: 'image', chapterIndex: 1, image: { kind: 'ordinal', ordinal: 2 }, imagePosition: 0.75,
  } });
  const first = useReader.getState().imageJump!.bump;
  useReader.getState().clearTargets(); // WebView acknowledges by clearing the target.
  useReader.getState().reportLocation({ kind: 'image', chapterIndex: 1, image: { kind: 'ordinal', ordinal: 2 }, imagePosition: 0.75 }, 0, useReader.getState().navigationRevision);
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  const second = useReader.getState().imageJump!.bump;
  assert.ok(second > first, 'the reflow request is not suppressed by the WebView last-seen jump identity');
  useReader.getState().clearTargets(); // The second image target has also been applied.
  useReader.getState().fontReadyNow();
  useReader.getState().setPreferences({ fontSize: 20 });
  useReader.getState().reflowTarget(useReader.getState().layoutRevision);
  const third = useReader.getState().imageJump!.bump;
  assert.ok(third > second, 'a later reflow also receives a fresh request identity');
});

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

  const resized: LayoutMeasurement = {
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
  const imageMap: LayoutMeasurement = {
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
  const imageThenText: LayoutMeasurement = {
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
  assert.equal(useReader.getState().layoutSnapshot?.pages.length, map.pages, 'chapter navigation keeps the whole-book layout snapshot');
});

test('chapter start navigation uses the chapter first page, not book page one', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().gotoChapter(2);
  assert.equal(useReader.getState().paging.page, 7);
  assert.equal(useReader.getState().paging.entryTarget, null);
});

test('paginated cross-chapter anchors resolve from the measured chapter-scoped snapshot', () => {
  resetReader();
  useReader.getState().layout(map);

  useReader.getState().gotoAnchor('target-id', 2);
  const pending = useReader.getState();
  assert.equal(pending.anchor, 'target-id');
  assert.equal(pending.anchorChapter, 2);
  assert.equal(pending.paging.entryTarget, 'anchor');
  assert.equal(pending.paging.targetResolved, true);
  assert.equal(pending.paging.page, 8, 'Zustand resolves the exact measured anchor page immediately');
  assert.equal(pending.paging.pages, map.pages, 'chapter entry retains whole-book geometry');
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

test('progress reports are gated by the current reading mode', () => {
  resetReader();
  useReader.getState().layout(map);
  const revision = useReader.getState().navigationRevision;
  useReader.getState().pageGestureStart(375, revision);
  useReader.getState().pageGestureMove({ width: 375, displacement: -220, crossDisplacement: 0, velocity: -0.4 }, revision);
  assert.deepEqual(useReader.getState().progress, { mode: 'paginated', page: 2, pages: 8 });

  useReader.getState().setPreferences({ readingMode: 'continuous' });
  useReader.getState().pageGestureMove({ width: 375, displacement: -300, crossDisplacement: 0, velocity: -1 }, revision);
  useReader.getState().acceptProgress({ mode: 'paginated', page: 4, pages: 9 }, useReader.getState().navigationRevision);
  useReader.getState().acceptProgress({ mode: 'continuous', fraction: 0.5 }, useReader.getState().navigationRevision);
  assert.deepEqual(useReader.getState().progress, { mode: 'continuous', fraction: 0.5 });

  useReader.getState().setPreferences({ readingMode: 'paginated' });
  const progressAfterSwitch = useReader.getState().progress;
  useReader.getState().acceptProgress({ mode: 'continuous', fraction: 0.9 }, useReader.getState().navigationRevision);
  assert.deepEqual(useReader.getState().progress, progressAfterSwitch, 'late progress from the previous mode is ignored');
});

test('visible logical endpoint is stored independently from the midpoint location', () => {
  const state = useReader.getState();
  state.begin({ chapterIndex: 0, preferences: { ...testPreferences, readingMode: 'continuous' } as ReaderPreferences, saved: null });
  const revision = useReader.getState().navigationRevision;
  assert.equal(useReader.getState().reportLocation(
    { kind: 'text', chapterIndex: 0, charOffset: 40 }, 0.2, revision,
    { kind: 'text', chapterIndex: 1, charOffset: 80 },
  ), true);
  assert.deepEqual(useReader.getState().location, { kind: 'text', chapterIndex: 0, charOffset: 40 });
  assert.deepEqual(useReader.getState().visibleEnd, { kind: 'text', chapterIndex: 1, charOffset: 80 });
  const imageEnd = { kind: 'image' as const, chapterIndex: 2, image: { kind: 'ordinal' as const, ordinal: 0 }, imagePosition: 0.75 };
  assert.equal(useReader.getState().reportLocation(
    { kind: 'text', chapterIndex: 0, charOffset: 42 }, 0.21, revision, imageEnd,
    { chapterIndex: 2, charOffset: 0 },
  ), true);
  assert.deepEqual(useReader.getState().visibleEnd, imageEnd);
  assert.deepEqual(useReader.getState().visibleEndText, { chapterIndex: 2, charOffset: 0 });
  assert.deepEqual(useReader.getState().location, { kind: 'text', chapterIndex: 0, charOffset: 42 });
});

test('reported location and current chapter follow session entry and active mode', () => {
  useReader.getState().begin({
    chapterIndex: 2,
    preferences: testPreferences,
    saved: { chapterIndex: 2, charOffset: 321 },
  });
  assert.deepEqual(useReader.getState().location, { kind: 'text', chapterIndex: 2, charOffset: 321 });
  assert.equal(useReader.getState().locationFraction, 0);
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

test('chapter-scoped anchors use paginated pages or wait for continuous coordinates', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().gotoAnchor('new', 2);
  assert.equal(useReader.getState().paging.page, 7);
  assert.equal(useReader.getState().anchor, 'new');
  assert.equal(useReader.getState().anchorChapter, 2);

  useReader.getState().setPreferences({ readingMode: 'continuous' });
  useReader.getState().gotoAnchor('old', 1);
  assert.equal(useReader.getState().anchor, 'old');
  assert.equal(useReader.getState().anchorChapter, 1);
  assert.equal(useReader.getState().scrollCommand, undefined, 'a paginated snapshot cannot resolve a continuous coordinate');
  assert.equal(useReader.getState().paging.page, 7, 'continuous anchor jumps do not use paginated page selection');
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
  useReader.getState().pageGestureStart(375, oldRevision);
  useReader.getState().goToPage(7, false);
  const pageRevision = useReader.getState().navigationRevision;
  useReader.getState().pageGestureEnd({ width: 375, displacement: -300, crossDisplacement: 0,
    velocity: -1, velocityAgeMs: 0, cancelled: false }, oldRevision);
  assert.equal(useReader.getState().paging.page, 7);
  useReader.getState().goToPage(7, false);
  assert.ok(useReader.getState().navigationRevision > pageRevision, 'same-page jumps issue a new command');

  useReader.getState().gotoAnchor('old', 1);
  const oldAnchorRevision = useReader.getState().navigationRevision;
  useReader.getState().gotoAnchor('new', 2);
  assert.ok(useReader.getState().navigationRevision > oldAnchorRevision);
  assert.equal(useReader.getState().paging.page, 7, 'the latest chapter-scoped anchor wins without a WebView resolver');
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
  useReader.getState().pageGestureStart(375, oldRevision);
  useReader.getState().pageGestureMove({ width: 375, displacement: -220, crossDisplacement: 0, velocity: -0.4 }, oldRevision);
  useReader.getState().goToPage(7, false);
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
  useReader.getState().reflowTarget(useReader.getState().layoutRevision);
  assert.equal(useReader.getState().layoutPending, true, 'measurement alone keeps the overlay active');
  assert.deepEqual(
    { chapter: useReader.getState().offsetJump?.chapterIndex, offset: useReader.getState().offsetJump?.offset },
    { chapter: 2, offset: 1500 },
  );
  revision = useReader.getState().navigationRevision;
  useReader.getState().settleScroll('offset', 900, revision);
  assert.equal(useReader.getState().scrollCommand?.top, 900);
  useReader.getState().scrollApplied(useReader.getState().scrollCommand!.revision, revision, useReader.getState().layoutRevision);
  assert.equal(useReader.getState().layoutPending, false, 'the applied scroll, not the measurement, ends reflow');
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

test('continuous chapter and scoped anchor jumps use the current layout snapshot', () => {
  useReader.getState().begin({ chapterIndex: 0, preferences: { ...testPreferences, readingMode: 'continuous' }, saved: null });
  useReader.getState().continuousLayout({
    chapterStarts: [0, 1200, 2400], chapterLengths: [100, 200, 300], scrollTop: 0, scrollLimit: 4000,
    anchors: [{ chapterIndex: 1, name: 'part', top: 1450 }, { chapterIndex: 2, name: 'part', top: 2750 }],
  }, useReader.getState().layoutRevision);
  useReader.getState().gotoChapter(2);
  assert.equal(useReader.getState().scrollCommand?.top, 2400);
  useReader.getState().gotoChapter(1, 'part');
  assert.equal(useReader.getState().scrollCommand?.top, 1450);
  useReader.getState().gotoChapter(2, 'part');
  assert.equal(useReader.getState().scrollCommand?.top, 2750);
  assert.deepEqual(useReader.getState().layoutSnapshot?.chapterLengths, [100, 200, 300]);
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

test('continuous chapter jumps after a typography change wait for fresh layout metrics', () => {
  resetReader();
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  useReader.getState().fontReadyNow();
  useReader.getState().reportLocation({ chapterIndex: 0, charOffset: 700, fraction: 0.3 }, useReader.getState().navigationRevision);
  useReader.getState().setPreferences({ fontSize: 20 });
  assert.equal(useReader.getState().layoutPending, true);

  useReader.getState().gotoChapter(2);
  assert.equal(useReader.getState().offsetJump?.chapterIndex, 2);
  assert.equal(useReader.getState().layoutPending, true, 'new target does not cancel layout readiness');
  const measurementRevision = useReader.getState().layoutRevision;
  useReader.getState().reflowTarget(measurementRevision - 1);
  assert.equal(useReader.getState().layoutPending, true, 'stale metrics cannot release navigation');
  useReader.getState().reflowTarget(measurementRevision);
  assert.equal(useReader.getState().layoutPending, true, 'measurement prepares navigation but keeps the spinner visible');
  assert.equal(useReader.getState().layoutMeasured, true);
  assert.equal(useReader.getState().offsetJump?.chapterIndex, 2, 'measurement preserves the new chapter target');
  const revision = useReader.getState().navigationRevision;
  useReader.getState().settleScroll('offset', 1200, revision);
  assert.equal(useReader.getState().scrollCommand?.top, 1200, 'measurement allows the necessary resolution command');
  useReader.getState().scrollApplied(useReader.getState().scrollCommand!.revision, revision, measurementRevision);
  assert.equal(useReader.getState().layoutPending, false, 'the completed scroll releases the spinner without deadlock');
});

test('changing reading mode starts a revisioned layout lifecycle', () => {
  resetReader();
  useReader.getState().fontReadyNow();
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  assert.equal(useReader.getState().layoutPending, true);
  assert.equal(useReader.getState().layoutRevision, 1);
  useReader.getState().reflowTarget(0);
  assert.equal(useReader.getState().layoutPending, true, 'old-flow measurements cannot complete the mode switch');
  useReader.getState().reflowTarget(1);
  assert.equal(useReader.getState().layoutPending, true, 'matching metrics wait for position application');
  assert.equal(useReader.getState().layoutMeasured, true);
});

test('font and geometry changes use the same layout gate in both reading modes', () => {
  resetReader();
  useReader.getState().fontReadyNow();
  useReader.getState().setPreferences({ fontSize: 20 });
  assert.equal(useReader.getState().layoutPending, true, 'paginated geometry changes block until page-map measurement');
  const revision = useReader.getState().layoutRevision;
  useReader.getState().layout(map, revision - 1);
  assert.equal(useReader.getState().layoutPending, true, 'an older page map cannot unlock the overlay');
  useReader.getState().layout(map, revision);
  assert.equal(useReader.getState().layoutPending, true, 'page-map arrival is not page application');
  assert.equal(useReader.getState().layoutMeasured, true);
  useReader.getState().layoutApplied(revision);
  assert.equal(useReader.getState().layoutPending, false);

  useReader.getState().setPreferences({ font: 'serif' });
  assert.equal(useReader.getState().layoutPending, true, 'font selection uses the same gate');
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  assert.equal(useReader.getState().layoutPending, true, 'changing mode does not discard an in-flight layout');
  const continuousLayoutRevision = useReader.getState().layoutRevision;
  useReader.getState().reflowTarget(continuousLayoutRevision);
  assert.equal(useReader.getState().layoutPending, true, 'continuous metrics wait for the resolved scroll to apply');
  assert.equal(useReader.getState().layoutMeasured, true);
  const navigationRevision = useReader.getState().navigationRevision;
  useReader.getState().settleScroll('offset', 0, navigationRevision);
  const commandRevision = useReader.getState().scrollCommand!.revision;
  useReader.getState().scrollApplied(commandRevision, navigationRevision, continuousLayoutRevision);
  assert.equal(useReader.getState().layoutPending, false);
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

test('continuous snapshots provide chapter starts, scoped anchors, lengths, and direct TOC commands', () => {
  resetReader();
  const continuousPreferences = { ...testPreferences, readingMode: 'continuous' } as ReaderPreferences;
  useReader.getState().begin({ chapterIndex: 0, preferences: continuousPreferences, saved: null });
  useReader.getState().continuousLayout({
    chapterStarts: [0, 420, 990], chapterLengths: [100, 200, 300], scrollTop: 0, scrollLimit: 1600,
    anchors: [
      { chapterIndex: 1, name: 'same', top: 570 },
      { chapterIndex: 2, name: 'same', top: 1180 },
      { chapterIndex: 2, name: 'named', top: 1200 },
    ],
  });
  const snapshot = useReader.getState().layoutSnapshot!;
  assert.equal(snapshot.pages.length, 0);
  assert.deepEqual(snapshot.chapterLengths, [100, 200, 300]);
  assert.equal(snapshot.continuousChapterStarts[2], 990);

  useReader.getState().gotoChapter(2);
  assert.equal(useReader.getState().scrollCommand?.top, 990);
  assert.equal(useReader.getState().offsetJump?.snapshotTop, true);
  assert.equal(useReader.getState().paging.targetResolved, true);
  const command = useReader.getState().scrollCommand!;
  useReader.getState().scrollApplied(command.revision, useReader.getState().navigationRevision);

  useReader.getState().gotoAnchor('same', 1);
  assert.equal(useReader.getState().scrollCommand?.top, 570);
  useReader.getState().scrollApplied(useReader.getState().scrollCommand!.revision, useReader.getState().navigationRevision);
  useReader.getState().gotoAnchor('same', 2);
  assert.equal(useReader.getState().scrollCommand?.top, 1180, 'same fragment names use chapter-scoped coordinates');
  useReader.getState().scrollApplied(useReader.getState().scrollCommand!.revision, useReader.getState().navigationRevision);
  useReader.getState().gotoAnchor('named', 2);
  assert.equal(useReader.getState().scrollCommand?.top, 1200, 'legacy name anchors are measured too');
});

test('continuous reflow replaces its snapshot and holds the spinner until its snapshot target is applied', () => {
  resetReader();
  const continuousPreferences = { ...testPreferences, readingMode: 'continuous' } as ReaderPreferences;
  useReader.getState().begin({ chapterIndex: 0, preferences: continuousPreferences, saved: null });
  useReader.getState().continuousLayout({
    chapterStarts: [0, 400, 900], chapterLengths: [100, 200, 300], scrollTop: 0, scrollLimit: 1400,
    anchors: [{ chapterIndex: 2, name: 'section', top: 1050 }],
  });
  useReader.getState().fontReadyNow();
  useReader.getState().setPreferences({ fontSize: 20 });
  const revision = useReader.getState().layoutRevision;
  useReader.getState().gotoAnchor('section', 2);
  useReader.getState().continuousLayout({
    chapterStarts: [0, 450, 1000], chapterLengths: [100, 210, 310], scrollTop: 0, scrollLimit: 1700,
    anchors: [{ chapterIndex: 2, name: 'section', top: 1170 }],
  }, revision);
  assert.equal(useReader.getState().layoutPending, true);
  assert.equal(useReader.getState().layoutMeasured, true);
  const acceptedSnapshot = useReader.getState().layoutSnapshot;
  assert.deepEqual(acceptedSnapshot?.chapterLengths, [100, 210, 310]);
  useReader.getState().continuousLayout({
    chapterStarts: [0, 1, 2], chapterLengths: [1, 1, 1], scrollTop: 0, scrollLimit: 10, anchors: [],
  }, revision - 1);
  assert.equal(useReader.getState().layoutSnapshot, acceptedSnapshot, 'stale layout revisions cannot replace the coordinate table');
  useReader.getState().reflowTarget(revision);
  assert.equal(useReader.getState().scrollCommand?.top, 1170);
  useReader.getState().scrollApplied(useReader.getState().scrollCommand!.revision,
    useReader.getState().navigationRevision, revision);
  assert.equal(useReader.getState().layoutPending, false);
});

test('paginated layout messages cannot mutate a continuous session', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().setPreferences({ readingMode: 'continuous' });
  const before = useReader.getState();
  useReader.getState().layout({ ...map, pages: 20 });
  assert.equal(useReader.getState().layoutSnapshot, before.layoutSnapshot);
  assert.equal(useReader.getState().pageRevision, before.pageRevision);
});

test('Zustand computes gesture preview, progress, and committed page', () => {
  resetReader();
  useReader.getState().layout(map);
  useReader.getState().setPreferences({ pageTransition: 'slide' });
  const before = useReader.getState();
  useReader.getState().pageGestureStart(375, before.navigationRevision);
  useReader.getState().pageGestureMove({ width: 375, displacement: -220, crossDisplacement: 0, velocity: -0.4 }, before.navigationRevision);
  const preview = useReader.getState().progress;
  assert.equal(preview?.mode === 'paginated' ? preview.page : undefined, 2, 'React Native can preview the adjacent page from raw displacement');
  assert.equal(useReader.getState().paging.page, 1, 'preview does not alter the committed page');
  assert.equal(useReader.getState().gesturePreviewOffset, 220, 'Slide position is chosen by Zustand and sent as a bridge command');

  useReader.getState().pageGestureEnd({ width: 375, displacement: -220, crossDisplacement: 0,
    velocity: -0.4, velocityAgeMs: 0, cancelled: false }, before.navigationRevision);
  const committed = useReader.getState();
  assert.equal(committed.paging.page, 2);
  assert.deepEqual(committed.progress, { mode: 'paginated', page: 2, pages: 8 });
  assert.equal(committed.pageGesture, null);
  assert.equal(committed.navigationRevision, before.navigationRevision + 1);
  assert.equal(committed.turnKey, before.turnKey + 1);
});

test('the accepted short flick boundary commits a page from its measured velocity', () => {
  resetReader();
  useReader.getState().layout(map);
  const revision = useReader.getState().navigationRevision;
  useReader.getState().pageGestureStart(375, revision);
  useReader.getState().pageGestureEnd({
    width: 375, displacement: -7, crossDisplacement: 0,
    velocity: -0.53846, velocityAgeMs: 0, cancelled: false,
  }, revision);
  assert.equal(useReader.getState().paging.page, 2,
    'the native reducer accepts this flick even though displacement is below the distance threshold');
});

test('a second ordered gesture can start before React renders the prior turn command', () => {
  resetReader();
  useReader.getState().layout(map);
  const webViewRevision = useReader.getState().navigationRevision;
  useReader.getState().pageGestureStart(375, webViewRevision);
  useReader.getState().pageGestureEnd({ width: 375, displacement: -220, crossDisplacement: 0,
    velocity: 0, velocityAgeMs: 0, cancelled: false }, webViewRevision);
  assert.equal(useReader.getState().paging.page, 2);
  assert.equal(useReader.getState().navigationRevision, webViewRevision + 1);

  useReader.getState().pageGestureStart(375, webViewRevision);
  useReader.getState().pageGestureMove({ width: 375, displacement: -220, crossDisplacement: 0, velocity: 0 }, webViewRevision);
  useReader.getState().pageGestureEnd({ width: 375, displacement: -220, crossDisplacement: 0,
    velocity: 0, velocityAgeMs: 0, cancelled: false }, webViewRevision);
  assert.equal(useReader.getState().paging.page, 3, 'serialized WebView gesture input is accepted in order');
  assert.equal(useReader.getState().navigationRevision, webViewRevision + 2);
});

test('cancelled and cross-axis gestures restore progress without committing a page', () => {
  resetReader();
  useReader.getState().layout(map);
  const revision = useReader.getState().navigationRevision;
  useReader.getState().pageGestureStart(375, revision);
  useReader.getState().pageGestureMove({ width: 375, displacement: -150, crossDisplacement: 180, velocity: -0.5 }, revision);
  const crossAxisPreview = useReader.getState().progress;
  assert.equal(crossAxisPreview?.mode === 'paginated' ? crossAxisPreview.page : undefined, 1, 'a dominant cross-axis movement is not previewed as a page turn');
  useReader.getState().pageGestureEnd({ width: 375, displacement: -150, crossDisplacement: 180,
    velocity: -0.5, velocityAgeMs: 0, cancelled: false }, revision);
  assert.equal(useReader.getState().paging.page, 1);
  assert.deepEqual(useReader.getState().progress, { mode: 'paginated', page: 1, pages: 8 });
  assert.equal(useReader.getState().navigationRevision, revision, 'a no-turn gesture does not create a navigation revision');

  useReader.getState().pageGestureStart(375, revision);
  useReader.getState().pageGestureEnd({ width: 375, displacement: -300, crossDisplacement: 0,
    velocity: -1, velocityAgeMs: 0, cancelled: true }, revision);
  assert.equal(useReader.getState().paging.page, 1, 'cancellation overrides distance and velocity');
});

test('stale gestures and continuous mode cannot commit paginated pages', () => {
  resetReader();
  useReader.getState().layout(map);
  const staleRevision = useReader.getState().navigationRevision;
  useReader.getState().pageGestureStart(375, staleRevision);
  useReader.getState().goToPage(4);
  useReader.getState().pageGestureEnd({ width: 375, displacement: -300, crossDisplacement: 0,
    velocity: -1, velocityAgeMs: 0, cancelled: false }, staleRevision);
  assert.equal(useReader.getState().paging.page, 4, 'newer native navigation fences delayed gesture input');

  useReader.getState().setPreferences({ readingMode: 'continuous' });
  const continuousRevision = useReader.getState().navigationRevision;
  useReader.getState().pageGestureStart(375, continuousRevision);
  useReader.getState().pageGestureMove({ width: 375, displacement: -300, crossDisplacement: 0, velocity: -1 }, continuousRevision);
  useReader.getState().pageGestureEnd({ width: 375, displacement: -300, crossDisplacement: 0,
    velocity: -1, velocityAgeMs: 0, cancelled: false }, continuousRevision);
  assert.equal(useReader.getState().paging.page, 4);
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
