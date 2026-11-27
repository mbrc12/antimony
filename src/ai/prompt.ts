/**
 * Prompt assembly for the book chat. The book's identity and outline live in
 * the system prompt (one chat per book); per-turn context is purely *where
 * in the book* — see docs/ai-design.md.
 */
import { CONTEXT_WINDOW_CHARS, WHOLE_CHAPTER_LIMIT } from './config';
import type { ChapterDigest } from './digest';
import type { BookMeta } from '@/epub/types';

export interface OutlineChapter {
  index: number;
  label: string;
  charCount: number;
}

/**
 * Where the reader is — never what the book says. The context carries offsets
 * only; the agent reads text through tools, so nothing is quoted into the
 * conversation by the app.
 */
export interface ReadingContext {
  source: 'selection' | 'viewport';
  chapter: { index: number; label: string; charCount: number };
  fraction: number;
  /** selection only */
  selection?: { charStart: number; charEnd: number };
  /** viewport only */
  viewport?: { charOffset: number };
  /** the span the reader can see: read it, or start before it */
  window: { charStart: number; charEnd: number };
}

/**
 * The reader's outermost position: the furthest chapter and offset they have
 * seen. Spoiler-free mode never lets the agent look past it.
 */
export interface ReadingBoundary {
  chapterIndex: number;
  charOffset: number;
  /** the furthest chapter index they have opened */
  chapterLimit: number;
}

/** True when (chapter, offset) is beyond what the reader has seen. */
export function isBeyondBoundary(boundary: ReadingBoundary | undefined, chapter: number, offset: number): boolean {
  if (!boundary) return false;
  if (chapter > boundary.chapterLimit) return true;
  return chapter === boundary.chapterLimit && offset > boundary.charOffset;
}

export function buildSystemPrompt(
  book: { title: string; author: string },
  outline: OutlineChapter[],
  boundary?: ReadingBoundary,
): string {
  const chapters = outline
    .map((chapter) => `${chapter.index} · ${chapter.label} · ${chapter.charCount} chars`)
    .join('\n');
  return `You are a reading companion for ${book.title} by ${book.author}.

The book's full text is available through your tools. It is divided into chapters, each a span of plain text addressed by character offsets [0, charCount). One coordinate system is used everywhere: the reading context, tool results, and your citations all use (chapter index, charStart, charEnd).

CHAPTERS:
${chapters}

TOOLS:
- read_ranges({ranges: [{chapter, start, end}]}) returns the text of each range, capped at 12000 characters per range and clamped to the chapter; the response echoes the effective range so you can see truncation. Batch several ranges into one call; prefer few wide calls over many small ones.
- list_images({chapter}) returns a chapter's images in order with {index, charOffset, caption, width, height}.
- get_image({chapter, index}) attaches the image itself to the conversation right after the tool result. Fetch images only when the question involves them.

${boundary ? `SPOILER-FREE MODE (strict):
The reader has read up to chapter ${boundary.chapterIndex}, character ${boundary.charOffset}. Everything after that point is off-limits.
- Never reveal, hint at, or reason about anything past that point: no events, characters, outcomes, or quotes from later in the book.
- read_ranges and list_images are hard-limited to text before that point; asking for more returns a "spoiler_limit" error instead of text. Do not try to work around it.
- Reading earlier text is always allowed; read it when a question calls for it. A recap covers chapter ${boundary.chapterLimit} from character 0 to character ${boundary.charOffset}.
- If a question needs later content, say plainly that answering would spoil the book, and stop there.
- Earlier turns may contain text from beyond the reader's current position (from when they had read further). Do not reuse, quote, or build on that material; the boundary above is authoritative for every reply.
` : ''}
RULES:
- The READING CONTEXT carries positions only: chapter, charStart, charEnd, fraction. It contains no book text, by design. Read whatever you need with read_ranges before answering anything about content — even when the reader points at a passage. Batch wide ranges: an answer about the current scene usually means reading from the scene's start up to window.charEnd.
- Quote only from tool results or the reading context. Never invent text from the book.
- Be very terse. Answer the question directly in as few words as possible; nobody wants a wall of text. Only expand when the user explicitly asks for a recap, summary, or analysis.
- To point the reader at a place in the book, write an ordinary Markdown link whose target is #-<chapter>-<charOffset>, for example [I: Down the Rabbit-Hole](#-5-517). Use the chapter label as the link text; the app opens the book there when it is tapped. Write the link bare: never inside backticks, code, or bold. Prefer a link over re-quoting long passages.
- A user message may open with a READING CONTEXT JSON block. "source": "selection" means the reader selected that passage; "source": "viewport" means it is where they are reading. Treat it as position information, not as the question.
- Answer in the user's language.`;
}

/** The per-turn reading context, derived from the digest. */
export function buildReadingContext(input: {
  source: 'selection' | 'viewport';
  chapter: OutlineChapter;
  digest: ChapterDigest;
  charStart?: number;
  charEnd?: number;
  charOffset?: number;
  fraction: number;
}): ReadingContext {
  const { source, chapter, digest } = input;
  const length = digest.text.length;
  const clamp = (value: number) => Math.min(length, Math.max(0, value));
  // A short chapter needs no window: the agent reads it whole with one call.
  const span = length <= WHOLE_CHAPTER_LIMIT
    ? { charStart: 0, charEnd: length }
    : source === 'selection'
      ? (() => {
        const middle = ((input.charStart ?? 0) + (input.charEnd ?? 0)) / 2;
        return { charStart: clamp(middle - CONTEXT_WINDOW_CHARS), charEnd: clamp(middle + CONTEXT_WINDOW_CHARS) };
      })()
      : (() => {
        const at = clamp(input.charOffset ?? 0);
        return { charStart: clamp(at - CONTEXT_WINDOW_CHARS), charEnd: clamp(at + CONTEXT_WINDOW_CHARS) };
      })();

  const context: ReadingContext = {
    source,
    chapter: { index: chapter.index, label: chapter.label, charCount: length },
    fraction: input.fraction,
    window: span,
  };
  if (source === 'selection') {
    const start = clamp(input.charStart ?? 0);
    const end = clamp(Math.max(start, input.charEnd ?? start));
    context.selection = { charStart: start, charEnd: end };
  } else {
    context.viewport = { charOffset: clamp(input.charOffset ?? 0) };
  }
  return context;
}

/** The user turn: the labeled context block, then the question verbatim. */
export function buildUserContent(context: ReadingContext | null, question: string): string {
  if (!context) return question;
  return `READING CONTEXT
\`\`\`json
${JSON.stringify(context, null, 2)}
\`\`\`

${question}`;
}


/** Inverse of buildUserContent: split a stored user turn for display. */
export function splitUserContent(content: string): { contextJson: string | null; question: string } {
  const match = /^READING CONTEXT\n\`\`\`json\n([\s\S]*?)\n\`\`\`\n\n/.exec(content);
  if (!match) return { contextJson: null, question: content };
  return { contextJson: match[1], question: content.slice(match[0].length) };
}

export function bookIdentity(meta: BookMeta): { title: string; author: string } {
  const title = meta.titles.find((candidate) => candidate.type === 'main')?.value ?? 'Untitled';
  const author = meta.creators.map((creator) => creator.name).join(', ') || 'Unknown';
  return { title, author };
}
