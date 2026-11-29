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
