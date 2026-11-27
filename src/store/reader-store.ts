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
import type { ReadingPosition } from '@/library/reading-progress';
import type { ReadingProgress } from '@/reader/reading-runtime';
import type { ReaderPreferences } from '@/reader/preferences';
import { defaultReaderPreferences } from '@/reader/preferences';
import { initialPagingState, reducePagingState, type PagingAction } from '@/reader/paging-state';
import type { ChapterOffsetJump } from '@/reader/chapter-jump';
import { pageOfChapter as pageOfChapterAction, pageOfOffset, pageOffsetOccurrence, pageTarget, EMPTY_PAGE_MAP, type PageMap } from '@/reader/page-map';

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
  paginated: boolean;
  /** Bumped only when a measurement actually moves the page. */
  pageRevision: number;
  /** Bumped for user-initiated turns; the document animates once per key. */
  turnKey: number;
  /** Direction of the latest turn. */
  turnDirection: 1 | -1;
  /** Set once the document has its font and can be revealed. */
  fontReady: boolean;
  /** Continuous-scroll command chosen by React Native. */
  scrollCommand?: { top: number; revision: number };
  /** Bumped to re-resolve an offset or anchor after a reflow. */
  resolveRevision: number;
  /** Per page: the chapter it shows and its chapter-local digest offset. */
  pageMap: PageMap;
  pageChapters: number[];
  pageOffsets: number[];
  /** Per chapter: first page (1-based) and digest length. */
  chapterFirstPage: number[];
  chapterLengths: number[];

  // ── targets ──
  anchor?: string;
  /** Chapter scope passed to the whole-book runtime's anchor resolver. */
  anchorChapter?: number;
  anchorJump: number;
  offsetJump: ChapterOffsetJump | null;
  /** Text offset the reader asked for, resolved to a page from the page map. */
  targetOffset?: number;
  targetChapter?: number;

  // ── presentation ──
  preferences: ReaderPreferences;
  chromeVisible: boolean;
  progress: ReadingProgress | null;
  aiSelection: AiSelection | null;

  // ── actions ──
  begin: (options: { chapterIndex: number; preferences: ReaderPreferences; saved: ReadingPosition | null }) => void;
  setPreferences: (patch: Partial<ReaderPreferences>) => void;
  pagingAction: (action: PagingAction) => void;
  layout: (map: PageMap) => void;
  turnPage: (direction: -1 | 1, animate?: boolean) => void;
  /** Jump straight to a page, optionally animating it. */
  goToPage: (page: number, animate?: boolean) => void;
  /** Chapter a page shows, and the chapter's first page. */
  pageTarget: (page: number) => { chapter: number; offset: number };
  pageOfChapter: (chapter: number) => number | null;
  pageOfOffset: (chapter: number, offset: number) => number;
  fontReadyNow: () => void;
  documentStarted: () => void;
  enterChapter: (chapterIndex: number, target: 'start' | 'end' | 'offset' | 'anchor') => void;
  openStart: (chapterIndex: number) => void;
  gotoOffset: (chapterIndex: number, offset: number) => void;
  /** Set an anchor target scoped to its owning chapter. */
  gotoAnchor: (anchor: string, newChapter: boolean, chapterIndex: number) => void;
  setScrollCommand: (top: number) => void;
  requestResolve: () => void;
  setAnchorJump: (value: number) => void;
  setChromeVisible: (visible: boolean) => void;
  setProgress: (progress: ReadingProgress | null) => void;
  setAiSelection: (selection: AiSelection | null) => void;
  clearTargets: () => void;
}

const bump = (value: number) => value + 1;

export const useReader = create<ReaderState>((set, get) => ({
  chapterIndex: 0,
  paging: initialPagingState,
  paginated: defaultReaderPreferences.readingMode === 'paginated',
  pageRevision: 0,
  turnKey: 0,
  turnDirection: 1,
  fontReady: false,
  resolveRevision: 0,
  pageMap: EMPTY_PAGE_MAP,
  pageChapters: [],
  pageOffsets: [],
  chapterFirstPage: [],
  chapterLengths: [],
  anchorJump: 0,
  offsetJump: null,
  preferences: defaultReaderPreferences,
  chromeVisible: true,
  progress: null,
  aiSelection: null,

  begin({ chapterIndex, preferences, saved }) {
    const resumes = saved !== null;
    set({
      chapterIndex,
      targetOffset: resumes ? saved?.charOffset : undefined,
      targetChapter: resumes ? saved?.chapterIndex : undefined,
      preferences,
      paginated: preferences.readingMode === 'paginated',
      paging: {
        ...initialPagingState,
        entryTarget: resumes ? 'offset' : 'start',
        targetResolved: !resumes,
      },
      offsetJump: resumes ? { chapterIndex: saved.chapterIndex, offset: saved.charOffset, bump: 1 } : null,
      pageRevision: 0,
      turnKey: 0,
      turnDirection: 1,
      resolveRevision: 0,
      pageMap: EMPTY_PAGE_MAP,
      pageChapters: [],
      pageOffsets: [],
      chapterFirstPage: [],
      chapterLengths: [],
      fontReady: false,
      scrollCommand: undefined,
      anchor: undefined,
      anchorChapter: undefined,
      anchorJump: 0,
      progress: null,
      chromeVisible: true,
      aiSelection: null,
    });
  },

  setPreferences(patch) {
    const previous = get().preferences;
    const next = { ...previous, ...patch };
    set({ preferences: next, paginated: next.readingMode === 'paginated' });
    if (patch.readingMode && patch.readingMode !== previous.readingMode) {
      // Keep the reader at the same text across a flow change.
      get().pagingAction({ type: 'target', target: 'offset' });
      set({ anchor: undefined, anchorChapter: undefined, scrollCommand: undefined, resolveRevision: bump(get().resolveRevision) });
    }
  },

  pagingAction(action) {
    set({ paging: reducePagingState(get().paging, action) });
  },

  layout(map) {
    const before = get().paging;
    const previous = get().pageMap;
    // Keep the reader on the same text unless an entry target overrides it.
    const hold = before.entryTarget === 'start' || before.entryTarget === 'end'
      ? null
      : pageTarget(previous, before.page);
    const holdOccurrence = hold ? pageOffsetOccurrence(previous, before.page) : 0;

    set({
      pageMap: map,
      pageChapters: map.chapters,
      pageOffsets: map.offsets,
      chapterFirstPage: map.chapterFirstPage,
      chapterLengths: map.chapterLengths,
    });
    get().pagingAction({ type: 'layout', pages: map.pages });

    if (before.entryTarget === 'start' && map.pages > 0) {
      const chapterPage = pageOfChapterAction(map, get().chapterIndex);
      if (chapterPage !== null) get().pagingAction({ type: 'resolvedPage', page: chapterPage });
    } else if (before.entryTarget === 'offset' && map.pages > 0) {
      get().pagingAction({
        type: 'resolvedPage',
        page: pageOfOffset(map, get().targetChapter ?? 0, get().targetOffset ?? 0),
      });
    } else if (before.entryTarget === 'anchor' && map.pages > 0) {
      // Resolved by the document; the answer arrives as `anchorPage`.
    } else if (hold && map.pages > 0) {
      get().pagingAction({ type: 'resolvedPage', page: pageOfOffset(map, hold.chapter, hold.offset, holdOccurrence) });
    }

    if (get().paging.page !== before.page) set({ pageRevision: bump(get().pageRevision) });
    if (before.entryTarget === 'anchor') set({ resolveRevision: bump(get().resolveRevision) });
  },

  goToPage(page, animate = true) {
    // A direct page choice supersedes any entry target. Otherwise a later
    // measurement would re-resolve the stale offset/anchor and move the page.
    get().pagingAction({ type: 'interaction' });
    get().pagingAction({ type: 'resolvedPage', page });
    set({
      turnKey: animate ? bump(get().turnKey) : get().turnKey,
      turnDirection: 1,
      offsetJump: null,
      anchor: undefined,
      anchorChapter: undefined,
    });
  },

  pageTarget(page: number) {
    return pageTarget(get().pageMap, page);
  },

  pageOfChapter(chapter: number) {
    return pageOfChapterAction(get().pageMap, chapter);
  },

  pageOfOffset(chapter: number, offset: number) {
    return pageOfOffset(get().pageMap, chapter, offset);
  },

  turnPage(direction, animate = true) {
    get().pagingAction({ type: 'turnPage', direction });
    set({
      // A drag already moved the page itself; animating again would blink.
      turnKey: animate ? bump(get().turnKey) : get().turnKey,
      turnDirection: direction,
      offsetJump: null,
      anchor: undefined,
      anchorChapter: undefined,
    });
  },

  fontReadyNow() {
    set({ fontReady: true });
  },

  documentStarted() {
    set({ fontReady: false });
  },

  enterChapter(chapterIndex, target) {
    // The page map describes the whole book, not just the active chapter.
    // Keep it across chapter navigation so known targets need no remeasurement.
    const map = get().pageMap;
    set({
      chapterIndex,
      targetOffset: target === 'offset' ? get().targetOffset : undefined,
      targetChapter: target === 'offset' ? chapterIndex : undefined,
      paging: reducePagingState(initialPagingState, { type: 'chapterEntry', target }),
      anchor: undefined,
      anchorChapter: undefined,
      anchorJump: 0,
      offsetJump: null,
      progress: null,
      aiSelection: null,
      scrollCommand: undefined,
      resolveRevision: 0,
    });
    if (map.pages > 0) get().pagingAction({ type: 'layout', pages: map.pages });
    if (target === 'offset' && map.pages > 0) {
      const page = pageOfOffset(map, chapterIndex, get().targetOffset ?? 0);
      get().pagingAction({ type: 'resolvedPage', page });
    } else if (target === 'start' && map.pages > 0) {
      const page = pageOfChapterAction(map, chapterIndex);
      if (page !== null) get().pagingAction({ type: 'resolvedPage', page });
    }
  },

  openStart(chapterIndex) {
    const page = pageOfChapterAction(get().pageMap, chapterIndex);
    if (page !== null) {
      set({ chapterIndex });
      get().goToPage(page);
      set({
        anchor: undefined,
        anchorChapter: undefined,
        anchorJump: 0,
        offsetJump: null,
      });
      return;
    }
    get().enterChapter(chapterIndex, 'start');
  },

  gotoOffset(chapterIndex, offset) {
    const same = chapterIndex === get().chapterIndex;
    const current = get().offsetJump;
    set({ targetOffset: offset, targetChapter: chapterIndex });
    if (!same) get().enterChapter(chapterIndex, 'offset');
    else get().pagingAction({ type: 'target', target: 'offset' });
    set({
      anchor: undefined,
      anchorChapter: undefined,
      anchorJump: 0,
      offsetJump: { chapterIndex, offset, bump: (current?.bump ?? 0) + 1 },
    });
    // Resolve from the whole-book map immediately when available. The WebView
    // still performs the precise text/scroll jump, but page state need not wait
    // for another layout event.
    const map = get().pageMap;
    if (map.pages > 0 && pageOfChapterAction(map, chapterIndex) !== null) {
      get().pagingAction({ type: 'resolvedPage', page: pageOfOffset(map, chapterIndex, offset) });
    }
  },

  gotoAnchor(anchor, _newChapter, chapterIndex) {
    // The whole-book document remains measured across chapter anchors. Mark an
    // anchor target without resetting the measured page count.
    get().pagingAction({ type: 'target', target: 'anchor' });
    set({
      anchor,
      anchorChapter: chapterIndex,
      anchorJump: bump(get().anchorJump),
      offsetJump: null,
      resolveRevision: bump(get().resolveRevision),
    });
  },

  setScrollCommand(top) {
    set({ scrollCommand: { top, revision: (get().scrollCommand?.revision ?? 0) + 1 } });
  },

  requestResolve() {
    set({ resolveRevision: bump(get().resolveRevision) });
  },

  setAnchorJump(value) {
    set({ anchorJump: value });
  },

  setChromeVisible(chromeVisible) {
    set({ chromeVisible });
  },

  setProgress(progress) {
    set({ progress });
  },

  setAiSelection(aiSelection) {
    set({ aiSelection });
  },

  clearTargets() {
    get().pagingAction({ type: 'interaction' });
    set({ offsetJump: null, anchor: undefined, anchorChapter: undefined });
  },
}));
