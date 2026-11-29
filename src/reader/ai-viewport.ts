import type { LogicalLocation, ReadingPosition } from '@/library/reading-progress';

/** Keep the viewport midpoint distinct from the spoiler-safe visible end. */
export function aiViewportContext(
  midpoint: LogicalLocation,
  visibleEnd: ReadingPosition | null,
  pendingLimit: ReadingPosition | null,
): { chapterIndex: number; charOffset: number; boundary: ReadingPosition | null } {
  const chapterIndex = pendingLimit ? Math.min(midpoint.chapterIndex, pendingLimit.chapterIndex) : midpoint.chapterIndex;
  const midpointOffset = chapterIndex === midpoint.chapterIndex && midpoint.kind === 'text' ? midpoint.charOffset : 0;
  const charOffset = pendingLimit?.chapterIndex === chapterIndex
    ? Math.min(midpointOffset, pendingLimit.charOffset) : midpointOffset;
  return { chapterIndex, charOffset, boundary: pendingLimit ?? visibleEnd };
}
