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

const TICK = '`';

const INLINE_PATTERN = new RegExp(
  [
    `(?<code>${TICK}[^${TICK}\\n]+${TICK})`,
    String.raw`(?<boldA>\*\*[^*\n]+\*\*)`,
    String.raw`(?<boldB>__[^_\n]+__)`,
    String.raw`(?<italic>\*[^*\s][^*\n]*\*)`,
    String.raw`(?<link>\[[^\]\n]+\]\([^)\n]+\))`,
    String.raw`(?<citation>\[chapter[^\]\n]+\])`,
  ].join('|'),
  'g',
);

/** `#-<chapter>-<charOffset>` is a link into the book. */
const POSITION_TARGET = /^#-(\d+)-(\d+)$/;

function positionTarget(target: string): { chapter: number; pos: number } | null {
  const match = POSITION_TARGET.exec(target.trim());
  if (!match) return null;
  const chapter = Number(match[1]);
  const pos = Number(match[2]);
  return Number.isFinite(chapter) && Number.isFinite(pos) ? { chapter, pos } : null;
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
      const inner = parseInline(raw.slice(1, -1));
      // The model often backticks the whole link; keep it tappable and drop the
      // code styling rather than showing raw markdown.
      if (inner.length === 1 && inner[0].position) spans.push(inner[0]);
      else spans.push({ text: raw.slice(1, -1), code: true });
    }
    else if (groups.boldA || groups.boldB) {
      spans.push(...parseInline(raw.slice(2, -2)).map((span) => ({ ...span, bold: true })));
    } else if (groups.italic) {
      spans.push(...parseInline(raw.slice(1, -1)).map((span) => ({ ...span, italic: true })));
    } else if (groups.link) {
      const label = raw.slice(1, raw.indexOf(']'));
      const target = raw.slice(raw.indexOf('](') + 2, -1);
      const position = positionTarget(target);
      if (position) spans.push({ text: label, position });
      else spans.push({ text: label, link: target });
    } else if (groups.citation) spans.push({ text: raw, citation: true });
  }
  if (cursor < text.length) spans.push({ text: text.slice(cursor) });
  return spans.filter((span) => span.text !== '');
}

const LIST_BULLET = /^[-*+]\s+/;
const LIST_NUMBERED = /^\d+[.)]\s+/;
const HEADING = /^(#{1,6})\s+/;
const RULE = /^(---+|___+)$/;

/**
 * Plain text for the clipboard: markdown removed, position links turned into
 * their chapter label so the copied answer reads the way it looks.
 */
export function toPlainText(text: string, resolveLabel?: (chapter: number) => string): string {
  const render = (spans: InlineSpan[]) =>
    spans
      .map((span) => (span.position ? span.text || positionLabel(resolveLabel, span.position.chapter) : span.text))
      .join('');
  return parseMarkdown(text)
    .map((block) => {
      if (block.kind === 'rule') return '';
      if (block.kind === 'code') return block.text;
      if (block.kind === 'list') {
        return block.items.map((item, index) => `${block.ordered ? `${index + 1}.` : '-'} ${render(item)}`).join('\n');
      }
      if (block.kind === 'heading') return render(block.spans);
      return render(block.spans);
    })
    .filter((line) => line !== '')
    .join('\n\n');
}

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
