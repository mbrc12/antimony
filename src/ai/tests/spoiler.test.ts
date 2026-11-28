import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spoilerLimited, type BookToolkit } from '../client';
import { buildSystemPrompt, buildReadingContext, isBeyondBoundary } from '../prompt';

const toolkit = (text: string): BookToolkit => ({
  readRanges: (ranges) => ranges.map((range) => ({
    chapter: range.chapter,
    start: range.start,
    end: range.end,
    text: text.slice(range.start, range.end),
    charCount: text.length,
  })),
  listImages: (chapter) => ({ chapter, images: [] }),
  getImage: (chapter, index) => ({ dataUrl: `image-${chapter}-${index}`, note: 'image' }),
});

const longText = 'x'.repeat(5_000);

test('ranges fully after the boundary are refused', () => {
  const limited = spoilerLimited(toolkit(longText), { chapterLimit: 6, charOffset: 1_000 });
  const [result] = limited.readRanges([{ chapter: 7, start: 0, end: 100 }]);
  assert.equal(result.error, 'spoiler_limit');
  assert.equal(result.text, '');
});

test('ranges straddling the boundary are truncated to it', () => {
  const limited = spoilerLimited(toolkit(longText), { chapterLimit: 6, charOffset: 1_000 });
  const [result] = limited.readRanges([{ chapter: 6, start: 900, end: 1_200 }]);
  assert.equal(result.end, 1_000);
  assert.equal(result.text.length, 100);
  assert.equal(result.error, undefined);
});

test('earlier chapters and offsets pass through unchanged', () => {
  const limited = spoilerLimited(toolkit(longText), { chapterLimit: 6, charOffset: 1_000 });
  const [early] = limited.readRanges([{ chapter: 5, start: 0, end: 10 }]);
  assert.equal(early.text.length, 10);
  assert.equal(early.error, undefined);
  const images = limited.listImages(3);
  assert.deepEqual(images, { chapter: 3, images: [] });
});

test('without a limit nothing is restricted', () => {
  const plain = spoilerLimited(toolkit(longText), undefined);
  const [result] = plain.readRanges([{ chapter: 99, start: 0, end: 50 }]);
  assert.equal(result.text.length, 50);
});

test('isBeyondBoundary covers the boundary edge', () => {
  const boundary = { chapterIndex: 6, chapterLimit: 6, charOffset: 1_000 };
  assert.equal(isBeyondBoundary(boundary, 6, 999), false);
  assert.equal(isBeyondBoundary(boundary, 6, 1_001), true);
  assert.equal(isBeyondBoundary(boundary, 7, 0), true);
  assert.equal(isBeyondBoundary(undefined, 99, 0), false);
});

test('the spoiler-free prompt states the boundary and forbids later content', () => {
  const outline = [
    { index: 5, label: 'I', charCount: 1_000 },
    { index: 6, label: 'II', charCount: 1_000 },
  ];
  const prompt = buildSystemPrompt({ title: 'T', author: 'A' }, outline,
    { chapterIndex: 6, chapterLimit: 6, charOffset: 500 });
  assert.match(prompt, /SPOILER-FREE MODE \(strict\)/);
  assert.match(prompt, /chapter 6, character 500/);
  assert.match(prompt, /spoiler_limit/);
  const open = buildSystemPrompt({ title: 'T', author: 'A' }, outline);
  assert.ok(!open.includes('SPOILER-FREE MODE'));
});

test('a context window is clipped by the page, not extrapolated', () => {
  // buildReadingContext itself is boundary-agnostic; the page clips it. Guard
  // the shape that clipping relies on.
  const digest = { spineIndex: 6, text: 'y'.repeat(5_000), images: [] };
  const context = buildReadingContext({
    source: 'viewport', digest, chapter: { index: 6, label: 'II', charCount: 5_000 },
    charOffset: 500, fraction: 0.1,
  });
  assert.ok(context.window.charEnd <= 5_000);
});

test('the spoiler boundary follows the current position, not the furthest reached', async () => {
  const session = await import('../session');
  session.setReadingProgressMark({ chapterIndex: 6, chapterLimit: 6, charOffset: 7700 });
  assert.equal(session.getReadingProgressMark()?.charOffset, 7700);
  // Scrolling back must pull the boundary back with it.
  session.setReadingProgressMark({ chapterIndex: 5, chapterLimit: 5, charOffset: 517 });
  assert.deepEqual(session.getReadingProgressMark(), { chapterIndex: 5, chapterLimit: 5, charOffset: 517 });
});
