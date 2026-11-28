import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialPagingState, normalizePageCount, reducePagingState } from '../paging-state';
import type { PagingAction, PagingState } from '../paging-state';

function apply(state: PagingState, ...actions: PagingAction[]): PagingState {
  return actions.reduce(reducePagingState, state);
}

test('TOC chapter entry starts at page 1; entering the previous chapter at end picks its last page', () => {
  const tocChapter = apply(initialPagingState,
    { type: 'chapterEntry', target: 'start' },
    { type: 'layout', pages: 8 },
  );
  assert.deepEqual(tocChapter, { page: 1, pages: 8, entryTarget: 'start', targetResolved: true });

  const previousChapter = apply(tocChapter,
    { type: 'chapterEntry', target: 'end' },
    { type: 'layout', pages: 5 },
  );
  assert.deepEqual(previousChapter, { page: 5, pages: 5, entryTarget: 'end', targetResolved: true });
});

test('start and end entry targets are reapplied on every reflow until interaction', () => {
  const start = apply(initialPagingState,
    { type: 'chapterEntry', target: 'start' },
    { type: 'layout', pages: 4 },
    { type: 'resolvedPage', page: 3 },
    { type: 'layout', pages: 6 },
  );
  assert.equal(start.page, 1);

  const end = apply(initialPagingState,
    { type: 'chapterEntry', target: 'end' },
    { type: 'layout', pages: 4 },
    { type: 'layout', pages: 7 },
  );
  assert.deepEqual(end, { page: 7, pages: 7, entryTarget: 'end', targetResolved: true });
});

test('offset or anchor resolution before layout survives measurement and is clamped', () => {
  const resolvedBeforeLayout = apply(initialPagingState,
    { type: 'chapterEntry', target: 'offset' },
    { type: 'resolvedPage', page: 9 },
  );
  assert.deepEqual(resolvedBeforeLayout, { page: 9, pages: null, entryTarget: 'offset', targetResolved: true });
  assert.deepEqual(apply(resolvedBeforeLayout, { type: 'layout', pages: 12 }), {
    page: 9, pages: 12, entryTarget: 'offset', targetResolved: false,
  });
  assert.equal(apply(resolvedBeforeLayout, { type: 'layout', pages: 4 }).page, 4);

  const anchor = apply(initialPagingState,
    { type: 'chapterEntry', target: 'anchor' },
    { type: 'layout', pages: 10 },
    { type: 'resolvedPage', page: 6 },
  );
  assert.equal(anchor.page, 6);
  assert.equal(anchor.entryTarget, 'anchor');
});

test('interaction ends entry behavior, so later reflow preserves the current page', () => {
  const state = apply(initialPagingState,
    { type: 'chapterEntry', target: 'end' },
    { type: 'layout', pages: 8 },
    { type: 'interaction' },
    { type: 'layout', pages: 12 },
  );
  assert.deepEqual(state, { page: 8, pages: 12, entryTarget: null, targetResolved: true });
});

test('page counts round up to whole pages and page turns stay within the chapter', () => {
  assert.equal(normalizePageCount(2.01), 3);
  assert.equal(normalizePageCount(3), 3);
  assert.equal(normalizePageCount(0.2), 1);
  assert.equal(normalizePageCount(Number.NaN), 1);

  const state = apply(initialPagingState,
    { type: 'layout', pages: 2.01 },
    { type: 'turnPage', direction: -1 },
  );
  assert.deepEqual(state, { page: 1, pages: 3, entryTarget: null, targetResolved: true });
  assert.equal(apply(state, { type: 'turnPage', direction: 1 }).page, 2);
  assert.equal(apply({ ...state, page: 3 }, { type: 'turnPage', direction: 1 }).page, 3);
});

test('an unresolved offset is re-resolved on reflow, and resolution clears the flag', () => {
  const entry = apply(initialPagingState,
    { type: 'chapterEntry', target: 'offset' },
    { type: 'layout', pages: 6 },
  );
  assert.equal(entry.targetResolved, false, 'offset has no page until the document resolves it');
  const resolved = apply(entry, { type: 'resolvedPage', page: 4 });
  assert.deepEqual([resolved.page, resolved.targetResolved], [4, true]);
  const reflowed = apply({ ...resolved, entryTarget: 'offset' }, { type: 'reflow' });
  assert.equal(reflowed.targetResolved, false, 'a reflow asks for the offset again');
  assert.equal(reflowed.page, 4, 'the page stays until a new resolution arrives');
  assert.equal(apply(reflowed, { type: 'resolved' }).targetResolved, true);
});
