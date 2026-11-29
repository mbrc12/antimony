import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { initialTransactionState, reduceTransaction, type SemanticTarget, type TransactionState } from '../transaction';
import type { LogicalLocation } from '../../library/reading-progress';

const textLocation: LogicalLocation = { kind: 'text', chapterIndex: 1, charOffset: 420 };
const imageLocation: LogicalLocation = {
  kind: 'image', chapterIndex: 1,
  image: { kind: 'id', id: 'figure-7' }, imagePosition: 0.63,
};
const imageTarget: SemanticTarget = { kind: 'location', location: imageLocation };
const textTarget: SemanticTarget = { kind: 'location', location: textLocation };

function document(state: TransactionState, target?: SemanticTarget): TransactionState {
  return reduceTransaction(state, { type: 'document-changed', documentId: 'doc-1', target });
}
function ready(state: TransactionState): TransactionState {
  return reduceTransaction(state, {
    type: 'measurement-ready', documentId: state.documentId,
    layoutId: state.layoutId, navigationId: state.navigationId,
  });
}
function applied(state: TransactionState): TransactionState {
  return reduceTransaction(state, {
    type: 'applied', documentId: state.documentId,
    layoutId: state.layoutId, navigationId: state.navigationId,
  });
}

describe('reader transaction reducer', () => {
  it('replaces an older saved image destination with an explicit text destination', () => {
    let state = document(initialTransactionState, imageTarget);
    state = reduceTransaction(state, { type: 'navigate', target: textTarget });
    assert.deepEqual(state.target, textTarget);
    assert.equal(state.navigationId, 2);
  });

  it('retains actual image identity and fractional image position', () => {
    const state = document(initialTransactionState, imageTarget);
    assert.deepEqual(state.target, {
      kind: 'location', location: {
        kind: 'image', chapterIndex: 1,
        image: { kind: 'id', id: 'figure-7' }, imagePosition: 0.63,
      },
    });
  });

  it('consumes target after startup navigation is applied', () => {
    const state = applied(ready(document(initialTransactionState, textTarget)));
    assert.equal(state.phase, 'following');
    assert.equal(state.target, null);
  });

  it('invalidates overlapping layout generations while retaining explicit intent', () => {
    let state = document(initialTransactionState, textTarget);
    const oldLayout = state.layoutId;
    state = reduceTransaction(state, { type: 'layout-invalidated' });
    state = reduceTransaction(state, { type: 'layout-invalidated' });
    assert.equal(state.phase, 'measuring');
    assert.deepEqual(state.target, textTarget);
    const stale = reduceTransaction(state, {
      type: 'measurement-ready', documentId: state.documentId,
      layoutId: oldLayout, navigationId: state.navigationId,
    });
    assert.equal(stale, state);
    assert.equal(ready(state).phase, 'applying');
  });

  it('rejects stale document, layout, and navigation results and acknowledgements', () => {
    let state = document(initialTransactionState, textTarget);
    const old = { documentId: state.documentId, layoutId: state.layoutId, navigationId: state.navigationId };
    state = reduceTransaction(state, { type: 'navigate', target: { kind: 'page', page: 3 } });
    const staleIdentities = [
      { ...old, documentId: 'old-document' },
      { ...old, layoutId: old.layoutId - 1 },
      old,
    ];
    for (const identity of staleIdentities) {
      assert.equal(reduceTransaction(state, { type: 'measurement-ready', ...identity }), state);
      assert.equal(reduceTransaction(state, { type: 'applied', ...identity }), state);
    }
    const applying = ready(state);
    assert.equal(reduceTransaction(applying, { type: 'applied', ...old }), applying);
    assert.equal(applied(applying).target, null);
  });

  it('captures the actual location after reflow; repeated invalidation accepts only latest capture', () => {
    let state = document(initialTransactionState);
    state = reduceTransaction(state, { type: 'layout-invalidated' });
    assert.equal(state.phase, 'capturing');
    assert.equal(state.target, null);
    assert.equal(state.phase, 'capturing');
    if (state.phase !== 'capturing') throw new Error('Expected capture phase');
    const firstCapture = { documentId: state.documentId, layoutId: state.captureLayoutId, navigationId: state.navigationId };
    state = reduceTransaction(state, { type: 'layout-invalidated' });
    assert.equal(state.phase, 'capturing');
    if (state.phase !== 'capturing') throw new Error('Expected capture phase');
    const latestCapture = { documentId: state.documentId, layoutId: state.captureLayoutId, navigationId: state.navigationId };
    assert.equal(reduceTransaction(state, { type: 'captured', ...firstCapture, location: imageLocation }), state);
    state = reduceTransaction(state, { type: 'captured', ...latestCapture, location: imageLocation });
    assert.equal(state.phase, 'measuring');
    assert.deepEqual(state.target, imageTarget);
  });

  it('new navigation supersedes capture; document change can preserve startup target', () => {
    let state = document(initialTransactionState);
    state = reduceTransaction(state, { type: 'layout-invalidated' });
    if (state.phase !== 'capturing') throw new Error('Expected capture phase');
    const stale = { documentId: state.documentId, layoutId: state.captureLayoutId, navigationId: state.navigationId };
    state = reduceTransaction(state, { type: 'navigate', target: textTarget });
    assert.equal(state.phase, 'measuring');
    assert.deepEqual(state.target, textTarget);
    assert.equal(reduceTransaction(state, { type: 'captured', ...stale, location: imageLocation }), state);
    state = reduceTransaction(state, { type: 'document-changed', documentId: 'doc-2', target: textTarget });
    assert.equal(state.phase, 'measuring');
    assert.deepEqual(state.target, textTarget);
  });
});
