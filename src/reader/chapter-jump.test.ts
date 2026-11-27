import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jumpForChapter } from './chapter-jump';

test('a restored or AI position applies only to its target chapter', () => {
  const jump = { chapterIndex: 9, offset: 500, bump: 1 };
  assert.deepEqual(jumpForChapter(jump, 9), jump);
  assert.equal(jumpForChapter(jump, 10), null, 'contents navigation must not replay the previous offset');
  assert.equal(jumpForChapter(null, 9), null, 'a cleared jump must not override backward chapter entry');
});
