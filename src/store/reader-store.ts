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
import { pageForOffset, pageOffset as offsetForPage } from '@/reader/page-map';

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
  /** Set once the document has its font and can be revealed. */
  fontReady: boolean;
  /** Continuous-scroll command chosen by React Native. */
  scrollCommand?: { top: number; revision: number };
  /** Bumped to re-resolve an offset or anchor after a reflow. */
  resolveRevision: number;
  /** Digest offset of the first text on each page, per layout revision. */
  pageChars: number[];
  chapterLength: number;

  // ── targets ──
  anchor?: string;
  anchorJump: number;
  offsetJump: ChapterOffsetJump | null;
  /** Text offset the reader asked for, resolved to a page from the page map. */
  targetOffset?: number;

  // ── presentation ──
  preferences: ReaderPreferences;
  chromeVisible: boolean;
  progress: ReadingProgress | null;
  aiSelection: AiSelection | null;

  // ── actions ──
  begin: (options: { chapterIndex: number; preferences: ReaderPreferences; saved: ReadingPosition | null }) => void;
  setPreferences: (patch: Partial<ReaderPreferences>) => void;
  pagingAction: (action: PagingAction) => void;
  layout: (map: { pages: number; chars: number[]; length: number }) => void;
  turnPage: (direction: -1 | 1) => void;
  /** Global digest offset at the top of the given page. */
  pageOffset: (page: number) => number;
  fontReadyNow: () => void;
  documentStarted: () => void;
  enterChapter: (chapterIndex: number, target: 'start' | 'end' | 'offset' | 'anchor') => void;
  openStart: (chapterIndex: number) => void;
  gotoOffset: (chapterIndex: number, offset: number) => void;
  gotoAnchor: (anchor: string, newChapter: boolean) => void;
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
  fontReady: false,
  resolveRevision: 0,
  pageChars: [],
  chapterLength: 0,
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
      preferences,
      paginated: preferences.readingMode === 'paginated',
      paging: {
        ...initialPagingState,
        entryTarget: resumes ? 'offset' : 'start',
        targetResolved: !resumes,
      },
      offsetJump: resumes ? { chapterIndex, offset: saved.charOffset, bump: 1 } : null,
      pageRevision: 0,
      turnKey: 0,
      resolveRevision: 0,
      pageChars: [],
      chapterLength: 0,
      fontReady: false,
      scrollCommand: undefined,
      anchor: undefined,
      anchorJump: 0,
      targetOffset: undefined,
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
      set({ anchor: undefined, scrollCommand: undefined, resolveRevision: bump(get().resolveRevision) });
    }
  },

  pagingAction(action) {
    set({ paging: reducePagingState(get().paging, action) });
  },

  layout(map) {
    const before = get().paging;
    if (before.entryTarget === 'offset' && map.chars.length) {
      set({ pageChars: map.chars, chapterLength: map.length });
      get().pagingAction({ type: 'layout', pages: map.pages });
      get().pagingAction({
        type: 'resolvedPage',
        page: pageForOffset(map.chars, get().targetOffset ?? 0),
      });
      set({ pageRevision: bump(get().pageRevision) });
      return;
    }
    // A reflow keeps the reader on the same text unless an entry target wins.
    const anchorOffset = before.entryTarget === 'start' || before.entryTarget === 'end'
      ? 0
      : offsetForPage(get().pageChars, before.page, get().chapterLength);
    get().pagingAction({ type: 'layout', pages: map.pages });
    set({ pageChars: map.chars, chapterLength: map.length });
    const paging = get().paging;
    const keepsText = paging.entryTarget !== 'start' && paging.entryTarget !== 'end'
      && (before.entryTarget === 'offset' || before.entryTarget === 'anchor');
    if (keepsText) {
      get().pagingAction({ type: 'resolvedPage', page: pageForOffset(map.chars, anchorOffset) });
    }
    if (get().paging.page !== before.page) set({ pageRevision: bump(get().pageRevision) });
    if (keepsText) set({ resolveRevision: bump(get().resolveRevision) });
  },

  turnPage(direction) {
    get().pagingAction({ type: 'turnPage', direction });
    set({ turnKey: bump(get().turnKey), offsetJump: null, anchor: undefined });
  },

  pageOffset(page) {
    return offsetForPage(get().pageChars, page, get().chapterLength);
  },

  fontReadyNow() {
    set({ fontReady: true });
  },

  documentStarted() {
    set({ fontReady: false });
  },

  enterChapter(chapterIndex, target) {
    set({
      chapterIndex,
      pageChars: [],
      chapterLength: 0,
      targetOffset: target === 'offset' ? get().offsetJump?.offset : undefined,
      paging: reducePagingState(initialPagingState, { type: 'chapterEntry', target }),
      anchor: undefined,
      anchorJump: 0,
      offsetJump: null,
      progress: null,
      aiSelection: null,
      scrollCommand: undefined,
      resolveRevision: 0,
    });
  },

  openStart(chapterIndex) {
    const same = chapterIndex === get().chapterIndex;
    if (same) {
      get().pagingAction({ type: 'target', target: 'start' });
      get().pagingAction({ type: 'resolvedPage', page: 1 });
      set({
        pageRevision: bump(get().pageRevision),
        scrollCommand: { top: 0, revision: (get().scrollCommand?.revision ?? 0) + 1 },
        anchor: undefined,
        anchorJump: 0,
        offsetJump: null,
      });
      return;
    }
    get().enterChapter(chapterIndex, 'start');
  },

  gotoOffset(chapterIndex, offset) {
    const same = chapterIndex === get().chapterIndex;
    set({ targetOffset: offset });
    if (!same) get().enterChapter(chapterIndex, 'offset');
    else get().pagingAction({ type: 'target', target: 'offset' });
    const current = get().offsetJump;
    set({
      anchor: undefined,
      anchorJump: 0,
      offsetJump: { chapterIndex, offset, bump: (current?.bump ?? 0) + 1 },
    });
  },

  gotoAnchor(anchor, newChapter) {
    get().pagingAction({ type: newChapter ? 'chapterEntry' : 'target', target: 'anchor' });
    set({
      anchor,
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
    set({ offsetJump: null, anchor: undefined });
  },
}));
