import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiViewportContext } from '../ai-viewport';

test('AI context keeps the midpoint while the visible end crosses chapters', () => {
  assert.deepEqual(aiViewportContext(
    { kind: 'text', chapterIndex: 2, charOffset: 80 },
    { chapterIndex: 3, charOffset: 15 }, null,
  ), { chapterIndex: 2, charOffset: 80, boundary: { chapterIndex: 3, charOffset: 15 } });
});

test('a pending backward turn bounds both the context and spoiler boundary', () => {
  assert.deepEqual(aiViewportContext(
    { kind: 'text', chapterIndex: 2, charOffset: 80 },
    { chapterIndex: 2, charOffset: 120 }, { chapterIndex: 2, charOffset: 20 },
  ), { chapterIndex: 2, charOffset: 20, boundary: { chapterIndex: 2, charOffset: 20 } });
});

test('a pending jump to an earlier chapter cannot carry later text into context', () => {
  assert.deepEqual(aiViewportContext(
    { kind: 'image', chapterIndex: 4, image: { kind: 'id', id: 'cover' }, imagePosition: 0.5 },
    { chapterIndex: 4, charOffset: 30 }, { chapterIndex: 1, charOffset: 0 },
  ), { chapterIndex: 1, charOffset: 0, boundary: { chapterIndex: 1, charOffset: 0 } });
});
