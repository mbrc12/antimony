import type { LogicalLocation } from '../library/reading-progress';
import type { SemanticTarget } from './transaction';
import {
  continuousAnchorTop,
  continuousChapterStart,
  continuousChapterMeasured,
  pageOfAnchor,
  pageOfChapterStart,
  pageOfImageLocation,
  pageOfTextLocation,
  pageOfTextOffset,
  type LayoutSnapshot,
} from './layout-snapshot';

export type ReadingMode = 'paginated' | 'continuous';

/** Commands for the browser bridge; location commands retain semantic identity. */
export type BrowserTargetCommand =
  | { type: 'scroll'; top: number; alignment: 'top' | 'center' }
  | { type: 'location'; location: LogicalLocation }
  | { type: 'page'; page: number };

export type ResolvedTarget =
  | { mode: 'paginated'; page: number; matched: boolean }
  | { mode: 'continuous'; command: BrowserTargetCommand; matched: boolean };

/**
 * Resolve only the supplied target. Missing measured targets use their own
 * chapter-start fallback; this function never consults saved/current location.
 */
export function resolveTarget(
  target: SemanticTarget,
  mode: ReadingMode,
  snapshot: LayoutSnapshot,
): ResolvedTarget {
  if (mode === 'continuous') {
    const command = resolveContinuous(target, snapshot);
    return { mode, command: command.command, matched: command.matched };
  }
  const result = resolvePage(target, snapshot);
  return { mode, page: result.page, matched: result.matched };
}

function resolvePage(target: SemanticTarget, snapshot: LayoutSnapshot): { page: number; matched: boolean } {
  if (target.kind === 'page') {
    return { page: clampPage(target.page, snapshot.pages.length), matched: snapshot.pages.length > 0 };
  }
  if (target.kind === 'chapter-end') {
    const page = snapshot.pages.reduce(
      (last, entry) => entry.owner?.chapterIndex === target.chapterIndex ? entry.page : last,
      0,
    );
    return page === 0
      ? { page: 1, matched: false }
      : { page: clampPage(page, snapshot.pages.length), matched: true };
  }
  if (target.kind === 'chapter-start' || target.kind === 'chapter-boundary-start') {
    const page = pageOfChapterStart(snapshot, target.chapterIndex);
    return page === null
      ? { page: 1, matched: false }
      : { page: clampPage(page, snapshot.pages.length), matched: true };
  }
  if (target.kind === 'anchor') {
    const anchorPage = pageOfAnchor(snapshot, target.chapterIndex, target.name);
    if (anchorPage !== null) return { page: clampPage(anchorPage, snapshot.pages.length), matched: true };
    const fallback = pageOfChapterStart(snapshot, target.chapterIndex);
    return fallback === null
      ? { page: 1, matched: false }
      : { page: clampPage(fallback, snapshot.pages.length), matched: false };
  }
  const page = target.location.kind === 'text'
    ? pageOfTextLocation(snapshot, target.location)
    : pageOfImageLocation(snapshot, target.location);
  if (page !== null) return { page: clampPage(page, snapshot.pages.length), matched: true };
  if (target.location.kind === 'text' && snapshot.pages.some((entry) => entry.owner?.chapterIndex === target.location.chapterIndex)) {
    return { page: pageOfTextOffset(snapshot, target.location.chapterIndex, target.location.charOffset), matched: false };
  }
  const fallback = pageOfChapterStart(snapshot, target.location.chapterIndex);
  return fallback === null
    ? { page: 1, matched: false }
    : { page: clampPage(fallback, snapshot.pages.length), matched: false };
}

function resolveContinuous(
  target: SemanticTarget,
  snapshot: LayoutSnapshot,
): { command: BrowserTargetCommand; matched: boolean } {
  if (target.kind === 'page') return { command: { type: 'page', page: Math.max(1, Math.floor(target.page)) }, matched: true };
  if (target.kind === 'location') return { command: { type: 'location', location: target.location }, matched: true };
  if (target.kind === 'chapter-start' || target.kind === 'chapter-boundary-start') {
    const top = continuousChapterStart(snapshot, target.chapterIndex);
    return top === null
      ? { command: chapterFallback(target.chapterIndex), matched: false }
      : { command: { type: 'scroll', top, alignment: target.kind === 'chapter-start' ? 'center' : 'top' }, matched: true };
  }
  if (target.kind === 'chapter-end') {
    const limit = snapshot.continuousScrollLimit;
    return continuousChapterMeasured(snapshot, target.chapterIndex) && limit !== null
      ? { command: { type: 'scroll', top: limit, alignment: 'top' }, matched: true }
      : { command: chapterFallback(target.chapterIndex), matched: false };
  }
  const top = continuousAnchorTop(snapshot, target.chapterIndex, target.name);
  if (top !== null) return { command: { type: 'scroll', top, alignment: 'center' }, matched: true };
  const chapterTop = continuousChapterStart(snapshot, target.chapterIndex);
  return chapterTop === null
    ? { command: chapterFallback(target.chapterIndex), matched: false }
    : { command: { type: 'scroll', top: chapterTop, alignment: 'center' }, matched: false };
}

function chapterFallback(chapterIndex: number): BrowserTargetCommand {
  const location: LogicalLocation = { kind: 'text', chapterIndex, charOffset: 0 };
  return { type: 'location', location };
}

function clampPage(page: number, pageCount: number): number {
  if (pageCount <= 0) return 1;
  if (!Number.isFinite(page)) return 1;
  return Math.min(pageCount, Math.max(1, Math.floor(page)));
}
