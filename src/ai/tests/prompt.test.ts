import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildReadingContext, buildSystemPrompt, buildUserContent, bookIdentity } from '../prompt';
import type { ChapterDigest } from '../digest';
import type { BookMeta } from '@/epub/types';

const meta = {
  titles: [{ type: 'main', value: "Alice's Adventures in Wonderland" }],
  creators: [{ name: 'Lewis Carroll' }],
} as unknown as BookMeta;

const digest: ChapterDigest = {
  spineIndex: 5,
  text: 'x'.repeat(50_000),
  images: [],
};

test('the system prompt carries identity, outline, and rules', () => {
  const prompt = buildSystemPrompt(bookIdentity(meta), [
    { index: 5, label: 'I: Down the Rabbit-Hole', charCount: 40_213 },
    { index: 6, label: 'II: The Pool of Tears', charCount: 38_120 },
  ]);
  assert.match(prompt, /Alice's Adventures in Wonderland by Lewis Carroll/);
  assert.match(prompt, /I: Down the Rabbit-Hole · 40213 chars/);
  assert.match(prompt, /read_ranges/);
  assert.match(prompt, /READING CONTEXT/);
  assert.match(prompt, /#-<chapter>-<charOffset>/);
  assert.match(prompt, /\[I: Down the Rabbit-Hole\]\(#-5-517\)/);
  assert.match(prompt, /very terse/i);
  assert.ok(!prompt.includes('[chapter N, chars A-B]'), 'position links replace the old citation format');
});

test('a selection context centers its window on the passage', () => {
  const context = buildReadingContext({
    source: 'selection',
    chapter: { index: 5, label: 'chapter', charCount: digest.text.length },
    digest,
    charStart: 20_000,
    charEnd: 20_100,
    fraction: 0.5,
  });
  assert.equal(context.source, 'selection');
  assert.equal(context.selection?.charStart, 20_000);
  assert.equal(context.selection?.charEnd, 20_100);
  const middle = 20_050;
  assert.equal(context.window.charStart, middle - 1_500);
  assert.equal(context.window.charEnd, middle + 1_500);
  // The context carries offsets only; text arrives through read_ranges.
  assert.deepEqual(Object.keys(context.window).sort(), ['charEnd', 'charStart']);
});

test('a small chapter is sent whole, and the viewport context carries its offset', () => {
  const small: ChapterDigest = { spineIndex: 2, text: 'y'.repeat(800), images: [] };
  const selection = buildReadingContext({
    source: 'selection', chapter: { index: 2, label: 'c', charCount: 800 }, digest: small,
    charStart: 100, charEnd: 120, fraction: 0.1,
  });
  assert.equal(selection.window.charStart, 0);
  assert.equal(selection.window.charEnd, 800);
  assert.equal('text' in selection.window, false, 'no book text is shipped in the context');

  const viewport = buildReadingContext({
    source: 'viewport', chapter: { index: 2, label: 'c', charCount: 800 }, digest: small,
    charOffset: 400, fraction: 0.6,
  });
  assert.deepEqual(viewport.viewport, { charOffset: 400 });
  assert.equal(viewport.selection, undefined);
});

test('the user turn composes the context block and the question', () => {
  const without = buildUserContent(null, 'Who is the Caterpillar?');
  assert.equal(without, 'Who is the Caterpillar?');

  const context = buildReadingContext({
    source: 'viewport', chapter: { index: 2, label: 'c', charCount: 800 },
    digest: { spineIndex: 2, text: 'z'.repeat(800), images: [] },
    charOffset: 10, fraction: 0,
  });
  const content = buildUserContent(context, 'Summarize this');
  assert.match(content, /^READING CONTEXT\n```json/);
  assert.match(content, /"source": "viewport"/);
  assert.match(content, /\n\nSummarize this$/);
});
