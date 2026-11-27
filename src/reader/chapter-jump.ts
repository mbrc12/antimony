/** A character jump belongs to one chapter, never to later chapter loads. */
export interface ChapterOffsetJump {
  chapterIndex: number;
  offset: number;
  bump: number;
}

export function jumpForChapter(jump: ChapterOffsetJump | null, chapterIndex: number): ChapterOffsetJump | null {
  return jump?.chapterIndex === chapterIndex ? jump : null;
}
