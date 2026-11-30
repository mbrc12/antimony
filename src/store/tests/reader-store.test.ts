import assert from 'node:assert/strict';
// @ts-ignore Bun supplies this test-only module; the app uses Expo's TypeScript types.
import { mock, test } from 'bun:test';
import type { ReaderPreferences } from '@/reader/preferences';
import type { ContinuousLayoutMeasurement, LayoutMeasurement } from '@/reader/page-map';
import { documentRuntime } from '@/reader/tests/document-runtime-fixture';

// The store only needs the reading-mode default from preferences. Mock this
// module before loading the store so tests do not evaluate its Expo/RN font
// imports; this mock exists only in Bun's test runtime.
const testPreferences = { readingMode: 'paginated' } as ReaderPreferences;
const persistedPreferences = new Map<number, string>();
mock.module('@/reader/preferences', () => ({
  defaultReaderPreferences: testPreferences,
  normalizeReaderPreferences: (value: ReaderPreferences) => value,
}));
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
const { useReader, transactionDestination, targetForPage } = await import('../reader-store');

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
    {
      textRanges: [{ chapterIndex: 1, startOffset: 0, endOffset: 800 }],
      imageOccurrences: [
        { chapterIndex: 1, identity: { kind: 'ordinal', ordinal: 2 }, startFraction: 0.5, endFraction: 1 },
      ],
    },
    { textRanges: [{ chapterIndex: 1, startOffset: 800, endOffset: 1700 }] },
    { textRanges: [{ chapterIndex: 1, startOffset: 1700, endOffset: 2500 }] },
    { textRanges: [{ chapterIndex: 2, startOffset: 0, endOffset: 1200 }] },
    { textRanges: [{ chapterIndex: 2, startOffset: 1200, endOffset: 2400 }] },
  ],
};

const text = { kind: 'text' as const, chapterIndex: 1, charOffset: 850 };
const image = {
  kind: 'image' as const,
  chapterIndex: 1,
  image: { kind: 'ordinal' as const, ordinal: 2 },
  imagePosition: 0.75,
};
const continuous: ContinuousLayoutMeasurement = {
  chapterStarts: [0, 1000, 2000],
  chapterLengths: map.chapterLengths,
  anchors: [{ chapterIndex: 2, name: 'target-id', top: 2300 }],
  scrollTop: 0,
  scrollLimit: 3000,
};
const state = () => useReader.getState();
const identity = () => ({
  documentId: state().transaction.documentId,
  layoutId: state().transaction.layoutId,
  navigationId: state().transaction.navigationId,
});
const observation = () => ({
  location: text,
  viewportEnd: { kind: 'text' as const, chapterIndex: 1, charOffset: 910 },
  visibleEndChapter: 1,
  visibleEnd: 950,
  fraction: 0.4,
});
function resetReader(
  mode: ReaderPreferences['readingMode'] = 'paginated',
  saved: Parameters<ReturnType<typeof state>['begin']>[0]['saved'] = null,
) {
  state().begin({
    chapterIndex: saved?.chapterIndex ?? 0,
    preferences: { ...testPreferences, readingMode: mode },
    saved,
  });
  state().browserDocumentReady('test-document');
}
function measure(
  measurement: LayoutMeasurement | ContinuousLayoutMeasurement = state().appliedPreferences.readingMode === 'paginated'
    ? map
    : continuous,
) {
  state().acceptLayoutMeasurement(identity(), measurement);
}
function settle() {
  measure();
  state().acknowledgeApplied(identity(), observation());
}
function destination() {
  const current = state();
  assert.equal(current.transaction.phase, 'applying');
  assert.ok(current.transaction.target && current.layoutSnapshot);
  return transactionDestination(
    current.transaction.target,
    current.layoutSnapshot,
    current.appliedPreferences.readingMode,
  );
}
function capture(location = text as import('@/library/reading-progress').LogicalLocation) {
  const transaction = state().transaction;
  assert.equal(transaction.phase, 'capturing');
  if (transaction.phase !== 'capturing') throw new Error('Expected capture');
  state().capturePosition({ ...identity(), layoutId: transaction.captureLayoutId }, location);
}

test('restores canonical image locations and resolves them to the measured page', () => {
  resetReader('paginated', image);
  measure();
  assert.deepEqual(state().location, image);
  assert.deepEqual(destination(), { kind: 'page', page: 4 });
});

test('restored text offsets carry center alignment while direct digest links use top alignment', () => {
  resetReader('continuous', text);
  measure();
  assert.deepEqual(destination(), { kind: 'offset', chapterIndex: 1, offset: 850, alignment: 'center' });
  state().gotoOffset(1, 850);
  measure();
  assert.deepEqual(destination(), { kind: 'offset', chapterIndex: 1, offset: 850, alignment: 'top' });
});

test('reading-mode changes preserve the exact captured image target and issue a new bridge identity', () => {
  resetReader();
  settle();
  const before = identity();
  state().setPreferences({ readingMode: 'continuous' });
  assert.equal(state().appliedPreferences.readingMode, 'paginated');
  capture(image);
  measure();
  assert.deepEqual(destination(), { kind: 'image', location: image });
  assert.notDeepEqual(identity(), before);
});

test('image restore gets a fresh identity after acknowledgment and continuous reflow', () => {
  resetReader('continuous', image);
  settle();
  const before = identity();
  state().invalidateLayout(identity());
  capture(image);
  measure();
  assert.deepEqual(destination(), { kind: 'image', location: image });
  assert.notDeepEqual(identity(), before);
});

test('startup position readiness resets per session and requires matching application acknowledgment', () => {
  resetReader();
  assert.equal(state().initialPositionApplied, false);
  state().acknowledgeApplied(identity(), observation());
  assert.equal(state().initialPositionApplied, false);
  settle();
  assert.equal(state().initialPositionApplied, true);
  state().documentStarted();
  assert.equal(state().initialPositionApplied, true, 'replacement keeps the reader visible');
  resetReader();
  assert.equal(state().initialPositionApplied, false);
});

test('successive TOC jumps reuse the accepted snapshot without another measurement', () => {
  resetReader();
  settle();
  state().gotoChapter(1);
  const previous = identity();
  assert.equal(state().transaction.phase, 'applying');
  state().gotoChapter(2);
  assert.equal(state().transaction.phase, 'applying');
  assert.deepEqual(destination(), { kind: 'page', page: 7 });
  assert.equal(state().acknowledgeApplied(previous, null), false);
});

test('a direct page jump supersedes an offset and survives page-map measurement', () => {
  resetReader();
  settle();
  state().gotoOffset(1, 850);
  const old = identity();
  state().goToPage(7);
  state().acceptLayoutMeasurement(old, map);
  assert.equal(state().transaction.phase, 'applying');
  assert.equal(state().paging.page, 7);
  assert.deepEqual(state().transaction.target, { kind: 'page', page: 7 });
});

test('remeasurement preserves an exact image occurrence rather than guessing from duplicate text offsets', () => {
  resetReader();
  settle();
  state().invalidateLayout(identity());
  capture(image);
  measure();
  assert.equal(state().paging.page, 4);
});

test('page-window rebase atomically replaces snapshot and page reports without changing location or identity', () => {
  resetReader();
  settle();
  const beforeIdentity = identity();
  const beforeLocation = state().location;
  const window: LayoutMeasurement = {
    ...map, pages: 2, chapters: [2, 2], offsets: [1200, 1800],
    chapterFirstPage: Object.assign([], { 2: 1 }),
    measuredPages: [
      { textRanges: [{ chapterIndex: 2, startOffset: 1200, endOffset: 1800 }] },
      { textRanges: [{ chapterIndex: 2, startOffset: 1800, endOffset: 2400 }] },
    ],
  };
  assert.equal(state().acceptPageWindow(beforeIdentity, window, 2), true);
  assert.deepEqual(identity(), beforeIdentity);
  assert.equal(state().paging.page, 2);
  assert.equal(state().paging.pages, 2);
  assert.equal(state().priorPage, 2);
  assert.deepEqual(state().progress, { mode: 'paginated', page: 2, pages: 2 });
  assert.deepEqual(state().location, beforeLocation);
  assert.equal(state().layoutSnapshot?.pages.length, 2);
});

test('page-window rebase rejects stale identities, pending turns and invalid pages', () => {
  resetReader(); settle();
  const current = identity();
  assert.equal(state().acceptPageWindow({ ...current, layoutId: -1 }, map, 1), false);
  state().acceptPageTurn({ phase: 'start', page: 2, turnId: 5 }, current);
  assert.equal(state().acceptPageWindow(current, map, 1), false);
  state().acceptPageTurn({ phase: 'settled', page: 2, turnId: 5, observation: observation() }, current);
  assert.equal(state().acceptPageWindow(current, map, 0), false);
  assert.equal(state().acceptPageWindow(current, { ...map, pages: Number.NaN }, 1), false);
});

test('paginated semantic targets outside the measured window wait for a target-window measurement', () => {
  const window: LayoutMeasurement = {
    ...map, pages: 3, chapters: [0, 0, 0], offsets: [0, 900, 1800],
    chapterFirstPage: Object.assign([], { 0: 1 }),
    measuredPages: map.measuredPages!.slice(0, 3),
  };
  for (const navigate of [() => state().gotoChapter(2), () => state().gotoAnchor('target-id', 2),
    () => state().gotoOffset(2, 120)]) {
    resetReader(); settle();
    assert.equal(state().acceptPageWindow(identity(), window, 1), true);
    navigate();
    assert.equal(state().transaction.phase, 'measuring');
  }
});

test('chapter entry preserves opening image pages while normal offset jumps prefer text', () => {
  resetReader();
  const imageThenText: LayoutMeasurement = {
    ...map,
    pages: 3,
    chapters: [0, 0, 0],
    offsets: [0, 0, 200],
    chapterFirstPage: [1],
    chapterLengths: [300],
    textPages: [false, true, true],
    measuredPages: [
      {
        textRanges: [],
        imageOccurrences: [
          { chapterIndex: 0, identity: { kind: 'ordinal', ordinal: 0 }, startFraction: 0, endFraction: 1 },
        ],
      },
      { textRanges: [{ chapterIndex: 0, startOffset: 0, endOffset: 200 }] },
      { textRanges: [{ chapterIndex: 0, startOffset: 200, endOffset: 300 }] },
    ],
  };
  measure(imageThenText);
  assert.equal(state().paging.page, 1);
  state().gotoOffset(0, 0);
  measure(imageThenText);
  assert.equal(state().paging.page, 2);
});

test('reflow preserves image identity and fractional position when text offsets move', () => {
  resetReader();
  settle();
  state().invalidateLayout(identity());
  capture(image);
  const moved: LayoutMeasurement = {
    ...map,
    measuredPages: map.measuredPages?.map((page, index) => ({
      ...page,
      imageOccurrences: index === 5 ? map.measuredPages?.[3].imageOccurrences : [],
    })),
  };
  measure(moved);
  assert.equal(state().paging.page, 6);
});

test('chapter-local offset jumps resolve against the whole-book map', () => {
  resetReader();
  state().gotoOffset(1, 850);
  measure();
  assert.equal(state().paging.page, 5);
});

test('chapter start navigation uses the chapter first page, not book page one', () => {
  resetReader();
  state().gotoChapter(2);
  measure();
  assert.equal(state().paging.page, 7);
});

test('paginated cross-chapter anchors resolve from the measured chapter-scoped snapshot', () => {
  resetReader();
  state().gotoAnchor('target-id', 2);
  measure();
  assert.equal(state().paging.page, 8);
  state().gotoAnchor('missing', 1);
  measure();
  assert.equal(state().paging.page, 4);
});

test('layout invalidation reapplies the same native page with a fresh identity', () => {
  resetReader('paginated', text);
  settle();
  const before = identity();
  state().invalidateLayout(before);
  capture(text);
  measure();
  assert.equal(state().paging.page, 5);
  assert.notDeepEqual(identity(), before);
});

test('progress reports are gated by reading mode and transaction identity', () => {
  resetReader();
  settle();
  const previous = state().progress;
  state().acceptProgress({ mode: 'continuous', fraction: 0.5 }, identity());
  assert.equal(state().progress, previous);
  state().acceptProgress({ mode: 'paginated', page: 2, pages: 8 }, { ...identity(), layoutId: -1 });
  assert.equal(state().progress, previous);
});

test('visible logical endpoint is stored independently from midpoint and spoiler text projection', () => {
  resetReader();
  settle();
  const end = { ...text, charOffset: 1100 };
  assert.equal(
    state().reportLocation(image, 0.2, identity(), end, { chapterIndex: 1, charOffset: 1100 }),
    true,
  );
  assert.deepEqual(state().location, image);
  assert.deepEqual(state().visibleEnd, end);
  assert.deepEqual(state().visibleEndText, { chapterIndex: 1, charOffset: 1100 });
});

test('reported location and current chapter follow session entry and active mode', () => {
  resetReader('continuous', text);
  settle();
  state().reportLocation({ ...text, chapterIndex: 2 }, 0.5, identity());
  assert.equal(state().currentChapter(), 2);
  resetReader();
  state().gotoChapter(2);
  measure();
  assert.equal(state().currentChapter(), 2);
});

test('continuous offset targets remain pending until their matching application acknowledgment', () => {
  resetReader('continuous');
  settle();
  state().gotoOffset(2, 400);
  measure();
  assert.equal(state().transaction.phase, 'applying');
  state().acknowledgeApplied({ ...identity(), navigationId: -1 }, observation());
  assert.equal(state().transaction.phase, 'applying');
  state().acknowledgeApplied(identity(), observation());
  assert.equal(state().transaction.phase, 'following');
  assert.equal(state().transaction.target, null);
});

test('chapter-scoped anchors use paginated pages or fresh continuous coordinates', () => {
  resetReader('continuous');
  state().gotoAnchor('target-id', 2);
  measure();
  assert.deepEqual(destination(), { kind: 'scroll', top: 2300, alignment: 'center' });
  state().gotoAnchor('missing', 1);
  measure();
  assert.deepEqual(destination(), { kind: 'scroll', top: 1000, alignment: 'center' });
});

test('reader preferences load once and persist edits in shared storage', () => {
  state().preferencesLoaded = false;
  persistedPreferences.set(1, JSON.stringify({ readingMode: 'continuous' }));
  assert.equal(state().loadPreferences(), null);
  assert.equal(state().preferences.readingMode, 'continuous');
  persistedPreferences.set(1, JSON.stringify({ readingMode: 'paginated' }));
  state().loadPreferences();
  assert.equal(state().preferences.readingMode, 'continuous');
  state().setPreferences({ fontSize: 22 });
  assert.equal(JSON.parse(persistedPreferences.get(1)!).fontSize, 22);
});

test('new native navigation rejects delayed measurement and application results', () => {
  resetReader();
  state().gotoOffset(1, 850);
  const old = identity();
  state().gotoAnchor('new', 2);
  state().acceptLayoutMeasurement(old, map);
  assert.equal(state().transaction.phase, 'measuring');
  measure();
  state().acknowledgeApplied(old, observation());
  assert.equal(state().transaction.phase, 'applying');
  assert.equal(state().paging.page, 7);
});

test('new continuous offset rejects delayed reports from an earlier target', () => {
  resetReader('continuous');
  state().gotoOffset(1, 850);
  measure();
  const old = identity();
  state().gotoOffset(2, 20);
  state().acknowledgeApplied(old, observation());
  assert.equal(state().transaction.phase, 'applying');
  assert.deepEqual(destination(), { kind: 'offset', chapterIndex: 2, offset: 20, alignment: 'top' });
});

test('continuous targets are consumed, not retained as a second location authority', () => {
  resetReader('continuous', image);
  settle();
  assert.equal(state().transaction.target, null);
  assert.equal('offsetJump' in state(), false);
  assert.equal('imageJump' in state(), false);
  assert.equal('entryTarget' in state().paging, false);
  assert.equal('layoutPending' in state(), false);
});

test('drag interrupted by resize becomes semantic target without moving current or prior page until applied', () => {
  resetReader('paginated', { kind: 'text', chapterIndex: 1, charOffset: 850 });
  settle();
  const before = { ...identity() };
  const currentPage = state().paging.page;
  const priorPage = state().priorPage;
  const dragPage = currentPage - 1;
  const projected = targetForPage(state().layoutSnapshot!, dragPage);
  state().invalidateLayout(before, dragPage);
  assert.deepEqual(state().transaction.target, projected);
  assert.equal(state().transaction.phase, 'measuring');
  assert.equal(state().paging.page, currentPage);
  assert.equal(state().priorPage, priorPage);
  measure();
  assert.equal(state().transaction.phase, 'applying');
  assert.equal(state().paging.page, currentPage, 'remeasurement cannot publish the drag destination early');
  state().acknowledgeApplied(identity(), null);
  assert.equal(state().paging.page, dragPage);
  assert.equal(state().priorPage, dragPage);
});

test('viewport request observations are accepted only for the current following identity', () => {
  resetReader('continuous');
  settle();
  const current = identity();
  const sample = {
    location: image,
    viewportEnd: text,
    visibleEndChapter: 1,
    visibleEnd: 900,
    fraction: 0.72,
  };
  assert.equal(
    state().acceptObservation({ ...current, navigationId: current.navigationId - 1 }, sample),
    false,
  );
  state().gotoOffset(2, 300);
  assert.equal(
    state().acceptObservation(current, sample),
    false,
    'navigation invalidates a pending viewport request',
  );
  assert.equal(state().transaction.phase, 'applying');
});

test('placement acknowledgment atomically commits image midpoint and independent visible endpoint', () => {
  resetReader('paginated', image);
  measure();
  const current = identity();
  const observed = {
    location: image,
    viewportEnd: { kind: 'text' as const, chapterIndex: 2, charOffset: 1800 },
    visibleEndChapter: 2,
    visibleEnd: 1900,
    fraction: 0.67,
  };
  assert.equal(state().transaction.phase, 'applying');
  assert.equal(
    state().acknowledgeApplied({ ...current, navigationId: current.navigationId - 1 }, observed),
    false,
  );
  assert.equal(state().transaction.phase, 'applying');
  assert.equal(state().acknowledgeApplied(current, null), true);
  assert.equal(
    state().transaction.phase,
    'following',
    'matching null observation uses conservative fallback',
  );
  assert.deepEqual(state().visibleEndText, { chapterIndex: 1, charOffset: 0 });
  resetReader('paginated', image);
  measure();
  assert.equal(state().acknowledgeApplied(identity(), observed), true);
  assert.deepEqual(state().location, image);
  assert.equal(state().locationFraction, 0.67);
  assert.deepEqual(state().visibleEnd, observed.viewportEnd);
  assert.deepEqual(state().visibleEndText, { chapterIndex: 2, charOffset: 1900 });
  assert.equal(state().transaction.phase, 'following');
  assert.equal(
    state().reportLocation(image, 0.67, current, observed.viewportEnd, { chapterIndex: 2, charOffset: 1900 }),
    false,
    'delayed duplicate location report is ignored',
  );
});

test('continuous startup publishes post-placement progress without a scroll event', () => {
  resetReader('continuous', text);
  measure();
  const current = identity();
  state().acceptProgress({ mode: 'continuous', fraction: 0 }, current);
  assert.equal(state().progress, null, 'pre-placement progress is ignored');
  const restoredProgress = { mode: 'continuous' as const, fraction: 0.7 };
  assert.equal(state().acknowledgeApplied({ ...current, navigationId: current.navigationId - 1 }, null, restoredProgress), false);
  assert.equal(state().progress, null, 'stale placement cannot update progress');
  assert.equal(state().acknowledgeApplied(current, null, restoredProgress), true);
  assert.deepEqual(state().progress, restoredProgress);
  assert.deepEqual(state().location, text, 'progress does not fabricate a viewport observation');
});

test('continuous placement without a sample retains the last observation until a real report', () => {
  resetReader('continuous', text);
  settle();
  const previous = observation();
  state().gotoOffset(0, 100);
  const limit = state().pendingAiLimit;
  assert.equal(state().acknowledgeApplied(identity(), null), true);
  assert.equal(state().transaction.phase, 'following');
  assert.deepEqual(state().location, previous.location);
  assert.deepEqual(state().visibleEndText, { chapterIndex: 1, charOffset: 950 });
  assert.deepEqual(state().pendingAiLimit, limit);
  assert.equal(
    state().reportLocation(previous.location, previous.fraction, identity(), previous.viewportEnd, {
      chapterIndex: previous.visibleEndChapter,
      charOffset: previous.visibleEnd,
    }),
    true,
  );
  assert.equal(state().pendingAiLimit, null);
});

test('failed continuous target resolution ends the transaction without claiming a new observation', () => {
  resetReader('continuous', text);
  settle();
  state().gotoOffset(0, 100);
  const current = identity();
  assert.equal(state().placementFailed({ ...current, navigationId: current.navigationId - 1 }), false);
  assert.equal(state().transaction.phase, 'applying');
  const limit = state().pendingAiLimit;
  const progress = { mode: 'continuous' as const, fraction: 0.25 };
  assert.equal(state().placementFailed(current, progress), true);
  assert.equal(state().transaction.phase, 'following');
  assert.deepEqual(state().location, text);
  assert.deepEqual(state().pendingAiLimit, limit);
  assert.deepEqual(state().progress, progress);
});

test('a same-chapter backward swipe limits AI to the target page start', () => {
  resetReader('paginated', { kind: 'text', chapterIndex: 1, charOffset: 1600 });
  settle();
  state().acceptPageTurn({ phase: 'start', page: 4, turnId: 1 }, identity());
  assert.deepEqual(state().pendingAiLimit, { chapterIndex: 1, charOffset: 0 });
});

test('explicit navigation immediately installs conservative pending AI cutoff', () => {
  resetReader('paginated', { kind: 'text', chapterIndex: 2, charOffset: 1600 });
  settle();
  state().gotoOffset(0, 700);
  assert.deepEqual(state().pendingAiLimit, { chapterIndex: 0, charOffset: 700 });
  state().setPreferences({ fontSize: 22 });
  assert.deepEqual(state().pendingAiLimit, { chapterIndex: 0, charOffset: 700 });
});

test('null placement observations commit deterministic conservative startup and local-turn fallbacks', () => {
  resetReader('paginated', { kind: 'text', chapterIndex: 1, charOffset: 850 });
  measure();
  assert.equal(state().acknowledgeApplied(identity(), null), true);
  assert.equal(state().transaction.phase, 'following');
  assert.deepEqual(state().location, text);
  assert.deepEqual(state().visibleEndText, { chapterIndex: 1, charOffset: 0 });

  state().acceptPageTurn({ phase: 'start', page: 3, turnId: 1 }, identity());
  assert.equal(state().acceptPageTurn({ phase: 'settled', page: 3, turnId: 1 }, identity()), true);
  assert.equal(state().localTurn?.pending, false);
  assert.deepEqual(state().visibleEndText, { chapterIndex: 0, charOffset: 0 });
});

test('backward swipe start installs a conservative AI limit until settled observation', () => {
  resetReader('paginated', { kind: 'text', chapterIndex: 2, charOffset: 100 });
  settle();
  const priorLocation = state().location;
  state().acceptPageTurn({ phase: 'start', page: 2, turnId: 1 }, identity());
  assert.deepEqual(state().pendingAiLimit, { chapterIndex: 0, charOffset: 0 });
  assert.deepEqual(state().location, priorLocation, 'observed position remains unchanged until placement');
  state().acceptPageTurn(
    {
      phase: 'settled',
      page: 2,
      turnId: 1,
      observation: {
        location: text,
        viewportEnd: text,
        visibleEndChapter: 1,
        visibleEnd: 900,
        fraction: 0.2,
      },
    },
    identity(),
  );
  assert.equal(state().pendingAiLimit, null);
  assert.deepEqual(state().location, text);
});

test('page turns are rejected outside pagination and at book boundaries', () => {
  resetReader();
  settle();
  const before = identity();
  state().turnPage(-1);
  assert.deepEqual(identity(), before);
  state().goToPage(8);
  settle();
  const end = identity();
  state().turnPage(1);
  assert.deepEqual(identity(), end);
  resetReader('continuous');
  settle();
  const flow = identity();
  state().turnPage(1);
  assert.deepEqual(identity(), flow);
});

test('stale locations cannot replace the latest reported position', () => {
  resetReader();
  settle();
  const old = identity();
  state().gotoOffset(1, 850);
  settle();
  assert.equal(state().reportLocation(image, 0.2, old), false);
  assert.equal(state().reportLocation(text, 0.2, identity()), true);
  assert.deepEqual(state().location, text);
});

test('progress from an earlier navigation cannot overwrite the current preview', () => {
  resetReader();
  settle();
  const old = identity();
  state().goToPage(7);
  settle();
  state().acceptProgress({ mode: 'paginated', page: 2, pages: 8 }, old);
  assert.equal(state().paging.page, 7);
  assert.deepEqual(state().progress, { mode: 'paginated', page: 7, pages: 8 });
});

test('mode changes capture the browser midpoint even when its debounced location report is pending', () => {
  resetReader();
  settle();
  state().acceptPageTurn({ phase: 'settled', page: 5, turnId: 1, observation: observation() }, identity());
  state().setPreferences({ readingMode: 'continuous' });
  capture(text);
  measure();
  assert.deepEqual(destination(), { kind: 'offset', chapterIndex: 1, offset: 850, alignment: 'center' });
});

test('continuous typography reflow returns to the captured midpoint, not an old jump or saved report', () => {
  resetReader('continuous');
  state().gotoOffset(0, 1);
  settle();
  state().reportLocation({ ...text, charOffset: 10 }, 0.2, identity());
  state().setPreferences({ fontSize: 25 });
  capture(text);
  measure();
  assert.deepEqual(destination(), { kind: 'offset', chapterIndex: 1, offset: 850, alignment: 'center' });
});

test('chapter selection is resolved in the store for both reading modes', () => {
  for (const mode of ['paginated', 'continuous'] as const) {
    resetReader(mode);
    state().gotoChapter(2);
    measure();
    assert.deepEqual(
      destination(),
      mode === 'paginated' ? { kind: 'page', page: 7 } : { kind: 'scroll', top: 2000, alignment: 'center' },
    );
  }
});

test('continuous chapter and scoped anchor jumps use the accepted layout snapshot', () => {
  resetReader('continuous');
  state().gotoChapter(1);
  measure();
  assert.deepEqual(destination(), { kind: 'scroll', top: 1000, alignment: 'center' });
  state().gotoAnchor('target-id', 2);
  measure();
  assert.deepEqual(destination(), { kind: 'scroll', top: 2300, alignment: 'center' });
});

test('offset navigation publishes one semantic intent without a duplicate legacy target', () => {
  resetReader();
  settle();
  const observed: unknown[] = [];
  const unsubscribe = useReader.subscribe((next) => observed.push(next.transaction));
  state().gotoOffset(2, 200);
  unsubscribe();
  assert.equal(observed.length, 1);
  assert.deepEqual(state().transaction.target, {
    kind: 'location',
    location: { kind: 'text', chapterIndex: 2, charOffset: 200 },
    alignment: 'top',
  });
});

test('mode switch publishes desired settings and capture phase atomically without changing applied flow', () => {
  resetReader();
  settle();
  const seen: unknown[] = [];
  const unsubscribe = useReader.subscribe((next) =>
    seen.push([next.preferences.readingMode, next.appliedPreferences.readingMode, next.transaction.phase]),
  );
  state().setPreferences({ readingMode: 'continuous' });
  unsubscribe();
  assert.deepEqual(seen, [['continuous', 'paginated', 'capturing']]);
});

test('contents chosen before measurement preserves a semantic chapter start including its opening illustration', () => {
  resetReader();
  state().gotoChapter(2);
  assert.deepEqual(state().transaction.target, { kind: 'chapter-start', chapterIndex: 2 });
  measure();
  assert.equal(state().paging.page, 7);
});

test('continuous chapter jumps during typography changes wait for fresh layout metrics', () => {
  resetReader('continuous');
  settle();
  state().setPreferences({ fontSize: 25 });
  state().gotoChapter(2);
  assert.equal(state().transaction.phase, 'measuring');
  measure({ ...continuous, chapterStarts: [0, 1500, 3000], scrollLimit: 4000 });
  assert.deepEqual(destination(), { kind: 'scroll', top: 3000, alignment: 'center' });
});

test('changing reading mode starts a revisioned capture, measure, and apply lifecycle', () => {
  resetReader();
  settle();
  const before = identity();
  state().setPreferences({ readingMode: 'continuous' });
  assert.equal(state().transaction.phase, 'capturing');
  assert.ok(identity().layoutId > before.layoutId);
  capture();
  assert.equal(state().transaction.phase, 'measuring');
  measure();
  assert.equal(state().transaction.phase, 'applying');
  state().acknowledgeApplied(identity(), observation());
  assert.equal(state().transaction.phase, 'following');
});

test('font and geometry changes use the same transaction in both reading modes', () => {
  for (const mode of ['paginated', 'continuous'] as const) {
    resetReader(mode);
    settle();
    state().setPreferences({ fontSize: 26, font: 'serif' as ReaderPreferences['font'] });
    assert.equal(state().transaction.phase, 'capturing');
    capture();
    settle();
    assert.equal(state().transaction.phase, 'following');
  }
});

test('a new chapter target wins over a pending continuous typography capture', () => {
  resetReader('continuous');
  settle();
  state().setPreferences({ fontSize: 27 });
  const old = identity();
  state().gotoChapter(2);
  state().capturePosition(old, image);
  measure();
  assert.deepEqual(destination(), { kind: 'scroll', top: 2000, alignment: 'center' });
});

test('continuous snapshots provide chapter starts, scoped anchors, and lengths from one accepted measurement', () => {
  resetReader('continuous');
  measure();
  const snapshot = state().layoutSnapshot!;
  assert.deepEqual(snapshot.continuousChapterStarts, [0, 1000, 2000]);
  assert.equal(snapshot.continuousAnchorsByChapter.get(2)?.get('target-id'), 2300);
  assert.deepEqual(snapshot.chapterLengths, map.chapterLengths);
});

test('blank continuous placement survives reflow, mode switch, and document replacement until a real sample', () => {
  resetReader('continuous');
  settle();
  state().acceptObservation(identity(), {
    location: { kind: 'text', chapterIndex: 0, charOffset: 18 },
    viewportEnd: { kind: 'text', chapterIndex: 0, charOffset: 34 },
    visibleEndChapter: 0, visibleEnd: 34, fraction: 0.1,
  });
  const observedLocation = state().location;
  assert.equal(state().crossChapterBoundary(1, identity(), [0, 1, 2]), true);
  measure();
  assert.equal(state().acknowledgeApplied(identity(), null), true);
  assert.deepEqual(state().displayedTarget, { kind: 'chapter-boundary-start', chapterIndex: 1 });

  const stale = identity();
  state().setPreferences({ fontSize: state().preferences.fontSize + 1 });
  assert.equal(state().transaction.phase, 'capturing');
  const captureIdentity = identity();
  state().capturePosition({ ...stale, layoutId: captureIdentity.layoutId }, null);
  assert.equal(state().transaction.phase, 'capturing', 'stale capture cannot replace displayed semantic intent');
  state().capturePosition(captureIdentity, null);
  assert.deepEqual(state().transaction.target, { kind: 'chapter-boundary-start', chapterIndex: 1 });
  measure();
  assert.equal(state().acknowledgeApplied(identity(), null), true);
  assert.equal(state().visibleChapter, 1);
  assert.deepEqual(state().location, observedLocation);

  state().setPreferences({ readingMode: 'paginated' });
  const modeCapture = identity();
  assert.equal(state().transaction.phase, 'capturing');
  state().capturePosition(modeCapture, null);
  assert.deepEqual(state().transaction.target, { kind: 'chapter-boundary-start', chapterIndex: 1 });
  measure(map);
  assert.deepEqual(destination(), { kind: 'page', page: 4 });
  state().acknowledgeApplied(identity(), null);

  state().setPreferences({ readingMode: 'continuous' });
  const backCapture = identity();
  state().capturePosition(backCapture, null);
  measure();
  state().acknowledgeApplied(identity(), null);
  state().acceptObservation(identity(), {
    location: { kind: 'text', chapterIndex: 1, charOffset: 12 },
    viewportEnd: { kind: 'text', chapterIndex: 1, charOffset: 28 },
    visibleEndChapter: 1, visibleEnd: 28, fraction: 0.2,
  });
  assert.equal(state().displayedTarget, null, 'a real observation supersedes the unsampled semantic target');
  const validLocation = state().location;

  state().crossChapterBoundary(-1, identity(), [0, 1, 2]);
  measure();
  state().acknowledgeApplied(identity(), null);
  assert.deepEqual(state().displayedTarget, { kind: 'chapter-end', chapterIndex: 0 });
  state().browserDocumentReady('replacement-document');
  assert.deepEqual(state().transaction.target, { kind: 'chapter-end', chapterIndex: 0 });
  assert.deepEqual(state().location, validLocation, 'replacement retains the last real logical location');
});

test('blank-boundary AI cutoff survives reflow and replacement and unsampled paginated apply preserves reports', () => {
  resetReader('continuous', { chapterIndex: 2, charOffset: 700 });
  settle();
  state().acceptObservation(identity(), {
    location: { kind: 'text', chapterIndex: 2, charOffset: 700 },
    viewportEnd: { kind: 'text', chapterIndex: 2, charOffset: 900 },
    visibleEndChapter: 2, visibleEnd: 900, fraction: 0.8,
  });
  const oldLocation = state().location;
  assert.equal(state().crossChapterBoundary(-1, identity(), [1, 2]), true);
  measure();
  state().acknowledgeApplied(identity(), null);
  const safeLimit = state().pendingAiLimit;
  assert.deepEqual(safeLimit, { chapterIndex: 1, charOffset: 0 });
  state().setPreferences({ fontSize: state().preferences.fontSize + 1 });
  assert.deepEqual(state().pendingAiLimit, safeLimit);
  state().capturePosition(identity(), null);
  measure();
  state().acknowledgeApplied(identity(), null);
  assert.deepEqual(state().pendingAiLimit, safeLimit);
  assert.deepEqual(state().location, oldLocation);

  state().setPreferences({ readingMode: 'paginated' });
  state().capturePosition(identity(), null);
  assert.deepEqual(state().transaction.target, { kind: 'chapter-end', chapterIndex: 1 });
  measure(map);
  state().acknowledgeApplied(identity(), null);
  assert.deepEqual(state().location, oldLocation, 'null pageApplied does not fabricate a logical position');
  assert.deepEqual(state().pendingAiLimit, safeLimit);
  assert.deepEqual(state().displayedTarget, { kind: 'chapter-end', chapterIndex: 1 });
  state().browserDocumentReady('replacement-ai-document');
  assert.deepEqual(state().transaction.target, { kind: 'chapter-end', chapterIndex: 1 });
  assert.deepEqual(state().pendingAiLimit, safeLimit);
});

test('valid capture clears displayed target before a failed placement can be retried', () => {
  resetReader('continuous');
  settle();
  state().acceptObservation(identity(), {
    location: { kind: 'text', chapterIndex: 2, charOffset: 400 },
    viewportEnd: { kind: 'text', chapterIndex: 2, charOffset: 600 },
    visibleEndChapter: 2, visibleEnd: 600, fraction: 0.5,
  });
  state().crossChapterBoundary(-1, identity(), [1, 2]);
  measure();
  state().acknowledgeApplied(identity(), null);
  assert.ok(state().displayedTarget);
  state().invalidateLayout(identity());
  const fresh = identity();
  const measuredLocation = { kind: 'text' as const, chapterIndex: 2, charOffset: 450 };
  state().capturePosition(fresh, measuredLocation);
  assert.equal(state().displayedTarget, null);
  assert.deepEqual(state().transaction.target, { kind: 'location', location: measuredLocation });
  measure();
  assert.equal(state().placementFailed(identity()), true);
  state().browserDocumentReady('after-failed-placement');
  assert.deepEqual(state().transaction.target, { kind: 'location', location: { kind: 'text', chapterIndex: 2, charOffset: 400 } });
});

test('continuous null-observation placements advance semantic chapter while preserving logical reports', () => {
  resetReader('continuous');
  settle();
  state().acceptObservation(identity(), {
    location: { kind: 'text', chapterIndex: 0, charOffset: 12 },
    viewportEnd: { kind: 'text', chapterIndex: 0, charOffset: 30 },
    visibleEndChapter: 0, visibleEnd: 30, fraction: 0.1,
  });
  const previousLocation = state().location;
  const previousEnd = state().visibleEnd;
  const previousEndText = state().visibleEndText;

  assert.equal(state().crossChapterBoundary(1, identity(), [0, 1, 2]), true);
  measure();
  assert.equal(state().acknowledgeApplied(identity(), null), true);
  assert.equal(state().visibleChapter, 1);
  assert.deepEqual(state().location, previousLocation);
  assert.deepEqual(state().visibleEnd, previousEnd);
  assert.deepEqual(state().visibleEndText, previousEndText);

  assert.equal(state().crossChapterBoundary(-1, identity(), [0, 1, 2]), true);
  measure();
  assert.equal(state().acknowledgeApplied(identity(), null), true);
  assert.equal(state().visibleChapter, 0);
  assert.deepEqual(state().location, previousLocation);

  for (const target of [
    { kind: 'chapter-start' as const, chapterIndex: 2 },
    { kind: 'anchor' as const, chapterIndex: 1, name: 'unmeasured-fragment' },
    { kind: 'location' as const, location: { kind: 'text' as const, chapterIndex: 2, charOffset: 0 } },
  ]) {
    state().gotoChapter(0);
    measure();
    state().acknowledgeApplied(identity(), null);
    if (target.kind === 'chapter-start') state().gotoChapter(target.chapterIndex);
    else if (target.kind === 'anchor') state().gotoAnchor(target.name, target.chapterIndex);
    else state().gotoOffset(target.location.chapterIndex, target.location.charOffset);
    if (state().transaction.phase === 'measuring') measure();
    assert.equal(state().transaction.phase, 'applying');
    assert.equal(state().acknowledgeApplied(identity(), null), true);
    assert.equal(state().visibleChapter, target.kind === 'location' ? target.location.chapterIndex : target.chapterIndex);
    assert.deepEqual(state().location, previousLocation);
  }
});

test('continuous boundary action follows readable-index gaps and enters measured neighbors from the correct edge', () => {
  resetReader('continuous');
  const gapMeasurement = {
    ...continuous,
    chapterStarts: [null, 0, null, 1000, null, null, null, null, 2000],
    scrollLimit: 3000,
  };
  measure(gapMeasurement);
  state().acknowledgeApplied(identity(), null);
  state().acceptObservation(identity(), {
    location: { kind: 'text', chapterIndex: 3, charOffset: 20 }, viewportEnd: text,
    visibleEndChapter: 1, visibleEnd: 40, fraction: 0,
  });
  assert.equal(state().visibleChapter, 3);
  assert.equal(state().crossChapterBoundary(1, identity(), [1, 3, 8]), true);
  assert.deepEqual(state().transaction.target, { kind: 'chapter-boundary-start', chapterIndex: 8 });
  assert.deepEqual(destination(), { kind: 'scroll', top: 2000, alignment: 'top' });
  state().acknowledgeApplied(identity(), observation());
  state().acceptObservation(identity(), {
    location: { kind: 'text', chapterIndex: 8, charOffset: 0 }, viewportEnd: text,
    visibleEndChapter: 8, visibleEnd: 0, fraction: 0,
  });
  assert.equal(state().crossChapterBoundary(-1, identity(), [1, 3, 8]), true);
  assert.deepEqual(state().transaction.target, { kind: 'chapter-end', chapterIndex: 3 });
  assert.deepEqual(destination(), { kind: 'scroll', top: 3000, alignment: 'top' });
});

test('continuous boundary action rejects stale, in-flight, wrong-mode, and missing-neighbor events', () => {
  resetReader('continuous');
  settle();
  const currentIdentity = identity();
  state().acceptObservation(currentIdentity, {
    location: { kind: 'text', chapterIndex: 1, charOffset: 0 }, viewportEnd: text,
    visibleEndChapter: 1, visibleEnd: 0, fraction: 0,
  });
  assert.equal(state().crossChapterBoundary(1, { ...currentIdentity, navigationId: -1 }, [1, 2]), false);
  assert.equal(state().crossChapterBoundary(-1, currentIdentity, [1, 2]), false);
  assert.equal(state().crossChapterBoundary(1, currentIdentity, [1, 2]), true);
  assert.equal(state().crossChapterBoundary(1, identity(), [0, 1]), false);

  resetReader('paginated');
  settle();
  assert.equal(state().crossChapterBoundary(1, identity(), [0, 1]), false);
});

test('continuous boundary targets absent from measured geometry measure first and backward entry uses the true bottom', () => {
  resetReader('continuous');
  const partial = { ...continuous, chapterStarts: [null, 1000, null], scrollLimit: 1700 };
  measure(partial);
  assert.deepEqual(state().layoutSnapshot?.continuousChapterStarts, [null, 1000, null]);
  assert.equal(state().layoutSnapshot?.continuousChapterStarts[0], null);
  state().acknowledgeApplied(identity(), null);
  state().acceptObservation(identity(), {
    location: { kind: 'text', chapterIndex: 1, charOffset: 20 }, viewportEnd: text,
    visibleEndChapter: 1, visibleEnd: 40, fraction: 0,
  });
  assert.equal(state().crossChapterBoundary(1, identity(), [1, 4]), true);
  assert.equal(state().transaction.phase, 'measuring');
  assert.deepEqual(state().transaction.target, { kind: 'chapter-boundary-start', chapterIndex: 4 });
  measure({ ...partial, chapterStarts: [null, null, null, null, 2500], scrollLimit: 4321 });
  assert.deepEqual(destination(), { kind: 'scroll', top: 2500, alignment: 'top' });
  state().acknowledgeApplied(identity(), null);
  state().acceptObservation(identity(), {
    location: { kind: 'text', chapterIndex: 4, charOffset: 0 }, viewportEnd: text,
    visibleEndChapter: 4, visibleEnd: 0, fraction: 0,
  });
  assert.equal(state().crossChapterBoundary(-1, identity(), [1, 4]), true);
  assert.equal(state().transaction.phase, 'measuring');
  measure({ ...partial, chapterStarts: [null, 1000, null, null, null], scrollLimit: 4321 });
  assert.deepEqual(destination(), { kind: 'scroll', top: 4321, alignment: 'top' });
});

test('continuous reflow replaces its snapshot and stays applying until its exact target is acknowledged', () => {
  resetReader('continuous');
  settle();
  const previous = state().layoutSnapshot;
  state().invalidateLayout(identity());
  capture();
  measure({ ...continuous, chapterStarts: [0, 1400, 2500] });
  assert.notEqual(state().layoutSnapshot, previous);
  assert.equal(state().transaction.phase, 'applying');
  state().acknowledgeApplied(identity(), observation());
  assert.equal(state().transaction.phase, 'following');
});

test('paginated layout messages cannot mutate a continuous session', () => {
  resetReader('continuous');
  state().acceptLayoutMeasurement(identity(), map);
  assert.equal(state().layoutSnapshot, null);
  assert.equal(state().transaction.phase, 'measuring');
});

test('a swipe updates current before settling prior without changing the native transaction identity', () => {
  resetReader();
  settle();
  const before = identity();
  state().acceptPageTurn({ phase: 'start', page: 2, turnId: 1 }, before);
  assert.equal(state().paging.page, 2);
  assert.equal(state().priorPage, 1);
  assert.equal(state().reportLocation(text, 0.2, before), false);
  state().acceptPageTurn({ phase: 'settled', page: 2, turnId: 1, observation: observation() }, before);
  assert.equal(state().priorPage, 2);
  assert.deepEqual(identity(), before);
  assert.equal(state().transaction.phase, 'following');
});

test('a release-only flick updates the store without any return command from React Native', () => {
  resetReader();
  settle();
  const transaction = state().transaction;
  state().acceptPageTurn({ phase: 'settled', page: 2, turnId: 1, observation: observation() }, identity());
  assert.equal(state().paging.page, 2);
  assert.equal(state().priorPage, 2);
  assert.equal(state().transaction, transaction);
});

test('rapid swipes promote the last target to prior and ignore stale settlement', () => {
  resetReader();
  settle();
  const current = identity();
  state().acceptPageTurn({ phase: 'start', page: 2, turnId: 1 }, current);
  state().acceptPageTurn({ phase: 'start', page: 3, turnId: 2 }, current);
  state().acceptPageTurn({ phase: 'settled', page: 2, turnId: 1, observation: observation() }, current);
  assert.equal(state().paging.page, 3);
  assert.equal(state().priorPage, 2);
  state().acceptPageTurn({ phase: 'settled', page: 3, turnId: 2, observation: observation() }, current);
  assert.equal(state().priorPage, 3);
});

test('a settled drag updates both pages and late paginated reports cannot affect continuous mode', () => {
  resetReader();
  settle();
  const old = identity();
  state().acceptPageTurn({ phase: 'settled', page: 3, turnId: 1, observation: observation() }, old);
  assert.equal(state().priorPage, 3);
  state().setPreferences({ readingMode: 'continuous' });
  capture();
  settle();
  state().acceptPageTurn({ phase: 'settled', page: 4, turnId: 2, observation: observation() }, old);
  assert.equal(state().paging.page, 3);
});

test('store transaction rejects stale captures and newer navigation replaces an old image target', () => {
  resetReader('continuous', image);
  state().gotoOffset(2, 50);
  state().capturePosition({ ...identity(), documentId: 'obsolete' }, image);
  measure();
  assert.deepEqual(destination(), { kind: 'offset', chapterIndex: 2, offset: 50, alignment: 'top' });
});

test('a page turn requests animation while a direct chapter jump does not', () => {
  resetReader();
  settle();
  state().turnPage(1);
  assert.ok(state().turnKey > 0);
  settle();
  const previousKey = state().turnKey;
  state().gotoChapter(2);
  assert.equal(state().turnKey, previousKey);
  assert.equal(state().transaction.phase, 'applying', 'a valid snapshot does not trigger a new layout');
});

test('latest settings win while one exact pre-layout capture is pending', () => {
  resetReader();
  settle();
  state().setPreferences({ fontSize: 24 });
  const transaction = state().transaction;
  if (transaction.phase !== 'capturing') throw new Error('Expected capture');
  const originalCapture = { ...identity(), layoutId: transaction.captureLayoutId };
  state().setPreferences({ fontSize: 30, readingMode: 'continuous' });
  state().capturePosition(originalCapture, image);
  const latest = state().transaction;
  if (latest.phase !== 'capturing') throw new Error('Expected latest capture');
  state().capturePosition({ ...identity(), layoutId: latest.captureLayoutId }, image);
  assert.equal(state().appliedPreferences.fontSize, 30);
  assert.equal(state().appliedPreferences.readingMode, 'continuous');
  measure();
  assert.deepEqual(destination(), { kind: 'image', location: image });
});

test('missing capture falls back to the current page instead of leaving reflow pending', () => {
  resetReader();
  settle();
  state().invalidateLayout(identity());
  state().capturePosition(identity(), null);
  assert.equal(state().transaction.phase, 'measuring');
  assert.deepEqual(state().transaction.target, {
    kind: 'location',
    location: { kind: 'text', chapterIndex: 0, charOffset: 450 },
  });
});

test('stale document, layout, and navigation identities cannot mutate reports or snapshots', () => {
  resetReader();
  settle();
  const current = identity();
  for (const stale of [
    { ...current, documentId: 'old' },
    { ...current, layoutId: current.layoutId - 1 },
    { ...current, navigationId: current.navigationId - 1 },
  ]) {
    const before = state();
    state().invalidateLayout(stale);
    state().acceptLayoutMeasurement(stale, map);
    state().acceptPageTurn({ phase: 'settled', page: 5, turnId: 1, observation: observation() }, stale);
    assert.equal(state().reportLocation(image, 0.8, stale), false);
    assert.equal(state(), before);
  }
});

test('a replacement document does not bring back the opening overlay', () => {
  resetReader();
  settle();
  assert.equal(state().initialPositionApplied, true);
  state().documentStarted();
  assert.equal(state().initialPositionApplied, true);
});

test('runtime startup, placement and local turns carry the accepted transaction identity', () => {
  resetReader();
  const doc = documentRuntime('paginated', 'slide', 'horizontal', false, undefined, false);
  const start = state().transaction;
  doc.window.__reader.prepareLayout({
    layoutRevision: start.layoutId,
    navigationRevision: start.navigationId,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  const measurement = doc.messages.findLast((message) => message.type === 'pages');
  assert.ok(measurement);
  assert.equal(measurement.documentId, start.documentId);
  assert.equal(measurement.layoutRevision, start.layoutId);
  assert.equal(measurement.navigationRevision, start.navigationId);
  state().acceptLayoutMeasurement(identity(), measurement as unknown as LayoutMeasurement);
  const target = destination();
  assert.equal(target.kind, 'page');
  if (target.kind !== 'page') throw new Error('Expected page');
  doc.window.__reader.showPage(target.page, state().turnKey, state().turnDirection, start.navigationId);
  const applied = doc.messages.findLast((message) => message.type === 'pageApplied');
  assert.ok(applied);
  assert.equal(applied.layoutRevision, start.layoutId);
  state().acknowledgeApplied(identity(), observation());
  assert.equal(state().transaction.phase, 'following');
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(10);
  doc.document.dispatchEvent(
    Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }),
  );
  const turn = doc.messages.findLast((message) => message.type === 'pageTurn');
  assert.ok(turn?.phase && turn.page && turn.turnId && turn.documentId);
  assert.equal(turn.layoutRevision, start.layoutId);
  state().acceptPageTurn(
    {
      phase: turn.phase,
      page: turn.page,
      turnId: turn.turnId,
      ...(turn.phase === 'settled' ? { observation: observation() } : {}),
    },
    {
      documentId: turn.documentId,
      layoutId: turn.layoutRevision!,
      navigationId: turn.navigationRevision!,
    },
  );
  assert.equal(state().paging.page, target.page + 1);
});

test('runtime resolution failure releases the matching continuous transaction without inventing a location', () => {
  resetReader('continuous', image);
  const doc = documentRuntime('continuous');
  const current = identity();
  doc.window.__reader.prepareLayout({
    layoutRevision: current.layoutId,
    navigationRevision: current.navigationId,
    flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'instant' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  measure();
  const previous = state().location;
  assert.equal(
    doc.window.__reader.resolveImage(
      { ...image, image: { kind: 'id', id: 'missing' } },
      current.navigationId,
    ),
    false,
  );
  const failure = doc.messages.findLast((message) => message.type === 'resolutionFailed');
  assert.ok(failure);
  assert.equal(failure.commandRevision, current.navigationId);
  assert.equal(
    state().placementFailed({
      documentId: failure.documentId!,
      layoutId: failure.layoutRevision!,
      navigationId: failure.navigationRevision!,
    }),
    true,
  );
  assert.equal(state().transaction.phase, 'following');
  assert.deepEqual(state().location, previous);
});

test('continuous runtime boundary gesture drives store measurement and chapter placement end to end', () => {
  resetReader('continuous');
  const doc = documentRuntime('continuous', 'instant', 'horizontal', false, undefined, false);
  const initial = state().transaction;
  doc.window.__reader.prepareLayout({
    layoutRevision: initial.layoutId, navigationRevision: initial.navigationId,
    flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'instant' },
    vars: {}, font: { faces: '', stack: 'serif' }, windowChapter: 0,
  });
  const initialLayout = doc.messages.findLast((message) => message.type === 'continuousLayout');
  if (initialLayout?.type !== 'continuousLayout') throw new Error('Expected initial continuous layout');
  const initialMeasurement = initialLayout.measurement as ContinuousLayoutMeasurement;
  state().acceptLayoutMeasurement(identity(), initialMeasurement);
  const scrollLimit = initialMeasurement.scrollLimit;
  doc.window.__reader.showScroll(scrollLimit);
  state().acknowledgeApplied(identity(), null);

  const point = (clientY: number) => ({ identifier: 1, clientX: 100, clientY });
  doc.setTime(0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  for (let step = 1; step <= 29; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(300 - step * 3)] }));
  }
  assert.equal(doc.messages.some((message) => message.type === 'chapterBoundary'), false,
    'the full boundary charge is not posted before release');
  assert.equal(doc.boundaryArc.style.strokeDashoffset, '0', '200ms of outward dragging fills the circle');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(240)] }));
  const boundary = doc.messages.findLast((message) => message.type === 'chapterBoundary');
  assert.ok(boundary?.type === 'chapterBoundary');
  assert.equal(boundary.direction, 1);
  assert.equal(state().crossChapterBoundary(boundary.direction, {
    documentId: boundary.documentId!, layoutId: boundary.layoutRevision!,
    navigationId: boundary.navigationRevision!,
  }, [0, 1, 2]), true);
  assert.equal(state().transaction.phase, 'measuring');
  assert.deepEqual(state().transaction.target, { kind: 'chapter-boundary-start', chapterIndex: 1 });

  const next = state().transaction;
  doc.window.__reader.prepareLayout({
    layoutRevision: next.layoutId, navigationRevision: next.navigationId,
    flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'instant' },
    vars: {}, font: { faces: '', stack: 'serif' }, windowChapter: 1,
  });
  const nextLayout = doc.messages.findLast((message) => message.type === 'continuousLayout');
  if (nextLayout?.type !== 'continuousLayout') throw new Error('Expected target continuous layout');
  const targetMeasurement = nextLayout.measurement as ContinuousLayoutMeasurement;
  state().acceptLayoutMeasurement(identity(), targetMeasurement);
  const target = destination();
  assert.deepEqual(target, { kind: 'scroll', top: targetMeasurement.chapterStarts[1], alignment: 'top' });
  if (target.kind !== 'scroll') throw new Error('Expected continuous scroll destination');
  doc.window.__reader.showScroll(target.top, next.navigationId, next.navigationId);
  const scrollApplied = doc.messages.findLast((message) => message.type === 'scrollApplied');
  assert.ok(scrollApplied?.type === 'scrollApplied');
  const appliedIdentity = identity();
  assert.equal(state().acknowledgeApplied(
    appliedIdentity,
    (scrollApplied.observation ?? null) as import('@/reader/observation').ReaderObservation | null,
    scrollApplied.progress as Extract<import('@/reader/reading-runtime').ReadingProgress, { mode: 'continuous' }> | undefined,
  ), true);
  assert.equal(state().transaction.phase, 'following');
  assert.equal(state().transaction.navigationId, next.navigationId);
  assert.deepEqual(state().location, scrollApplied.observation?.location ?? state().location);
});

test('runtime midpoint capture and atomic preparation feed the native transaction end to end', () => {
  resetReader();
  settle();
  state().setPreferences({ readingMode: 'continuous' });
  const doc = documentRuntime('continuous');
  const current = state().transaction;
  if (current.phase !== 'capturing') throw new Error('Expected capture');
  doc.window.__reader.capturePosition({
    layoutRevision: current.captureLayoutId,
    navigationRevision: current.navigationId,
  });
  const result = doc.messages.find((message) => message.type === 'layoutCapture');
  assert.ok(result);
  assert.equal(result.navigationRevision, current.navigationId);
  assert.equal(result.location, null, 'an unsampleable viewport is not assigned a made-up position');
  state().capturePosition({ ...identity(), layoutId: current.captureLayoutId }, result.location);
  measure();
  assert.deepEqual(destination(), { kind: 'offset', chapterIndex: 1, offset: 850, alignment: 'center' });
});
