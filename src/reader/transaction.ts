import type { LogicalLocation } from '../library/reading-progress';

/** Semantic destination; logical locations preserve digest offsets and image positions. */
export type SemanticTarget =
  | { kind: 'chapter-start'; chapterIndex: number }
  | { kind: 'chapter-boundary-start'; chapterIndex: number }
  | { kind: 'chapter-end'; chapterIndex: number }
  | { kind: 'anchor'; chapterIndex: number; name: string }
  | { kind: 'location'; location: LogicalLocation; alignment?: 'top' | 'center' }
  | { kind: 'page'; page: number };

export type TransactionPhase = 'following' | 'capturing' | 'measuring' | 'applying';

export interface Identity {
  documentId: string;
  layoutId: number;
  navigationId: number;
}

export type TransactionState =
  | (Identity & { phase: 'following'; target: null })
  | (Identity & { phase: 'capturing'; target: null; captureLayoutId: number })
  | (Identity & { phase: 'measuring'; target: SemanticTarget })
  | (Identity & { phase: 'applying'; target: SemanticTarget });

export type NavigationEvent =
  | { type: 'navigate'; target: SemanticTarget; snapshotReady?: boolean }
  | { type: 'document-changed'; documentId: string; target?: SemanticTarget }
  | { type: 'layout-invalidated' }
  | ({ type: 'captured'; location: LogicalLocation; semanticTarget?: SemanticTarget } & Identity)
  | ({ type: 'measurement-ready' } & Identity)
  | ({ type: 'applied' } & Identity)
  | ({ type: 'placement-failed' } & Identity);

export const initialTransactionState: TransactionState = {
  phase: 'following',
  documentId: '',
  layoutId: 0,
  navigationId: 0,
  target: null,
};

/** Reduce navigation and asynchronous measurement/apply lifecycle events. */
export function reduceTransaction(state: TransactionState, event: NavigationEvent): TransactionState {
  switch (event.type) {
    case 'navigate':
      return {
        phase: event.snapshotReady ? 'applying' : 'measuring',
        documentId: state.documentId,
        layoutId: state.layoutId,
        navigationId: state.navigationId + 1,
        target: event.target,
      };
    case 'document-changed':
      return event.target
        ? {
            phase: 'measuring',
            documentId: event.documentId,
            layoutId: state.layoutId + 1,
            navigationId: state.navigationId + 1,
            target: event.target,
          }
        : {
            phase: 'following',
            documentId: event.documentId,
            layoutId: state.layoutId + 1,
            navigationId: state.navigationId + 1,
            target: null,
          };
    case 'layout-invalidated':
      return state.phase === 'following'
        ? {
            ...state,
            layoutId: state.layoutId + 1,
            navigationId: state.navigationId + 1,
            phase: 'capturing',
            target: null,
            captureLayoutId: state.layoutId + 1,
          }
        : state.phase === 'capturing'
          ? { ...state, layoutId: state.layoutId + 1, captureLayoutId: state.layoutId + 1 }
          : { ...state, layoutId: state.layoutId + 1, phase: 'measuring' };
    case 'captured':
      return state.phase === 'capturing' &&
        state.documentId === event.documentId &&
        state.captureLayoutId === event.layoutId &&
        state.navigationId === event.navigationId
        ? {
            phase: 'measuring',
            documentId: state.documentId,
            layoutId: state.layoutId,
            navigationId: state.navigationId,
            target: event.semanticTarget ?? { kind: 'location', location: event.location },
          }
        : state;
    case 'measurement-ready':
      return state.phase === 'measuring' && matches(state, event) ? { ...state, phase: 'applying' } : state;
    case 'applied':
    case 'placement-failed':
      return state.phase === 'applying' && matches(state, event)
        ? { ...state, phase: 'following', target: null }
        : state;
  }
}

function matches(state: TransactionState, identity: Identity): boolean {
  return (
    state.documentId === identity.documentId &&
    state.layoutId === identity.layoutId &&
    state.navigationId === identity.navigationId
  );
}
