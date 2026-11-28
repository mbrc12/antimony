/**
 * Reader session state.
 *
 * React Native owns navigation: the chapter, the page, the entry target and
 * the pending jumps all live here. The WebView only measures and obeys the
 * commands this store emits.
 *
 * The page/pages/entry transitions stay in `paging-state.ts`, which is pure and
 * unit-tested; this store holds them and the rest of the session around them.
 */
import { create } from 'zustand';
import * as SQLite from 'expo-sqlite';
import type { ReadingPosition } from '@/library/reading-progress';
import type { ReadingProgress } from '@/reader/reading-runtime';
import type { ReaderPreferences } from '@/reader/preferences';
import { defaultReaderPreferences, normalizeReaderPreferences } from '@/reader/preferences';
import { initialPagingState, reducePagingState, type PagingState } from '@/reader/paging-state';
import { chapterNavigationTarget } from '@/reader/chapters';
import { pageOfChapter as pageOfChapterAction, pageOfOffset, pageOffsetOccurrence, pageTarget, EMPTY_PAGE_MAP, type PageMap } from '@/reader/page-map';

interface ChapterOffsetJump {
  chapterIndex: number;
  offset: number;
  /** Preserve an opening illustration when selecting a chapter before layout. */
  chapterStart?: boolean;
  bump: number;
}

export interface AiSelection {
  text: string;
  charStart: number;
  charEnd: number;
  rect: { left: number; top: number; width: number; height: number };
}

interface ReaderState {
  // ── position ──
  chapterIndex: number;
  paging: typeof initialPagingState;
  /** Bumped only when a measurement actually moves the page. */
  pageRevision: number;
  /** Identifies the latest native navigation, independent of animation. */
  navigationRevision: number;
  /** Bumped for animated turns; the document animates once per key. */
  turnKey: number;
  /** Direction of the latest turn. */
  turnDirection: 1 | -1;
  /** Set once the document has its font and can be revealed. */
  fontReady: boolean;
  initialPositionApplied: boolean;
  /** Continuous-scroll command chosen by React Native. */
  scrollCommand?: { top: number; revision: number };
  /** Bumped to re-resolve an offset or anchor after a reflow. */
  resolveRevision: number;
  /** Per page: the chapter it shows and its chapter-local digest offset. */
  pageMap: PageMap;

  // ── targets ──
  anchor?: string;
  /** Chapter scope passed to the whole-book runtime's anchor resolver. */
  anchorChapter?: number;
  anchorJump: number;
  offsetJump: ChapterOffsetJump | null;

  // ── presentation ──
  preferences: ReaderPreferences;
  preferencesLoaded: boolean;
  chromeVisible: boolean;
  progress: ReadingProgress | null;
  /** Latest reported text location; initialized to the actual entry position. */
  location: { chapterIndex: number; charOffset: number; fraction: number };
  /** Page associated with the last paginated location report. */
  locationPage: number | null;
  /** Chapter currently visible in continuous mode. */
  visibleChapter: number;
  /** A continuous typography change awaits its layout measurement. */
  pendingContinuousReflow: boolean;
  aiSelection: AiSelection | null;

  // ── actions ──
  begin: (options: { chapterIndex: number; preferences: ReaderPreferences; saved: ReadingPosition | null }) => void;
  loadPreferences: () => unknown | null;
  setPreferences: (patch: Partial<ReaderPreferences>) => unknown | null;
  layout: (map: PageMap) => void;
  previewPage: (page: number, pages: number, revision?: number) => void;
  settlePage: (page: number, revision?: number) => void;
  acceptProgress: (progress: ReadingProgress, revision?: number) => void;
  reportLocation: (location: { chapterIndex: number; charOffset: number; fraction: number }, revision?: number) => boolean;
  resolveAnchorPage: (page: number, revision?: number) => void;
  reflowTarget: () => void;
  settleScroll: (kind: 'offset' | 'anchor', top: number, revision?: number) => void;
  scrollApplied: (commandRevision: number, revision?: number) => void;
  turnPage: (direction: -1 | 1, animate?: boolean) => void;
  /** Jump straight to a page, optionally animating it. */
  goToPage: (page: number, animate?: boolean) => void;
  /** Chapter a page shows, and the chapter's first page. */
  currentChapter: () => number;
  fontReadyNow: () => void;
  documentStarted: () => void;
  initialPositionAppliedNow: () => void;
  gotoChapter: (chapterIndex: number, fragment?: string) => void;
  gotoOffset: (chapterIndex: number, offset: number, chapterStart?: boolean) => void;
  /** Set an anchor target scoped to its owning chapter. */
  gotoAnchor: (anchor: string, chapterIndex: number) => void;
  setScrollCommand: (top: number) => void;
  toggleChrome: () => void;
  setAiSelection: (selection: AiSelection | null) => void;
  clearTargets: () => void;
}

const bump = (value: number) => value + 1;
const pageProgress = (paging: PagingState): ReadingProgress | null => paging.pages === null
  ? null : { mode: 'paginated', page: paging.page, pages: paging.pages };
let preferencesDatabase: SQLite.SQLiteDatabase | undefined;

function preferencesDb() {
  if (!preferencesDatabase) {
    preferencesDatabase = SQLite.openDatabaseSync('antimony-settings.db');
    preferencesDatabase.execSync('CREATE TABLE IF NOT EXISTS reader_preferences (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)');
  }
  return preferencesDatabase;
}

/** Resolve an offset request and its page without publishing intermediate state. */
function offsetNavigation(state: ReaderState, chapterIndex: number, offset: number, chapterStart = false, mode = state.preferences.readingMode): Partial<ReaderState> {
  const changingChapter = chapterIndex !== state.chapterIndex;
  const map = state.pageMap;
  let paging = changingChapter
    ? reducePagingState(initialPagingState, { type: 'chapterEntry', target: 'offset' })
    : reducePagingState(state.paging, { type: 'target', target: 'offset' });
  if (changingChapter && map.pages > 0) paging = reducePagingState(paging, { type: 'layout', pages: map.pages });
  const firstPage = pageOfChapterAction(map, chapterIndex);
  if (map.pages > 0 && firstPage !== null) {
    paging = reducePagingState(paging, {
      type: 'resolvedPage', page: chapterStart ? firstPage : pageOfOffset(map, chapterIndex, offset),
    });
  }
  return {
    ...(changingChapter ? {
      chapterIndex, visibleChapter: chapterIndex, progress: null, aiSelection: null, resolveRevision: 0,
    } : {}),
    paging,
    ...(mode === 'paginated' ? { progress: pageProgress(paging) } : {}),
    navigationRevision: bump(state.navigationRevision),
    anchor: undefined,
    anchorChapter: undefined,
    anchorJump: 0,
    scrollCommand: undefined,
    offsetJump: { chapterIndex, offset, ...(chapterStart ? { chapterStart: true } : {}), bump: (state.offsetJump?.bump ?? 0) + 1 },
  };
}

export const useReader = create<ReaderState>((set, get) => ({
  chapterIndex: 0,
  paging: initialPagingState,
  pageRevision: 0,
  navigationRevision: 0,
  turnKey: 0,
  turnDirection: 1,
  fontReady: false,
  initialPositionApplied: false,
  resolveRevision: 0,
  pageMap: EMPTY_PAGE_MAP,
  anchorJump: 0,
  offsetJump: null,
  preferences: defaultReaderPreferences,
  preferencesLoaded: false,
  chromeVisible: true,
  progress: null,
  location: { chapterIndex: 0, charOffset: 0, fraction: 0 },
  locationPage: null,
  visibleChapter: 0,
  pendingContinuousReflow: false,
  aiSelection: null,

  begin({ chapterIndex, preferences, saved }) {
    const resumes = saved !== null;
    set({
      chapterIndex,
      visibleChapter: chapterIndex,
      pendingContinuousReflow: false,
      location: { chapterIndex, charOffset: resumes ? saved?.charOffset ?? 0 : 0, fraction: 0 },
      locationPage: null,
      preferences,
      paging: {
        ...initialPagingState,
        entryTarget: resumes ? 'offset' : 'start',
        targetResolved: !resumes,
      },
      offsetJump: resumes ? { chapterIndex: saved.chapterIndex, offset: saved.charOffset, bump: 1 } : null,
      pageRevision: 0,
      navigationRevision: bump(get().navigationRevision),
      turnKey: 0,
      turnDirection: 1,
      resolveRevision: 0,
      pageMap: EMPTY_PAGE_MAP,
      fontReady: false,
      initialPositionApplied: false,
      scrollCommand: undefined,
      anchor: undefined,
      anchorChapter: undefined,
      anchorJump: 0,
      progress: null,
      chromeVisible: true,
      aiSelection: null,
    });
  },

  loadPreferences() {
    if (get().preferencesLoaded) return null;
    try {
      const row = preferencesDb().getFirstSync<{ value: string }>('SELECT value FROM reader_preferences WHERE id = 1');
      let preferences = defaultReaderPreferences;
      if (row) {
        try {
          preferences = normalizeReaderPreferences(JSON.parse(row.value));
        } catch {
          // A malformed old value is treated as defaults and replaced on next edit.
        }
      }
      set({ preferences, preferencesLoaded: true });
      return null;
    } catch (error) {
      set({ preferences: defaultReaderPreferences, preferencesLoaded: true });
      return error;
    }
  },

  setPreferences(patch) {
    const previous = get().preferences;
    const next = normalizeReaderPreferences({ ...previous, ...patch });
    try {
      preferencesDb().runSync('INSERT OR REPLACE INTO reader_preferences (id, value) VALUES (1, ?)', JSON.stringify(next));
    } catch (error) {
      console.warn('Could not save reader preferences', error);
      return error;
    }
    const state = get();
    const pagePosition = previous.readingMode === 'paginated' && state.pageMap.pages > 0
      && state.locationPage !== state.paging.page ? pageTarget(state.pageMap, state.paging.page) : null;
    const chapterIndex = pagePosition?.chapter ?? state.location.chapterIndex;
    const charOffset = pagePosition?.offset ?? state.location.charOffset;
    const layoutKeys: (keyof ReaderPreferences)[] = [
      'font', 'fontSize', 'lineHeight', 'margin', 'pageVerticalMargin',
      'indentParagraphs', 'justify', 'hyphenate',
    ];
    const needsContinuousReflow = next.readingMode === 'continuous' && previous.readingMode === 'continuous'
      && state.fontReady && layoutKeys.some((key) => next[key] !== previous[key]);
    set({
      preferences: next,
      ...(next.readingMode !== previous.readingMode ? { progress: null } : {}),
      pendingContinuousReflow: next.readingMode === 'continuous' && (state.pendingContinuousReflow || needsContinuousReflow),
      // A page turn may precede its debounced location report.
      ...(next.readingMode !== previous.readingMode ? offsetNavigation(state, chapterIndex, charOffset, false, next.readingMode) : {}),
    });
    return null;
  },

  layout(map) {
    if (get().preferences.readingMode !== 'paginated') return;
    const before = get().paging;
    const previous = get().pageMap;
    // Keep the reader on the same text unless an entry target overrides it.
    const hold = before.entryTarget === 'start' || before.entryTarget === 'end'
      ? null
      : pageTarget(previous, before.page);
    const holdOccurrence = hold ? pageOffsetOccurrence(previous, before.page) : 0;

    let paging = reducePagingState(before, { type: 'layout', pages: map.pages });
    if (before.entryTarget === 'start' && map.pages > 0) {
      const chapterPage = pageOfChapterAction(map, get().chapterIndex);
      if (chapterPage !== null) paging = reducePagingState(paging, { type: 'resolvedPage', page: chapterPage });
    } else if (before.entryTarget === 'offset' && map.pages > 0) {
      const jump = get().offsetJump;
      const first = jump?.chapterStart ? pageOfChapterAction(map, jump.chapterIndex) : null;
      paging = reducePagingState(paging, {
        type: 'resolvedPage',
        page: first ?? pageOfOffset(map, jump?.chapterIndex ?? 0, jump?.offset ?? 0),
      });
    } else if (before.entryTarget !== 'anchor' && hold && map.pages > 0) {
      paging = reducePagingState(paging, { type: 'resolvedPage', page: pageOfOffset(map, hold.chapter, hold.offset, holdOccurrence) });
    }

    // Reapply the page even when its number is unchanged: geometry may differ.
    set({
      pageMap: map,
      paging,
      progress: pageProgress(paging),
      pageRevision: bump(get().pageRevision),
      resolveRevision: before.entryTarget === 'anchor' ? bump(get().resolveRevision) : get().resolveRevision,
    });
  },

  goToPage(page, animate = true) {
    // A direct page choice supersedes any entry target. Otherwise a later
    // measurement would re-resolve the stale offset/anchor and move the page.
    const state = get();
    const paging = reducePagingState(reducePagingState(state.paging, { type: 'interaction' }), { type: 'resolvedPage', page });
    set({
      paging,
      ...(state.preferences.readingMode === 'paginated' ? { progress: pageProgress(paging) } : {}),
      navigationRevision: bump(get().navigationRevision),
      turnKey: animate ? bump(get().turnKey) : get().turnKey,
      turnDirection: 1,
      offsetJump: null,
      anchor: undefined,
      anchorChapter: undefined,
    });
  },

  currentChapter() {
    const state = get();
    return state.preferences.readingMode === 'continuous' || state.pageMap.pages === 0
      ? state.visibleChapter
      : pageTarget(state.pageMap, state.paging.page).chapter;
  },

  turnPage(direction, animate = true) {
    const state = get();
    const nextPage = state.paging.page + direction;
    if (state.preferences.readingMode !== 'paginated' || state.paging.pages === null
      || nextPage < 1 || nextPage > state.paging.pages) return;
    const paging = reducePagingState(state.paging, { type: 'turnPage', direction });
    set({
      paging,
      progress: pageProgress(paging),
      // A drag already moved the page itself; animating again would blink.
      navigationRevision: bump(get().navigationRevision),
      turnKey: animate ? bump(get().turnKey) : get().turnKey,
      turnDirection: direction,
      offsetJump: null,
      anchor: undefined,
      anchorChapter: undefined,
    });
  },

  previewPage(page, pages, revision) {
    if (get().preferences.readingMode !== 'paginated' || revision !== get().navigationRevision) return;
    set({ progress: { mode: 'paginated', page, pages } });
  },

  settlePage(page, revision) {
    if (get().preferences.readingMode !== 'paginated' || revision !== get().navigationRevision) return;
    const paging = reducePagingState(reducePagingState(get().paging, { type: 'interaction' }), { type: 'resolvedPage', page });
    set({ paging, progress: pageProgress(paging) });
  },

  acceptProgress(progress, revision) {
    if (revision !== get().navigationRevision || progress.mode !== get().preferences.readingMode) return;
    set({ progress });
  },

  reportLocation(location, revision) {
    if (revision !== get().navigationRevision) return false;
    const state = get();
    set({
      location,
      locationPage: state.preferences.readingMode === 'paginated' ? state.paging.page : null,
      ...(state.preferences.readingMode === 'continuous' ? { visibleChapter: location.chapterIndex } : {}),
    });
    return true;
  },

  resolveAnchorPage(page, revision) {
    if (revision === get().navigationRevision && get().preferences.readingMode === 'paginated' && get().paging.entryTarget === 'anchor') {
      const paging = reducePagingState(get().paging, { type: 'resolvedPage', page });
      set({ paging, progress: pageProgress(paging) });
    }
  },

  reflowTarget() {
    const state = get();
    if (state.preferences.readingMode !== 'continuous') return;
    const paging = state.paging;
    if (state.pendingContinuousReflow && paging.entryTarget !== 'offset' && paging.entryTarget !== 'anchor') {
      set({ ...offsetNavigation(state, state.location.chapterIndex, state.location.charOffset), pendingContinuousReflow: false });
      return;
    }
    if (paging.entryTarget !== 'offset' && paging.entryTarget !== 'anchor') return;
    set({
      paging: reducePagingState(paging, { type: 'reflow' }),
      pendingContinuousReflow: false,
      resolveRevision: bump(state.resolveRevision),
    });
  },

  settleScroll(kind, top, revision) {
    const state = get();
    if (revision !== state.navigationRevision || state.preferences.readingMode !== 'continuous' || state.paging.entryTarget !== kind) return;
    const targetChapter = kind === 'offset' ? state.offsetJump?.chapterIndex : state.anchorChapter;
    set({
      paging: reducePagingState(state.paging, { type: 'resolved' }),
      scrollCommand: { top, revision: (state.scrollCommand?.revision ?? 0) + 1 },
      ...(targetChapter === undefined ? {} : { visibleChapter: targetChapter }),
    });
  },

  scrollApplied(commandRevision, revision) {
    const state = get();
    if (state.preferences.readingMode !== 'continuous' || revision !== state.navigationRevision
      || commandRevision !== state.scrollCommand?.revision || !state.paging.targetResolved) return;
    if (state.paging.entryTarget === 'offset' || state.paging.entryTarget === 'anchor') {
      get().clearTargets();
    }
  },

  fontReadyNow() {
    set({ fontReady: true });
  },

  documentStarted() {
    set({ fontReady: false, initialPositionApplied: false });
  },

  initialPositionAppliedNow() {
    set({ initialPositionApplied: true });
  },

  gotoChapter(chapterIndex, fragment) {
    const state = get();
    const target = chapterNavigationTarget(
      chapterIndex, fragment, state.preferences.readingMode, pageOfChapterAction(state.pageMap, chapterIndex),
    );
    if (target.type === 'anchor') get().gotoAnchor(target.fragment, target.chapterIndex);
    else if (target.type === 'offset') get().gotoOffset(target.chapterIndex, 0, state.preferences.readingMode === 'paginated');
    else get().goToPage(target.page, false);
  },

  gotoOffset(chapterIndex, offset, chapterStart = false) {
    set(offsetNavigation(get(), chapterIndex, offset, chapterStart));
  },

  gotoAnchor(anchor, chapterIndex) {
    // The whole-book document remains measured across chapter anchors. Mark an
    // anchor target without resetting the measured page count.
    set({
      paging: reducePagingState(get().paging, { type: 'target', target: 'anchor' }),
      anchor,
      navigationRevision: bump(get().navigationRevision),
      anchorChapter: chapterIndex,
      anchorJump: bump(get().anchorJump),
      scrollCommand: undefined,
      offsetJump: null,
      resolveRevision: bump(get().resolveRevision),
    });
  },

  setScrollCommand(top) {
    set({ scrollCommand: { top, revision: (get().scrollCommand?.revision ?? 0) + 1 } });
  },

  toggleChrome() {
    set({ chromeVisible: !get().chromeVisible });
  },

  setAiSelection(aiSelection) {
    set({ aiSelection });
  },

  clearTargets() {
    set({
      paging: reducePagingState(get().paging, { type: 'interaction' }),
      offsetJump: null, anchor: undefined, anchorChapter: undefined,
    });
  },
}));
