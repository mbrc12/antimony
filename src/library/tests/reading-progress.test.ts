import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  calculateBookProgress,
  fromReadingProgressRow,
  normalizeReadingPosition,
  toReadingProgressRow,
} from '../reading-progress';

test('normalizes and stores a digest position under a per-book key', () => {
  assert.deepEqual(normalizeReadingPosition({ chapterIndex: 1, charOffset: 120 }, 3, 100), {
    chapterIndex: 1,
    charOffset: 100,
  });
  const row = toReadingProgressRow('book-a', { chapterIndex: 1, charOffset: 120 }, 3, 100);
  assert.deepEqual(row, { bookId: 'book-a', chapterIndex: 1, charOffset: 100 });
  assert.deepEqual(fromReadingProgressRow(row!, 3, 100), { chapterIndex: 1, charOffset: 100 });
});

test('rejects malformed or out-of-spine positions', () => {
  assert.equal(normalizeReadingPosition({ chapterIndex: -1, charOffset: 0 }, 2), null);
  assert.equal(normalizeReadingPosition({ chapterIndex: 2, charOffset: 0 }, 2), null);
  assert.equal(normalizeReadingPosition({ chapterIndex: 0, charOffset: -1 }, 2), null);
  assert.equal(toReadingProgressRow('  ', { chapterIndex: 0, charOffset: 0 }, 1), null);
});

test('weights book progress by digest character lengths', () => {
  assert.equal(calculateBookProgress({ chapterIndex: 1, charOffset: 25 }, [75, 125]), 0.5);
  assert.equal(calculateBookProgress({ chapterIndex: 0, charOffset: 75 }, [75, 125]), 0.375);
  assert.equal(calculateBookProgress({ chapterIndex: 0, charOffset: 10_000 }, [75, 125]), 0.375);
});

test('does not estimate percentage when digest lengths are incomplete', () => {
  assert.equal(calculateBookProgress({ chapterIndex: 0, charOffset: 10 }, [100, null]), null);
  assert.equal(calculateBookProgress({ chapterIndex: 0, charOffset: 0 }, [0, 0]), null);
});
