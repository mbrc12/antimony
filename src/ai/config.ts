/**
 * Provider configuration, read from the environment.
 *
 * The default provider is the OpenCode Go gateway, which speaks the OpenAI
 * Responses API. Every provider that accepts Responses works by changing
 * these three values.
 *
 * Values live in `.env` (git-ignored). Expo inlines `EXPO_PUBLIC_*` variables
 * into the bundle at build time, so restart the dev server after editing it.
 */
export const AI_PROVIDER = {
  /** Responses endpoint: POST {baseUrl}/responses */
  baseUrl: process.env.EXPO_PUBLIC_AI_BASE_URL ?? 'https://opencode.ai/inference/go/openai/v1',
  model: process.env.EXPO_PUBLIC_AI_MODEL ?? 'deepseek-v4.1-flash',
  apiKey: process.env.EXPO_PUBLIC_AI_API_KEY ?? '',
} as const;

/** Characters returned per `read_ranges` entry. */
export const READ_RANGE_CAP = 12_000;

/** ± characters of digest context sent with a selection or viewport. */
export const CONTEXT_WINDOW_CHARS = 1_500;

/** A chapter smaller than this is sent whole instead of a window. */
export const WHOLE_CHAPTER_LIMIT = 30_000;

/** Selection text sent verbatim is capped at this many characters. */
export const SELECTION_TEXT_CAP = 4_000;

/** Tool rounds per turn before the client gives up. */
export const MAX_TOOL_ROUNDS = 12;

/** Easiest chapter/offset the agent may see (our place in the book). */
export interface ReadingBoundary {
  /** last chapter the reader has opened */
  chapterIndex: number;
  /** last digest offset the reader has reached in that chapter */
  charOffset: number;
}

/** Beyond this, the boundary is treated as "the start of the book". */
export const MAX_READING_BOUNDARY = 10_000;
