/**
 * Markdown parsing for chat bubbles — pure TS, no React Native imports.
 *
 * Scope matches what the model actually emits: headings, bullet and
 * numbered lists, block quotes, fenced code, rules, and inline bold,
 * italic, code, links, and book citations (`[chapter N, chars A-B]`).
 * The RN mapping lives in markdown.tsx.
 */

export interface InlineSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  link?: string;
  /** a book citation, rendered highlighted */
  citation?: boolean;
  /** an inline position link (compact {"ch":N,"pos":M} JSON), rendered as a pill */
  position?: { chapter: number; pos: number };
}

export type Block =
  | { kind: 'paragraph' | 'heading' | 'quote'; level?: number; spans: InlineSpan[] }
  | { kind: 'code'; text: string }
  | { kind: 'list'; ordered: boolean; items: InlineSpan[][] }
  | { kind: 'rule' };

// Position links arrive in several shapes: compact JSON, spaced JSON, unquoted
// keys, smart quotes, and occasionally a missing brace or closing quote. Accept
// all of them so a tappable link never depends on the model's punctuation.
/** A key/value pair inside a citation: `"ch": 5`, `pos:1150`, `character: 12`. */
const KEY_PAIR = String.raw`["“”']?(?:ch|chapter|pos|char|charoffset|offset|position)["“”']?\s*:\s*["“”']?\d+`;

// Positions arrive as JSON-ish objects in any key order and with any of several
// key names, sometimes wrapped in parentheses or backticks. Match 1-2 key/value
// pairs and read the numbers afterwards, so order and naming never matter.
const POSITION = String.raw`(?:\(\s*)?\{?\s*${KEY_PAIR}(?:\s*,\s*${KEY_PAIR})?\s*["“”']?\s*\}?\)?`;

const CH_KEY = /["“”']?(?:ch|chapter)["“”']?\s*:\s*["“”']?(\d+)/i;
const POS_KEY = /["“”']?(?:pos|charoffset|char|offset|position)["“”']?\s*:\s*["“”']?(\d+)/i;

const TICK = '`';

const INLINE_PATTERN = new RegExp(
  [
    `(?<code>${TICK}[^${TICK}\\n]+${TICK})`,
    String.raw`(?<boldA>\*\*[^*\n]+\*\*)`,
    String.raw`(?<boldB>__[^_\n]+__)`,
    String.raw`(?<italic>\*[^*\s][^*\n]*\*)`,
    String.raw`(?<link>\[[^\]\n]+\]\([^)\n]+\))`,
    String.raw`(?<citation>\[chapter[^\]\n]+\])`,
    `(?<position>${POSITION})`,
  ].join('|'),
  // Case-insensitive so key names like `charOffset` match too.
  'gi',
);

/** A span that is nothing but a position link, or null. */
function parsePositionLink(raw: string): { text: string; position: { chapter: number; pos: number } } | null {
  const chapter = Number(CH_KEY.exec(raw)?.[1]);
  const pos = Number(POS_KEY.exec(raw)?.[1]);
  if (CH_KEY.exec(raw) === null || POS_KEY.exec(raw) === null) return null;
  if (!Number.isFinite(chapter) || !Number.isFinite(pos)) return null;
  // Keep the surrounding punctuation out of the link body; the view draws its
  // own parentheses.
  return { text: raw.trim().replace(/^\(/, '').replace(/\)$/, ''), position: { chapter, pos } };
}

/** A link always needs a visible label, even without an outline yet. */
export function positionLabel(resolve: ((index: number) => string) | undefined, chapter: number): string {
  const resolved = Number.isFinite(chapter) ? resolve?.(chapter)?.trim() : '';
  return resolved || `chapter ${chapter}`;
}

export function parseInline(text: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  let cursor = 0;
  for (const match of text.matchAll(INLINE_PATTERN)) {
    const groups = match.groups ?? {};
    const raw = match[0];
    if (match.index > cursor) spans.push({ text: text.slice(cursor, match.index) });
    cursor = match.index + raw.length;
    if (groups.code) {
      const inner = raw.slice(1, -1);
      // A model that wraps the citation in backticks still wants it tappable.
      const position = parsePositionLink(inner);
      if (position) spans.push(position);
      else spans.push({ text: inner, code: true });
    } else if (groups.boldA || groups.boldB) {
      const position = parsePositionLink(raw.slice(2, -2));
      if (position) spans.push(position);
      else spans.push(...parseInline(raw.slice(2, -2)).map((span) => ({ ...span, bold: true })));
    } else if (groups.italic) {
      const inner = raw.slice(1, -1);
      const position = parsePositionLink(inner);
      if (position) spans.push(position);
      else spans.push(...parseInline(inner).map((span) => ({ ...span, italic: true })));
    } else if (groups.link) {
      const label = raw.slice(1, raw.indexOf(']'));
      const target = raw.slice(raw.indexOf('](') + 2, -1);
      spans.push({ text: label, link: target });
    } else if (groups.citation) spans.push({ text: raw, citation: true });
    else if (groups.position) {
      const position = parsePositionLink(raw);
      spans.push(position ?? { text: raw });
    }
  }
  if (cursor < text.length) spans.push({ text: text.slice(cursor) });
  return spans.filter((span) => span.text !== '');
}

const LIST_BULLET = /^[-*+]\s+/;
const LIST_NUMBERED = /^\d+[.)]\s+/;
const HEADING = /^(#{1,6})\s+/;
const RULE = /^(---+|___+)$/;

export function parseMarkdown(text: string): Block[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (line.trim() === '') { index++; continue; }

    if (line.startsWith('```')) {
      const fence = line.slice(3).trim();
      const body: string[] = [];
      index++;
      while (index < lines.length && !lines[index].startsWith('```')) body.push(lines[index++]);
      index++; // closing fence (may be missing at the end)
      blocks.push({ kind: 'code', text: (fence ? `${fence}\n` : '') + body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, spans: parseInline(line.slice(heading[0].length)) });
      index++;
      continue;
    }

    if (RULE.test(line.trim())) {
      blocks.push({ kind: 'rule' });
      index++;
      continue;
    }

    if (line.startsWith('>')) {
      const body: string[] = [];
      while (index < lines.length && lines[index].startsWith('>')) body.push(lines[index++].replace(/^>\s?/, ''));
      blocks.push({ kind: 'quote', spans: parseInline(body.join('\n')) });
      continue;
    }

    if (LIST_BULLET.test(line) || LIST_NUMBERED.test(line)) {
      const ordered = LIST_NUMBERED.test(line);
      const items: InlineSpan[][] = [];
      while (index < lines.length) {
        const item = lines[index];
        const marker = ordered ? LIST_NUMBERED.exec(item) : LIST_BULLET.exec(item);
        if (!marker) break;
        items.push(parseInline(item.slice(marker[0].length)));
        index++;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() !== ''
      && !lines[index].startsWith('```') && !HEADING.test(lines[index])
      && !RULE.test(lines[index].trim()) && !lines[index].startsWith('>')
      && !LIST_BULLET.test(lines[index]) && !LIST_NUMBERED.test(lines[index])) {
      paragraph.push(lines[index++]);
    }
    blocks.push({ kind: 'paragraph', spans: parseInline(paragraph.join('\n')) });
  }

  return blocks;
}
