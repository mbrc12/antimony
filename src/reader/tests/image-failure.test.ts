import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookMeta } from '@/epub/types';
import { chapterImageBatchResult } from '../image-batch';

test('a failed archive image is unavailable without blocking the rest of the chapter', () => {
  const imageChapters = new Map([
    ['bad.jpg', new Set([2])],
    ['good.jpg', new Set([2])],
  ]);
  const result = chapterImageBatchResult({
    meta: { manifest: {} } as unknown as BookMeta,
    imageChapters,
    chapters: [2],
    readImage: (path) => {
      if (path === 'bad.jpg') throw new Error('broken archive entry');
      return new Uint8Array([1, 2, 3]);
    },
  });
  assert.deepEqual(result.unavailablePaths, ['bad.jpg']);
  assert.deepEqual(result.entries.map((entry) => entry.path), ['good.jpg']);
});
