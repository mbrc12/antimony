/**
 * Reader session state.
 *
 * React Native owns explicit navigation and records the current and prior
 * pages. The WebView handles touch turns locally and reports their lifecycle.
 *
 * The page/pages/entry transitions stay in `paging-state.ts`, which is pure and
 * unit-tested; this store holds them and the rest of the session around them.
 */
import { create } from 'zustand';
import * as SQLite from 'expo-sqlite';
import type { LogicalLocation, ReadingPosition } from '@/library/reading-progress';
import { createLayoutSnapshot, continuousAnchorTop, continuousChapterStart, pageOfAnchor, pageOfChapterStart, pageOfImageLocation, pageOfTextLocation, pageOfTextOffset, pageTarget, pageTextOccurrence, type LayoutSnapshot } from '@/reader/layout-snapshot';
import type { ReadingProgress } from '@/reader/reading-runtime';
import type { ReaderPreferences } from '@/reader/preferences';
import { defaultReaderPreferences, normalizeReaderPreferences } from '@/reader/preferences';
import { initialPagingState, reducePagingState, type PagingState } from '@/reader/paging-state';
import { chapterNavigationTarget } from '@/reader/chapters';
import type { ContinuousLayoutMeasurement, LayoutMeasurement } from '@/reader/page-map';

interface ChapterOffsetJump {
  chapterIndex: number;
  offset: number;
  alignment?: 'top' | 'center';
  /** Preserve an opening illustration when selecting a chapter before layout. */
  chapterStart?: boolean;
  /** Resolve this chapter start from the continuous layout snapshot, not the DOM. */
  snapshotTop?: boolean;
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
  /** Last settled page, separate from the current target in paging.page. */
  priorPage: number;
  /** Bumped to reapply a page after measurement. */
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
  scrollCommand?: { top: number; alignment?: 'center'; revision: number };
  /** Bumped to re-resolve an offset or anchor after a reflow. */
  resolveRevision: number;
  /** The single authoritative measured layout for all paginated lookups. */
  layoutSnapshot: LayoutSnapshot | null;

  // ── targets ──
  anchor?: string;
  /** Chapter scope passed to the whole-book runtime's anchor resolver. */
  anchorChapter?: number;
  anchorJump: number;
  offsetJump: ChapterOffsetJump | null;
  /** Revisioned navigation command; `location` remains the persisted authority. */
  imageJump: { location: Extract<LogicalLocation, { kind: 'image' }>; bump: number } | null;

  // ── presentation ──
  preferences: ReaderPreferences;
  preferencesLoaded: boolean;
  chromeVisible: boolean;
  progress: ReadingProgress | null;
  /** Latest canonical saved location; initialized to the actual entry position. */
  location: LogicalLocation;
  locationFraction: number;
  /** Logical viewport end, independent of the saved midpoint location. */
  visibleEnd: LogicalLocation | null;
  /** Text digest projection of visibleEnd, used only for spoiler restriction. */
  visibleEndText: ReadingPosition | null;
  /** Page associated with the last paginated location report. */
  locationPage: number | null;
  /** Chapter currently visible in continuous mode. */
  visibleChapter: number;
  /** A geometry preference change awaits the matching layout measurement. */
  layoutPending: boolean;
  layoutMeasured: boolean;
  layoutRevision: number;
  aiSelection: AiSelection | null;
  /** Last turn reported by the current WebView document. */
  localTurn: { id: number; pending: boolean } | null;

  // ── actions ──
  begin: (options: { chapterIndex: number; preferences: ReaderPreferences; saved: ReadingPosition | LogicalLocation | null }) => void;
  loadPreferences: () => unknown | null;
  setPreferences: (patch: Partial<ReaderPreferences>) => unknown | null;
  layout: (measurement: LayoutMeasurement, revision?: number) => void;
  continuousLayout: (measurement: ContinuousLayoutMeasurement, revision?: number) => void;
  acceptPageTurn: (event: { phase: 'start' | 'settled'; page: number; turnId: number }, revision?: number) => void;
  acceptProgress: (progress: ReadingProgress, revision?: number) => void;
  reportLocation: (location: LogicalLocation | (ReadingPosition & { fraction: number }), fractionOrRevision?: number, revision?: number, visibleEnd?: LogicalLocation, visibleEndText?: ReadingPosition) => boolean;
  reflowTarget: (revision?: number) => void;
  layoutApplied: (revision?: number) => void;
  settleScroll: (kind: 'offset' | 'anchor', top: number, revision?: number) => void;
  scrollApplied: (commandRevision: number, revision?: number, layoutRevision?: number) => void;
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
  gotoImage: (location: Extract<LogicalLocation, { kind: 'image' }>) => void;
  toggleChrome: () => void;
  setAiSelection: (selection: AiSelection | null) => void;
  clearTargets: () => void;
}

const bump = (value: number) => value + 1;
let imageJumpIdentity = 0;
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
  const snapshot = state.layoutSnapshot;
  let paging = changingChapter
    ? reducePagingState(initialPagingState, { type: 'chapterEntry', target: 'offset' })
    : reducePagingState(state.paging, { type: 'target', target: 'offset' });
  if (changingChapter && snapshot) paging = reducePagingState(paging, { type: 'layout', pages: snapshot.pages.length });
  const firstPage = snapshot ? pageOfChapterStart(snapshot, chapterIndex) : null;
  if (snapshot && firstPage !== null) {
    paging = reducePagingState(paging, {
      type: 'resolvedPage', page: chapterStart ? firstPage : pageOfTextOffset(snapshot, chapterIndex, offset),
    });
  }
  return {
    ...(changingChapter ? {
      chapterIndex, visibleChapter: chapterIndex, progress: null, aiSelection: null, resolveRevision: 0,
    } : {}),
    paging,
    ...(mode === 'paginated' ? { progress: pageProgress(paging) } : {}),
    navigationRevision: bump(state.navigationRevision),
    localTurn: null,
    imageJump: null,
    anchor: undefined,
    anchorChapter: undefined,
    anchorJump: 0,
    scrollCommand: undefined,
    offsetJump: { chapterIndex, offset, ...(chapterStart ? { chapterStart: true } : {}), ...(chapterStart && mode === 'continuous' ? { snapshotTop: true } : {}), bump: (state.offsetJump?.bump ?? 0) + 1 },
  };
}

export const useReader = create<ReaderState>((set, get) => ({
  chapterIndex: 0,
  paging: initialPagingState,
  priorPage: initialPagingState.page,
  localTurn: null,
  pageRevision: 0,
  navigationRevision: 0,
  turnKey: 0,
  turnDirection: 1,
  fontReady: false,
  initialPositionApplied: false,
  resolveRevision: 0,
  layoutSnapshot: null,
  anchorJump: 0,
  offsetJump: null,
  imageJump: null,
  preferences: defaultReaderPreferences,
  preferencesLoaded: false,
  chromeVisible: true,
  progress: null,
  location: { kind: 'text', chapterIndex: 0, charOffset: 0 },
  locationFraction: 0,
  visibleEnd: null,
  visibleEndText: null,
  locationPage: null,
  visibleChapter: 0,
  layoutPending: false,
  layoutMeasured: false,
  layoutRevision: 0,
  aiSelection: null,

  begin({ chapterIndex, preferences, saved }) {
    const resumes = saved !== null;
    const savedLocation: LogicalLocation | null = saved === null
      ? null
      : 'kind' in saved ? saved : { kind: 'text', ...saved };
    const savedIsImage = savedLocation?.kind === 'image';
    const savedIsText = savedLocation?.kind === 'text';
    set({
      chapterIndex,
      visibleChapter: chapterIndex,
      layoutPending: false,
      layoutMeasured: false,
      layoutRevision: 0,
      location: savedLocation ?? { kind: 'text', chapterIndex, charOffset: 0 },
      locationFraction: 0,
      locationPage: null,
      preferences,
      paging: {
        ...initialPagingState,
        entryTarget: savedIsText || savedIsImage ? 'offset' : 'start',
        targetResolved: !resumes,
      },
      offsetJump: savedLocation?.kind === 'text' ? { chapterIndex: savedLocation.chapterIndex, offset: savedLocation.charOffset, alignment: 'center', bump: 1 } : null,
      imageJump: savedLocation?.kind === 'image' ? { location: savedLocation, bump: ++imageJumpIdentity } : null,
      pageRevision: 0,
      priorPage: initialPagingState.page,
      localTurn: null,
      navigationRevision: bump(get().navigationRevision),
      turnKey: 0,
      turnDirection: 1,
      resolveRevision: 0,
      layoutSnapshot: null,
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
    const pagePosition = previous.readingMode === 'paginated' && state.layoutSnapshot
      && state.locationPage !== state.paging.page ? pageTarget(state.layoutSnapshot, state.paging.page) : null;
    const chapterIndex = pagePosition?.chapter ?? state.location.chapterIndex;
    const charOffset = pagePosition?.offset ?? (state.location.kind === 'text' ? state.location.charOffset : 0);
    const layoutKeys: (keyof ReaderPreferences)[] = [
      'font', 'fontSize', 'lineHeight', 'margin', 'pageVerticalMargin',
      'indentParagraphs', 'justify', 'hyphenate',
    ];
    const needsLayout = state.fontReady && (
      next.readingMode !== previous.readingMode || layoutKeys.some((key) => next[key] !== previous[key])
    );
    set({
      preferences: next,
      ...(next.readingMode !== previous.readingMode ? { progress: null } : {}),
      layoutPending: state.layoutPending || needsLayout,
      layoutMeasured: needsLayout ? false : state.layoutMeasured,
      layoutRevision: needsLayout ? state.layoutRevision + 1 : state.layoutRevision,
      ...(needsLayout && previous.readingMode === 'paginated' ? {
        navigationRevision: bump(state.navigationRevision),
        localTurn: null,
      } : {}),
      // A page turn may precede its debounced location report.
      ...(next.readingMode !== previous.readingMode
        ? state.location.kind === 'image'
          ? { ...offsetNavigation(state, state.location.chapterIndex, 0, false, next.readingMode), offsetJump: null, imageJump: { location: state.location, bump: ++imageJumpIdentity } }
          : {
            ...offsetNavigation(state, chapterIndex, charOffset, false, next.readingMode),
            ...(state.location.kind === 'text' ? { offsetJump: {
              chapterIndex, offset: charOffset,
              alignment: 'center' as const, bump: bump(state.offsetJump?.bump ?? 0),
            } } : {}),
          }
        : {}),
    });
    return null;
  },

  continuousLayout(measurement, revision) {
    const state = get();
    if (state.preferences.readingMode !== 'continuous' || (revision !== undefined && revision !== state.layoutRevision)) return;
    if (!Array.isArray(measurement.chapterStarts) || !Array.isArray(measurement.chapterLengths)
      || !Array.isArray(measurement.anchors) || !Number.isFinite(measurement.scrollLimit) || measurement.scrollLimit < 0
      || measurement.chapterStarts.some((value) => value !== null && (!Number.isFinite(value) || value < 0))
      || measurement.chapterLengths.some((value) => !Number.isFinite(value) || value < 0)
      || measurement.anchors.some((anchor) => !Number.isSafeInteger(anchor.chapterIndex) || anchor.chapterIndex < 0
        || typeof anchor.name !== 'string' || !Number.isFinite(anchor.top) || anchor.top < 0)) return;
    const snapshot = createLayoutSnapshot({ pages: [], chapterStarts: [], chapterLengths: measurement.chapterLengths,
      continuousChapterStarts: measurement.chapterStarts, continuousAnchors: measurement.anchors,
      continuousScrollTop: measurement.scrollTop, continuousScrollLimit: measurement.scrollLimit });
    set({ layoutSnapshot: snapshot, ...(state.layoutPending ? { layoutMeasured: true } : {}) });
  },

  layout(measurement, revision) {
    if (get().preferences.readingMode !== 'paginated') return;
    const state = get();
    if (state.layoutPending && revision !== state.layoutRevision) return;
    const before = get().paging;
    const previous = get().layoutSnapshot;
    const snapshot = createLayoutSnapshot({ pages: measurement.measuredPages ?? measurement.chapters.map((chapter, index) => ({
      owner: { chapterIndex: chapter, offset: measurement.offsets[index] ?? 0 },
      textRanges: measurement.textPages?.[index] === false ? [] : [{ chapterIndex: chapter, startOffset: measurement.offsets[index] ?? 0, endOffset: measurement.chapterLengths[chapter] ?? Number.MAX_SAFE_INTEGER }],
    })), pageChapters: measurement.chapters, pageOffsets: measurement.offsets,
    anchors: measurement.anchors, chapterStarts: measurement.chapterFirstPage, chapterLengths: measurement.chapterLengths });
    // Keep the reader on the same text unless an entry target overrides it.
    const hold = before.entryTarget === 'start' || before.entryTarget === 'end'
      ? null
      : previous ? pageTarget(previous, before.page) : null;
    const holdOccurrence = hold && previous ? pageTextOccurrence(previous, before.page) : 0;
    const location = state.location;
    const canonicalHoldPage = state.locationPage === before.page && location.kind === 'image'
      ? pageOfImageLocation(snapshot, location)
      : state.locationPage === before.page && location.kind === 'text'
        ? pageOfTextLocation(snapshot, location)
        : null;

    let paging = reducePagingState(before, { type: 'layout', pages: snapshot.pages.length });
    if (before.entryTarget === 'start' && snapshot.pages.length > 0) {
      const chapterPage = pageOfChapterStart(snapshot, get().chapterIndex);
      if (chapterPage !== null) paging = reducePagingState(paging, { type: 'resolvedPage', page: chapterPage });
    } else if (before.entryTarget === 'anchor' && snapshot.pages.length > 0) {
      const anchorPage = state.anchor && state.anchorChapter !== undefined
        ? pageOfAnchor(snapshot, state.anchorChapter, state.anchor)
        : null;
      const fallback = pageOfChapterStart(snapshot, state.anchorChapter ?? state.chapterIndex);
      paging = reducePagingState(paging, { type: 'resolvedPage', page: anchorPage ?? fallback ?? 1 });
    } else if (before.entryTarget === 'offset' && snapshot.pages.length > 0) {
      const jump = get().offsetJump;
      const currentLocation = get().location;
      const imageTarget = currentLocation.kind === 'image' ? pageOfImageLocation(snapshot, currentLocation) : null;
      const first = jump?.chapterStart ? pageOfChapterStart(snapshot, jump.chapterIndex) : null;
      const locationOffset = currentLocation.kind === 'text' ? currentLocation.charOffset : 0;
      paging = reducePagingState(paging, {
        type: 'resolvedPage',
        page: first ?? imageTarget ?? (currentLocation.kind === 'image'
          ? pageOfChapterStart(snapshot, currentLocation.chapterIndex) ?? 1
          : pageOfTextOffset(snapshot, jump?.chapterIndex ?? currentLocation.chapterIndex, jump?.offset ?? locationOffset)),
      });
    } else if (before.entryTarget !== 'anchor' && hold && snapshot.pages.length > 0) {
      paging = reducePagingState(paging, { type: 'resolvedPage', page: canonicalHoldPage ?? pageOfTextOffset(snapshot, hold.chapter, hold.offset, holdOccurrence) });
    }

    // Reapply the page even when its number is unchanged: geometry may differ.
    set({
      layoutSnapshot: snapshot,
      ...(state.layoutPending ? { layoutMeasured: true } : {}),
      paging,
      ...(paging.page !== state.paging.page || state.layoutPending ? { priorPage: paging.page, localTurn: null } : {}),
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
      localTurn: null,
      priorPage: animate ? state.paging.page : paging.page,
      turnKey: animate ? bump(get().turnKey) : get().turnKey,
      turnDirection: 1,
      offsetJump: null,
      imageJump: null,
      anchor: undefined,
      anchorChapter: undefined,
    });
  },

  currentChapter() {
    const state = get();
    return state.preferences.readingMode === 'continuous' || !state.layoutSnapshot
      ? state.visibleChapter
      : pageTarget(state.layoutSnapshot, state.paging.page).chapter;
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
      navigationRevision: bump(get().navigationRevision),
      localTurn: null,
      priorPage: animate ? state.paging.page : paging.page,
      turnKey: animate ? bump(get().turnKey) : get().turnKey,
      turnDirection: direction,
      offsetJump: null,
      imageJump: null,
      anchor: undefined,
      anchorChapter: undefined,
    });
  },

  acceptPageTurn({ phase, page, turnId }, revision) {
    const state = get();
    const { paging, localTurn } = state;
    if (revision !== state.navigationRevision || state.preferences.readingMode !== 'paginated'
      || state.layoutPending || paging.pages === null || !paging.targetResolved
      || !Number.isSafeInteger(page) || page < 1 || page > paging.pages
      || !Number.isSafeInteger(turnId) || turnId < 1 || (phase !== 'start' && phase !== 'settled')) return;
    if (localTurn && (turnId < localTurn.id || (turnId === localTurn.id
      && (!localTurn.pending || phase !== 'settled' || page !== paging.page)))) return;
    const next = reducePagingState(reducePagingState(paging, { type: 'interaction' }), { type: 'resolvedPage', page });
    set({
      paging: next,
      priorPage: phase === 'start' ? paging.page : page,
      localTurn: { id: turnId, pending: phase === 'start' },
      progress: pageProgress(next),
      offsetJump: null,
      imageJump: null,
      anchor: undefined,
      anchorChapter: undefined,
    });
  },

  acceptProgress(progress, revision) {
    if (revision !== get().navigationRevision || progress.mode !== get().preferences.readingMode) return;
    set({ progress });
  },

  reportLocation(input, fractionOrRevision, revision, visibleEnd, visibleEndText) {
    const legacy = !('kind' in input);
    const location: LogicalLocation = legacy ? { kind: 'text', chapterIndex: input.chapterIndex, charOffset: input.charOffset } : input;
    const fraction = legacy ? input.fraction : (fractionOrRevision ?? 0);
    const navigationRevision = legacy ? fractionOrRevision : revision;
    if (navigationRevision !== get().navigationRevision) return false;
    const state = get();
    if (state.preferences.readingMode === 'paginated' && state.localTurn?.pending) return false;
    set({
      location,
      locationFraction: fraction,
      ...(visibleEnd ? { visibleEnd } : {}),
      ...(visibleEndText ? { visibleEndText } : {}),
      locationPage: state.preferences.readingMode === 'paginated' ? state.paging.page : null,
      ...(state.preferences.readingMode === 'continuous' ? { visibleChapter: location.chapterIndex } : {}),
    });
    return true;
  },

  reflowTarget(revision?: number) {
    const state = get();
    if (state.preferences.readingMode !== 'continuous') return;
    if (state.layoutPending && revision !== state.layoutRevision) return;
    const paging = state.paging;
    const snapshot = state.layoutSnapshot;
    const targetChapter = paging.entryTarget === 'anchor'
      ? state.anchorChapter ?? state.chapterIndex
      : state.offsetJump?.chapterIndex ?? state.chapterIndex;
    const isChapterJump = paging.entryTarget === 'offset' && state.offsetJump?.snapshotTop;
    const centerTarget = paging.entryTarget === 'anchor' || isChapterJump;
    let snapshotTop: number | null = null;
    if (snapshot && paging.entryTarget === 'start') snapshotTop = continuousChapterStart(snapshot, state.chapterIndex);
    else if (snapshot && paging.entryTarget === 'end') snapshotTop = snapshot.continuousScrollLimit;
    else if (snapshot && paging.entryTarget === 'anchor') {
      snapshotTop = (state.anchor ? continuousAnchorTop(snapshot, targetChapter, state.anchor) : null)
        ?? continuousChapterStart(snapshot, targetChapter);
    } else if (snapshot && isChapterJump) {
      snapshotTop = continuousChapterStart(snapshot, targetChapter);
    }
    if (snapshotTop !== null && snapshotTop !== undefined) {
      const resolved = reducePagingState(paging, { type: 'resolved' });
      set({
        paging: resolved,
        scrollCommand: { top: snapshotTop, ...(centerTarget ? { alignment: 'center' as const } : {}), revision: (state.scrollCommand?.revision ?? 0) + 1 },
        visibleChapter: targetChapter,
        ...(state.layoutPending ? { layoutMeasured: true } : {}),
      });
      return;
    }
    if (state.layoutPending && (paging.entryTarget === 'offset' || paging.entryTarget === 'anchor')) {
      // Explicit navigation wins over the position that was visible before reflow.
      set({ paging: reducePagingState(paging, { type: 'reflow' }), layoutMeasured: true,
        resolveRevision: bump(state.resolveRevision) });
      return;
    }
    if (state.layoutPending && state.location.kind === 'image') {
      set({ ...offsetNavigation(state, state.location.chapterIndex, 0), offsetJump: null,
        imageJump: { location: state.location, bump: ++imageJumpIdentity }, layoutMeasured: true });
      return;
    }
    if (state.layoutPending) {
      set({ ...offsetNavigation(state, state.location.chapterIndex, state.location.kind === 'text' ? state.location.charOffset : 0),
        ...(state.location.kind === 'text' ? { offsetJump: {
          chapterIndex: state.location.chapterIndex, offset: state.location.charOffset,
          alignment: 'center' as const, bump: bump(state.offsetJump?.bump ?? 0),
        } } : {}), layoutMeasured: true });
      return;
    }
  },

  layoutApplied(revision) {
    const state = get();
    if (!state.layoutPending || !state.layoutMeasured || revision !== state.layoutRevision) return;
    set({ layoutPending: false, layoutMeasured: false });
  },

  settleScroll(kind, top, revision) {
    const state = get();
    if (revision !== state.navigationRevision || state.preferences.readingMode !== 'continuous' || state.paging.entryTarget !== kind) return;
    const targetChapter = kind === 'offset'
      ? state.offsetJump?.chapterIndex ?? state.imageJump?.location.chapterIndex ?? (state.location.kind === 'image' ? state.location.chapterIndex : undefined)
      : state.anchorChapter;
    set({
      paging: reducePagingState(state.paging, { type: 'resolved' }),
      scrollCommand: { top, revision: (state.scrollCommand?.revision ?? 0) + 1 },
      ...(targetChapter === undefined ? {} : { visibleChapter: targetChapter }),
    });
  },

  scrollApplied(commandRevision, revision, layoutRevision) {
    const state = get();
    if (state.preferences.readingMode !== 'continuous' || revision !== state.navigationRevision
      || commandRevision !== state.scrollCommand?.revision || !state.paging.targetResolved) return;
    if (state.paging.entryTarget === 'offset' || state.paging.entryTarget === 'anchor') {
      get().clearTargets();
    }
    get().layoutApplied(layoutRevision);
  },

  fontReadyNow() {
    set({ fontReady: true });
  },

  documentStarted() {
    set({ fontReady: false, initialPositionApplied: false, localTurn: null });
  },

  initialPositionAppliedNow() {
    const state = get();
    set({ initialPositionApplied: true, ...(state.preferences.readingMode === 'paginated' && !state.localTurn?.pending ? { priorPage: state.paging.page } : {}) });
  },

  gotoChapter(chapterIndex, fragment) {
    const state = get();
    if (state.preferences.readingMode === 'continuous' && !fragment) {
      get().gotoOffset(chapterIndex, 0, true);
      return;
    }
    const target = chapterNavigationTarget(
      chapterIndex, fragment, state.preferences.readingMode, state.layoutSnapshot ? pageOfChapterStart(state.layoutSnapshot, chapterIndex) : null,
    );
    if (target.type === 'anchor') get().gotoAnchor(target.fragment, target.chapterIndex);
    else if (target.type === 'offset') get().gotoOffset(target.chapterIndex, 0, state.preferences.readingMode === 'paginated');
    else get().goToPage(target.page, false);
  },

  gotoOffset(chapterIndex, offset, chapterStart = false) {
    const state = get();
    set(offsetNavigation(state, chapterIndex, offset, chapterStart));
    if (state.preferences.readingMode === 'continuous' && chapterStart && !state.layoutPending) get().reflowTarget(state.layoutRevision);
  },

  gotoImage(location) {
    const state = get();
    const navigation = offsetNavigation(state, location.chapterIndex, 0);
    const imagePage = state.layoutSnapshot ? pageOfImageLocation(state.layoutSnapshot, location) : null;
    set({
      ...navigation,
      location,
      locationPage: null,
      offsetJump: null,
      imageJump: { location, bump: ++imageJumpIdentity },
      ...(state.preferences.readingMode === 'paginated' && imagePage !== null
        ? { paging: reducePagingState(navigation.paging ?? state.paging, { type: 'resolvedPage', page: imagePage }) }
        : {}),
    });
  },

  gotoAnchor(anchor, chapterIndex) {
    // Paginated anchors resolve only through the accepted LayoutSnapshot.
    const state = get();
    let paging = reducePagingState(state.paging, { type: 'target', target: 'anchor' });
    if (state.preferences.readingMode === 'paginated' && state.layoutSnapshot) {
      const page = pageOfAnchor(state.layoutSnapshot, chapterIndex, anchor)
        ?? pageOfChapterStart(state.layoutSnapshot, chapterIndex) ?? 1;
      paging = reducePagingState(paging, { type: 'resolvedPage', page });
    }
    const continuousTop = state.preferences.readingMode === 'continuous' && !state.layoutPending && state.layoutSnapshot
      ? continuousAnchorTop(state.layoutSnapshot, chapterIndex, anchor)
        ?? continuousChapterStart(state.layoutSnapshot, chapterIndex)
      : null;
    set({
      paging: continuousTop === null ? paging : reducePagingState(paging, { type: 'resolved' }),
      imageJump: null,
      anchor,
      navigationRevision: bump(state.navigationRevision),
      localTurn: null,
      anchorChapter: chapterIndex,
      anchorJump: bump(state.anchorJump),
      scrollCommand: continuousTop === null ? undefined : { top: continuousTop, alignment: 'center', revision: (state.scrollCommand?.revision ?? 0) + 1 },
      offsetJump: null,
      ...(continuousTop === null ? {} : { visibleChapter: chapterIndex }),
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
      offsetJump: null, imageJump: null, anchor: undefined, anchorChapter: undefined,
    });
  },
}));
