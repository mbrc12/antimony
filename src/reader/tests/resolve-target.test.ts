import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLayoutSnapshot } from '../layout-snapshot';
import { resolveTarget, type BrowserTargetCommand } from '../resolve-target';
import type { LogicalLocation } from '../../library/reading-progress';
import type { SemanticTarget } from '../transaction';

const snapshot = createLayoutSnapshot({
  pages: [
    { owner: { chapterIndex: 0, offset: 0 }, textRanges: [{ chapterIndex: 0, startOffset: 0, endOffset: 100 }] },
    {
      owner: { chapterIndex: 1, offset: 0 },
      textRanges: [{ chapterIndex: 1, startOffset: 0, endOffset: 50 }],
      imageOccurrences: [{ chapterIndex: 1, identity: { kind: 'id', id: 'plate' }, startFraction: 0, endFraction: 0.5 }],
    },
    {
      owner: { chapterIndex: 1, offset: 50 },
      textRanges: [{ chapterIndex: 1, startOffset: 50, endOffset: 100 }],
      imageOccurrences: [{ chapterIndex: 1, identity: { kind: 'id', id: 'plate' }, startFraction: 0.5, endFraction: 1 }],
    },
    { owner: { chapterIndex: 2, offset: 0 }, textRanges: [{ chapterIndex: 2, startOffset: 0, endOffset: 100 }] },
  ],
  chapterStarts: [1, 2, 4], chapterLengths: [100, 100, 100],
  anchors: [
    { chapterIndex: 1, name: 'part', page: 2 },
    { chapterIndex: 2, name: 'part', page: 4 },
  ],
  continuousChapterStarts: [0, 800, 1600],
  continuousAnchors: [
    { chapterIndex: 1, name: 'part', top: 920 },
    { chapterIndex: 2, name: 'part', top: 1720 },
  ],
});

describe('resolveTarget', () => {
  it('resolves chapter starts and anchors to measured paginated pages', () => {
    assert.deepEqual(resolveTarget({ kind: 'chapter-start', chapterIndex: 2 }, 'paginated', snapshot), {
      mode: 'paginated', page: 4, matched: true,
    });
    assert.deepEqual(resolveTarget({ kind: 'anchor', chapterIndex: 2, name: 'part' }, 'paginated', snapshot), {
      mode: 'paginated', page: 4, matched: true,
    });
  });

  it('uses chapter scope for duplicate anchor names in paginated and continuous layouts', () => {
    const duplicate = resolveTarget({ kind: 'anchor', chapterIndex: 1, name: 'part' }, 'paginated', snapshot);
    assert.equal(duplicate.mode, 'paginated');
    if (duplicate.mode === 'paginated') assert.equal(duplicate.page, 2);
    const result = resolveTarget({ kind: 'anchor', chapterIndex: 2, name: 'part' }, 'continuous', snapshot);
    assert.deepEqual(result, { mode: 'continuous', command: { type: 'scroll', top: 1720, alignment: 'center' }, matched: true });
  });

  it('keeps text offsets and image identity/fraction as semantic continuous commands', () => {
    const text: LogicalLocation = { kind: 'text', chapterIndex: 1, charOffset: 73 };
    const image: LogicalLocation = { kind: 'image', chapterIndex: 1, image: { kind: 'id', id: 'plate' }, imagePosition: 0.78 };
    assert.deepEqual(resolveTarget({ kind: 'location', location: text }, 'continuous', snapshot), {
      mode: 'continuous', command: { type: 'location', location: text }, matched: true,
    });
    assert.deepEqual(resolveTarget({ kind: 'location', location: image }, 'continuous', snapshot), {
      mode: 'continuous', command: { type: 'location', location: image }, matched: true,
    });
  });

  it('maps text offsets and image fraction to the matching paginated page', () => {
    const textTarget: SemanticTarget = {
      kind: 'location', location: { kind: 'text', chapterIndex: 1, charOffset: 73 },
    };
    const imageTarget: SemanticTarget = {
      kind: 'location',
      location: { kind: 'image', chapterIndex: 1, image: { kind: 'id', id: 'plate' }, imagePosition: 0.78 },
    };
    assert.deepEqual(resolveTarget(textTarget, 'paginated', snapshot), {
      mode: 'paginated', page: 3, matched: true,
    });
    assert.deepEqual(resolveTarget(imageTarget, 'paginated', snapshot), {
      mode: 'paginated', page: 3, matched: true,
    });
  });

  it('keeps an out-of-range text offset near the end of its chapter', () => {
    const result = resolveTarget({ kind: 'location', location: { kind: 'text', chapterIndex: 1, charOffset: 100 } }, 'paginated', snapshot);
    assert.deepEqual(result, { mode: 'paginated', page: 3, matched: false });
  });

  it('centers chapter and anchor coordinate commands in continuous mode', () => {
    const expected: BrowserTargetCommand = { type: 'scroll', top: 800, alignment: 'center' };
    assert.deepEqual(resolveTarget({ kind: 'chapter-start', chapterIndex: 1 }, 'continuous', snapshot), {
      mode: 'continuous', command: expected, matched: true,
    });
  });

  it('resolves paginated chapter-end targets to the last page owned by that chapter', () => {
    assert.deepEqual(resolveTarget({ kind: 'chapter-end', chapterIndex: 1 }, 'paginated', snapshot), {
      mode: 'paginated', page: 3, matched: true,
    });
  });

  it('resolves boundary starts at top and chapter ends at the measured scroll limit', () => {
    assert.deepEqual(resolveTarget({ kind: 'chapter-boundary-start', chapterIndex: 1 }, 'continuous', snapshot), {
      mode: 'continuous', command: { type: 'scroll', top: 800, alignment: 'top' }, matched: true,
    });
    const bounded = createLayoutSnapshot({
      pages: [], chapterStarts: [], chapterLengths: [10], continuousChapterStarts: [0],
      continuousScrollLimit: 432,
    });
    assert.deepEqual(resolveTarget({ kind: 'chapter-end', chapterIndex: 0 }, 'continuous', bounded), {
      mode: 'continuous', command: { type: 'scroll', top: 432, alignment: 'top' }, matched: true,
    });
    assert.equal(resolveTarget({ kind: 'chapter-end', chapterIndex: 1 }, 'continuous', bounded).matched, false);
    assert.deepEqual(resolveTarget({ kind: 'chapter-boundary-start', chapterIndex: 1 }, 'paginated', snapshot), {
      mode: 'paginated', page: 2, matched: true,
    });
  });

  it('uses target-specific chapter-start fallbacks, never a prior saved location', () => {
    const missingAnchor: SemanticTarget = { kind: 'anchor', chapterIndex: 2, name: 'absent' };
    assert.deepEqual(resolveTarget(missingAnchor, 'paginated', snapshot), { mode: 'paginated', page: 4, matched: false });
    assert.deepEqual(resolveTarget(missingAnchor, 'continuous', snapshot), {
      mode: 'continuous', command: { type: 'scroll', top: 1600, alignment: 'center' }, matched: false,
    });
    const absentChapter: SemanticTarget = { kind: 'chapter-start', chapterIndex: 9 };
    assert.deepEqual(resolveTarget(absentChapter, 'continuous', snapshot), {
      mode: 'continuous', command: { type: 'location', location: { kind: 'text', chapterIndex: 9, charOffset: 0 } }, matched: false,
    });
  });
});
