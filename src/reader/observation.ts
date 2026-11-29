import type { LogicalLocation } from '@/library/reading-progress';

/** Atomic viewport sample emitted after the browser has finished placement. */
export interface ReaderObservation {
  location: LogicalLocation;
  viewportEnd: LogicalLocation;
  visibleEndChapter: number;
  visibleEnd: number;
  fraction: number;
}
