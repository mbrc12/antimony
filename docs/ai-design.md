# AI assistant — design

Scope: talk to the AI about the open book or a selected passage. Each book has one clearable conversation.

## Pieces

- **Provider client** — The app calls the user's selected provider directly. The app does not use an Antimony server.
- **Book digest** — the book as plain text with stable character offsets, so
  any scroll position or selection can be named as `chapter + char range`.
- **Location reporting** — the WebView runtime reports where the reader is and
  what is selected, in digest coordinates.
- **Context action** — select text in the reader → "Ask AI" → opens the AI page
  with that passage attached.
- **AI page** — a full route (not a drawer): per-book chat, streaming replies,
  context banner, clear-chat control.

## Provider client

- The provider clients use TypeScript without React Native imports. Bun tests the request and tool-call logic.
- Profiles select the Responses, Chat Completions, or Anthropic Messages protocol.
- The selected protocol determines the request format, endpoint, and streaming events.
- Each client streams text and executes the same book tools. Provider errors reach the shared error dialog.
- Model discovery requests `{baseUrl}/models`. Anthropic model discovery follows its paginated response.

## Book digest

- Built per chapter from the *prepared* chapter HTML (the same string the
  WebView renders, after `chapterText`), so reader and digest can never
  disagree about the text.
- Rules (shared by builder and runtime, so offsets match exactly):
  - Walk the DOM in document order.
  - Emit every text node's value verbatim.
  - Between block-level elements emit `\n\n`; inside them, no separators.
  - Block set: `p, div, h1–h6, li, blockquote, figure, figcaption, td, th,
    hr, pre`. Anything else joins inline.
- Digest record per chapter: `{ spineIndex, title, charCount, text }`. A book
  index lists chapters with titles and char counts. Cached per chapter next to
  the existing `texts` cache; built on first use (AI opened, or selection made).
- Plain text of a window is `digest.text.slice(start, end)`.

## Location reporting

The WebView runtime learns two things:

- **Selection** — on `selectionchange` with a non-collapsed selection, compute
  the digest offsets: walk text nodes accumulating lengths (same rules), then
  `charStart`/`charEnd` around `range.startOffset/endOffset`. Post once per
  new selection: `{ type: 'selection', text, charStart, charEnd, rect }`
  (`rect` = bounding client rect, so the action chip can be placed near it).
  Long-press copy/share UI stays native; we only watch the selection.
- **Viewport anchor** — when the AI page opens without a selection, the app
  asks the runtime for the first visible character (reuse the
  `caretRangeFromPoint` walk from `readingAnchor`) → `{ chapterIndex,
  charOffset }`, plus chapter fraction for progress display.

## Context action

- The reader shows a small floating chip ("Ask AI") near the selection rect
  while a selection exists; same fade behavior as the toolbar. Placeholder
  styling until directed.
- Tapping it navigates to `/ai` with the selection context attached.
- Dismiss: chip hides when the selection collapses or the reader scrolls.

## AI page (`src/app/ai.tsx`)

- Full screen with a back button; the reading position is preserved (the
  reader keeps state; the chapter document is not reloaded).
- **Context banner** at the top when the conversation has live context: quoted
  snippet (a few lines), chapter label, "view in book" link (jumps back via the
  existing anchor navigation), and a remove control. Context is attached to
  the message that used it, so it stays visible in history after clearing the
  live banner.
- **Chat list** — user and assistant bubbles; placeholders until directed.
- **Composer** — multiline input, send button, stop control while streaming.
- **Clear chat** — destroys the conversation for this book only.
- **AI profiles** — App settings hold multiple provider profiles and the active profile. Each profile has a protocol, base URL, and selected model.
- **API keys** — `expo-secure-store` holds each profile's key. SQLite holds non-secret profile metadata. The app does not read provider credentials from `EXPO_PUBLIC_*` variables.
- **Model selection** — Settings requests models from the active profile's endpoint. The user chooses the model for that profile.

## Tools the model can call

The document model the agent addresses: an ordered chapter list; each chapter
is a flat character range `[0, charCount)` of digest text, with images
numbered from 0 within the chapter. Every coordinate is the same one the
reader uses, so quotes are "view in book"-able.

| tool | input | returns |
| --- | --- | --- |
| `read_ranges` | `{ ranges: [{ chapter, start, end }] }` | one text block per range, each capped at 12,000 chars, clamped to chapter bounds; response echoes the effective `(chapter, start, end)` per block |
| `list_images` | `{ chapter }` | the chapter's images in order: `{ index, caption?, charOffset, width, height }` — `charOffset` is the digest position of the figure |
| `get_image` | `{ chapter, index }` | the image itself, appended to the conversation as an image input part; sizes are capped before sending |

- The client runs the tool-call loop: Responses function calling, executing
each batch locally, until the model stops calling tools.
- `search_text` (literal substring search, whole book or per chapter) is a
  candidate fourth tool; deferred until the batch reader proves insufficient.

## Conversation and prompting

- One chat per book, keyed by book id (stable hash of title + author; the
  sample book for now).
- SQLite (`expo-sqlite`) table `ai_messages`:
  `id, book_id, role ('user'|'assistant'), content, context_json NULL,
  created_at`.
- The selected profile supplies the provider, endpoint, model, and API key.
- The OpenCode Responses gateway receives the `x-opencode-session` value (the chat id).

### System prompt (one message, built per book)

Sketch of the actual text — wording final at implementation:

1. **Persona** — a reading companion for this book. Answers are grounded in
   the book's text; speculation is labeled as such.
2. **Document model** — the book is an ordered list of chapters. Each chapter
   is plain text addressed as characters `[0, charCount)`. One coordinate
   system everywhere: the reading context JSON, tool results, and any
   citation the model writes all use `(chapter index, charStart, charEnd)`.
3. **Book outline** — title, author, language, then one line per chapter:
   `index · title · charCount` (about 1 KB total). This is the model's map;
   it is expected to plan `read_ranges` from it without probing.
4. **Tools** — `read_ranges` (batch; each range capped at 12,000 chars and
   clamped; the response echoes the effective range so truncation is
   visible), `list_images`, `get_image` (image arrives as a picture input
   right after the tool result).
5. **Grounding rules** — quote only from tool results or the reading
   context; never fabricate text; be **very terse** (expand only for explicit
   recaps/summaries/analysis); to point at a place, emit a position link as
   exactly `[<chapter label>](#-<chapter>-<charOffset>)` — the app renders it as
   an underlined link that opens the book there; prefer it over re-quoting
   long passages; fetch images only when the question is about them.
6. **Reading context** — the first user message of a context action carries
   a `READING CONTEXT` JSON block before the question (schema below).
   `source: "selection"` means the reader selected that passage;
   `source: "viewport"` means it is simply where they are reading. Treat it
   as position information, not as the question.
7. **Style** — answer in the user's language; concise by default; expand
   when asked to summarize or analyze.

### Reading context JSON (injected with the user turn)

`source: "selection"` (the context action):

```json
{
  "source": "selection",
  "chapter": { "index": 5, "title": "I: Down the Rabbit-Hole", "charCount": 40213 },
  "selection": { "charStart": 1204, "charEnd": 1310, "text": "…verbatim, capped at 4000 chars" },
  "window": { "charStart": 0, "charEnd": 2800, "text": "…digest text around the passage, ±1500 chars" },
  "fraction": 0.42
}
```

No book identification appears here: each book has its own chat, and that
chat's system prompt already names the book and carries the outline. The
context JSON is purely *where in the book* — nothing else.

`source: "viewport"` (AI opened with no selection): same shape minus the
`selection` object, plus `"viewport": { "charOffset": 1204 }`. If the whole
chapter is smaller than 30 KB, `window` covers the entire chapter.

The user message is then: the fenced `READING CONTEXT` block, a blank line,
and the question verbatim. The system prompt has already explained the
format, so no meta-instructions are needed per turn.

### Turn flow

1. App assembles input: system message, then replayed history, then the new
   user message with its context JSON.
2. The model may emit `function_call` items (tools). The client executes each
   batch — `read_ranges` slices the digest, `list_images` reads the chapter
   image index, `get_image` resolves the data URL and appends an image input
   part after the function output — and sends `function_call_output` items
   back. Loop, at most **12 tool rounds** per turn; beyond that the client
   forces a final answer without tools.
3. Assistant text streams to the UI via `response.output_text.delta`.
   Tool rounds show a light status ("reading chapter 3…"), not chat bubbles.
4. On completion the client persists exactly two rows for the turn: the user
   message (with `context_json`) and the assistant's final text. Tool
   transcripts are not persisted; replayed history is therefore compact and
   deterministic.

### Parser constraints on Hermes

The AI page parses model output at runtime in Hermes, which differs from Bun.
Two rules follow from bugs that took a while to find:

- **No named capture groups.** Hermes returned an incomplete `match.groups`, so
  a matched Markdown link was consumed without producing a span and its text
  disappeared. Use numbered groups and an `exec` loop.
- **No custom components or fragments inside `<Text>`.** Render spans as direct
  `<Text>` children from a plain function, and give the block `<Text>` explicit
  text styles.

Test parser changes in the app, not only with `bun test`.

### Position links back into the book

Assistant text may contain Markdown links into the book:
`[I: Down the Rabbit-Hole](#-5-517)`.
The chat renders each as underlined accent text using the link's own label. Tap →
the reader opens at that chapter and digest offset: the runtime's `setOffset`
walks the same digest coordinates, finds the character, and pages or scrolls
to it. This replaces the earlier `[chapter N, chars a–b]` citation format.

- Whole-book questions (no selection): same flow with the viewport anchor as
  context. The model never receives the whole book; it pulls text on demand
  through tools.

## File map (planned)

- `src/ai/client.ts` — Provider dispatch, Responses streaming, and provider errors.
- `src/ai/compatible-client.ts` — Chat Completions and Anthropic Messages adapters.
- `src/ai/profiles.ts` — Profile metadata, secure keys, and model discovery.
- `src/ai/digest.ts` — digest builder, window slicing, chapter image index
  (pure TS, parse5).
- `src/store/ai-store.ts` — Zustand AI session, conversation, and actions.
- `src/ai/persistence.ts` — SQLite chat and AI setting persistence.
- `src/ai/prompt.ts` — system prompt, outline + context JSON assembly.
- `src/app/ai.tsx` — the AI page.
- `src/reader/reading-runtime.ts` — selection + viewport anchor reporting.
- `src/app/index.tsx` — "Ask AI" chip; toolbar AI button navigates to `/ai`.

## Build order

1. Digest builder + window slicing + chapter image index (pure TS, tested
   under Bun against the sample book).
2. Provider clients with the tool-call loop and streaming.
3. Runtime selection + viewport anchor reporting; unit-test offsets against
   the digest builder.
4. AI page shell: chat list, composer, streaming, persistence, clear,
   citation links.
5. Selection context action + context banner.

## Status

Implemented (v1):

- `src/ai/config.ts` — Shared AI limits and reading-boundary types.
- `src/ai/profiles.ts` — Provider profiles, model discovery, and secure-key access.
- `src/ai/digest.ts` + tests — digest builder, image index, windows.
- `src/ai/prompt.ts` + tests — system prompt, reading context, user turn.
- `src/ai/client.ts` and `src/ai/compatible-client.ts` — Responses, Chat Completions, and Anthropic Messages streaming and tool loops.
- `src/store/ai-store.ts` — AI session, conversation, and reader hand-off.
- `src/ai/persistence.ts` — per-book chat and AI settings in SQLite.
- `src/reader/reading-runtime.ts` — selection and viewport reporting in
  digest coordinates (mirrors the digest walk; `digestLength()` verifies
  consistency).
- `src/app/ai.tsx` — chat page: streaming bubbles, status spinner, context
  banner, clear. `src/app/index.tsx` — "Ask AI" chip on selection and the
  toolbar AI button.
- `src/ai/markdown.ts` + `markdown-text.tsx` + tests — assistant messages
  render as markdown (headings, lists, quotes, code, emphasis, links,
  citations); user turns render a context pill (selection quote or
  position) instead of the raw READING CONTEXT JSON.
- `src/components/ai-settings-sheet.tsx` — AI appearance: text size and
  font, persisted in the settings table; defaults under `ai` in
  `src/theme/config.json`.

Known caveats:

- The sample book's illustrations are SVG; `get_image` attaches them as
  `data:image/svg+xml`, which some vision models reject. Rasterizing SVG is
  deferred until a book needs it.
- React Native's fetch cannot stream; the app uses the XHR transport there.
  Needs an on-device check of incremental `responseText`.

## Open questions

- Should `search_text` (literal substring search over the digest) be added
  alongside the batch reader?
- Is a usage meter wanted on the AI page?
