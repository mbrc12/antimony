import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseInline, parseMarkdown, positionLabel, toPlainText } from './markdown';
import { splitUserContent } from './prompt';

test('inline parsing covers emphasis, code, links, and citations', () => {
  const spans = parseInline('plain **bold** *italic* `code` [label](https://x) [chapter 6, chars 10-20] tail');
  assert.deepEqual(spans, [
    { text: 'plain ' },
    { text: 'bold', bold: true },
    { text: ' ' },
    { text: 'italic', italic: true },
    { text: ' ' },
    { text: 'code', code: true },
    { text: ' ' },
    { text: 'label', link: 'https://x' },
    { text: ' ' },
    { text: '[chapter 6, chars 10-20]', citation: true },
    { text: ' tail' },
  ]);
});

test('blocks parse into headings, lists, quotes, code, and rules', () => {
  const blocks = parseMarkdown([
    '# Title',
    '',
    '- one',
    '- two',
    '',
    '1. first',
    '',
    '> quoted line',
    '',
    '```js',
    'const a = 1;',
    '```',
    '',
    '---',
    '',
    'A plain **paragraph**',
    'continued on the next line.',
  ].join('\n'));
  assert.equal(blocks.length, 7);
  assert.deepEqual(blocks[0], { kind: 'heading', level: 1, spans: [{ text: 'Title' }] });
  assert.deepEqual(blocks[1], { kind: 'list', ordered: false, items: [[{ text: 'one' }], [{ text: 'two' }]] });
  assert.deepEqual(blocks[2], { kind: 'list', ordered: true, items: [[{ text: 'first' }]] });
  assert.deepEqual(blocks[3], { kind: 'quote', spans: [{ text: 'quoted line' }] });
  assert.deepEqual(blocks[4], { kind: 'code', text: 'js\nconst a = 1;' });
  assert.equal(blocks[5].kind, 'rule');
  assert.equal(blocks[6].kind, 'paragraph');
  assert.deepEqual((blocks[6] as { spans: { text: string }[] }).spans.map((span) => span.text),
    ['A plain ', 'paragraph', '\ncontinued on the next line.']);
});

test('a paragraph keeps its line breaks and inline styling', () => {
  const blocks = parseMarkdown('A plain **paragraph**\ncontinued.');
  assert.equal(blocks.length, 1);
  const spans = (blocks[0] as { spans: { text: string; bold?: boolean }[] }).spans;
  assert.equal(spans.length, 3);
  assert.equal(spans[0].text, 'A plain ');
  assert.equal(spans[1].text, 'paragraph');
  assert.equal(spans[1].bold, true);
  assert.equal(spans[2].text, '\ncontinued.');
});

test('stored user turns split back into context and question', () => {
  const question = 'Who is the Mouse?';
  const json = { source: 'viewport', chapter: { index: 6 } };
  const content = `READING CONTEXT\n\`\`\`json\n${JSON.stringify(json, null, 2)}\n\`\`\`\n\n${question}`;
  const split = splitUserContent(content);
  assert.deepEqual(JSON.parse(split.contextJson ?? ''), json);
  assert.equal(split.question, question);
  assert.deepEqual(splitUserContent(question), { contextJson: null, question });
});

test('links into the book carry #-chapter-offset', () => {
  const spans = parseInline('Alice is bored [the opening scene](#-5-235) and runs [the chase](#-5-420).');
  const links = spans.filter((span) => span.position);
  assert.deepEqual(links.map((span) => [span.text, span.position]), [
    ['the opening scene', { chapter: 5, pos: 235 }],
    ['the chase', { chapter: 5, pos: 420 }],
  ]);
  assert.equal(spans.map((span) => span.text).join(''), 'Alice is bored the opening scene and runs the chase.');
});

test('ordinary links stay ordinary', () => {
  const [span] = parseInline('[Wikipedia](https://wikipedia.org)');
  assert.equal(span.link, 'https://wikipedia.org');
  assert.equal(span.position, undefined);
});

test('text that only looks like a position is left alone', () => {
  assert.equal(parseInline('[oops](#5-235)').some((span) => span.position), false);
  assert.equal(parseInline('chapter 5, character 1150').some((span) => span.position), false);
});

test('a position link always renders a visible label', () => {
  assert.equal(positionLabel((index) => (index === 5 ? 'I: Down the Rabbit-Hole' : ''), 5), 'I: Down the Rabbit-Hole');
  assert.equal(positionLabel(() => '', 7), 'chapter 7', 'empty outline label falls back');
  assert.equal(positionLabel(undefined, 3), 'chapter 3', 'no resolver falls back');
  assert.equal(positionLabel((index) => `c${index}`, Number.NaN), 'chapter NaN');
});

test('copied answers lose the markdown and keep readable citations', () => {
  const text = [
    'A few spots:',
    '',
    '- The opening line [I: Down the Rabbit-Hole](#-5-235)',
    '- Where you are [I: Down the Rabbit-Hole](#-5-517)',
    '',
    'Done.',
  ].join('\n');
  assert.equal(
    toPlainText(text, (chapter) => `chapter ${chapter} title`),
    'A few spots:\n\n- The opening line I: Down the Rabbit-Hole\n- Where you are I: Down the Rabbit-Hole\n\nDone.',
  );
});

test('a backticked link stays a link, not code', () => {
  const spans = parseInline('Open here: `[I: Down the Rabbit-Hole](#-5-0)` please.');
  const link = spans.find((span) => span.position);
  assert.ok(link, 'the link survives the backticks');
  assert.deepEqual(link.position, { chapter: 5, pos: 0 });
  assert.equal(spans.some((span) => span.code), false);
});

test('real code is still code', () => {
  const spans = parseInline('Run `setOffset(5, 0)` first.');
  assert.equal(spans.some((span) => span.code), true);
});
