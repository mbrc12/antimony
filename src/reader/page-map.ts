/**
 * Raw whole-book layout measurement received from the WebView.
 * The store immediately converts this transport shape into LayoutSnapshot;
 * navigation code must use that snapshot, never retain this message separately.
 */
import type { LayoutAnchorInput, LayoutPageInput } from './layout-snapshot';

export interface LayoutMeasurement {
  pages: number;
  chapters: number[];
  offsets: number[];
  textPages?: boolean[];
  chapterFirstPage: number[];
  chapterLengths: number[];
  measuredPages?: LayoutPageInput[];
  anchors?: LayoutAnchorInput[];
}

export interface ContinuousAnchorInput {
  chapterIndex: number;
  /** HTML id or legacy name, scoped to its spine chapter. */
  name: string;
  /** Absolute document scroll coordinate, after the reader's top inset. */
  top: number;
}

/** One authoritative continuous-flow layout snapshot from the WebView. */
export interface ContinuousLayoutMeasurement {
  chapterStarts: (number | null)[];
  chapterLengths: number[];
  anchors: ContinuousAnchorInput[];
  scrollTop: number;
  scrollLimit: number;
}
