/** The entry position requested when the reader enters a chapter. */
export type ChapterEntryTarget = 'start' | 'end' | 'offset' | 'anchor' | null;

/** Pagination state owned by the native reader. Pages are 1-based. */
export interface PagingState {
  page: number;
  pages: number | null;
  entryTarget: ChapterEntryTarget;
  /** Whether the current offset/anchor has been resolved in this layout. */
  targetResolved: boolean;
}

export type PagingAction =
  | { type: 'chapterEntry'; target: Exclude<ChapterEntryTarget, null> }
  | { type: 'target'; target: Exclude<ChapterEntryTarget, null> }
  | { type: 'layout'; pages: number }
  | { type: 'resolvedPage'; page: number }
  | { type: 'resolved' }
  | { type: 'reflow' }
  | { type: 'interaction' }
  | { type: 'turnPage'; direction: -1 | 1 };

export const initialPagingState: PagingState = {
  page: 1,
  pages: null,
  entryTarget: null,
  targetResolved: true,
};

/** Convert a measured page count to a positive whole number of pages. */
export function normalizePageCount(pages: number): number {
  if (!Number.isFinite(pages)) return 1;
  return Math.max(1, Math.ceil(pages));
}

function normalizePage(page: number, pages: number | null): number {
  const wholePage = Number.isFinite(page) ? Math.floor(page) : 1;
  const minimum = Math.max(1, wholePage);
  return pages === null ? minimum : Math.min(minimum, pages);
}

/** Pure pagination reducer; chapter and location navigation remain native-owned. */
export function reducePagingState(state: PagingState, action: PagingAction): PagingState {
  switch (action.type) {
    case 'chapterEntry':
      return { page: 1, pages: null, entryTarget: action.target, targetResolved: action.target === 'start' || action.target === 'end' };

    case 'target':
      return { ...state, entryTarget: action.target, targetResolved: action.target === 'start' || action.target === 'end' };

    case 'layout': {
      const pages = normalizePageCount(action.pages);
      if (state.entryTarget === 'start') return { ...state, page: 1, pages };
      if (state.entryTarget === 'end') return { ...state, page: pages, pages };
      return { ...state, page: normalizePage(state.page, pages), pages,
        targetResolved: state.entryTarget === 'offset' || state.entryTarget === 'anchor' ? false : state.targetResolved };
    }

    case 'resolvedPage':
      return { ...state, page: normalizePage(action.page, state.pages), targetResolved: true };

    case 'resolved':
      return { ...state, targetResolved: true };

    case 'reflow':
      return state.entryTarget === 'offset' || state.entryTarget === 'anchor'
        ? { ...state, targetResolved: false }
        : state;

    case 'interaction':
      return state.entryTarget === null ? state : { ...state, entryTarget: null, targetResolved: true };

    case 'turnPage':
      return {
        ...state,
        page: normalizePage(state.page + action.direction, state.pages),
        entryTarget: null,
        targetResolved: true,
      };
  }
}
