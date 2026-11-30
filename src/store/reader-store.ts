/** Native owns semantic transactions and current/prior reports; the browser owns gestures. */
import { create } from 'zustand';
import * as SQLite from 'expo-sqlite';
import type { LogicalLocation, ReadingPosition } from '@/library/reading-progress';
import { createLayoutSnapshot, pageTarget, type LayoutSnapshot } from '@/reader/layout-snapshot';
import { resolveTarget } from '@/reader/resolve-target';
import type { ReadingProgress } from '@/reader/reading-runtime';
import type { ReaderPreferences } from '@/reader/preferences';
import { defaultReaderPreferences, normalizeReaderPreferences } from '@/reader/preferences';
import {
  initialTransactionState,
  reduceTransaction,
  type Identity,
  type SemanticTarget,
  type TransactionState,
} from '@/reader/transaction';
import type { ContinuousLayoutMeasurement, LayoutMeasurement } from '@/reader/page-map';
import type { ReaderObservation } from '@/reader/observation';

export interface AiSelection {
  text: string;
  charStart: number;
  charEnd: number;
  rect: { left: number; top: number; width: number; height: number };
}
export type Destination =
  | { kind: 'page'; page: number }
  | { kind: 'scroll'; top: number; alignment?: 'top' | 'center' }
  | { kind: 'offset'; chapterIndex: number; offset: number; alignment: 'top' | 'center' }
  | { kind: 'image'; location: Extract<LogicalLocation, { kind: 'image' }> };

/** A projection of intent through a measured snapshot, never another target authority. */
export function transactionDestination(
  target: SemanticTarget,
  snapshot: LayoutSnapshot,
  mode: ReaderPreferences['readingMode'],
): Destination {
  const resolved = resolveTarget(target, mode, snapshot);
  if (resolved.mode === 'paginated') return { kind: 'page', page: resolved.page };
  const command = resolved.command;
  if (command.type === 'scroll') return { kind: 'scroll', top: command.top, alignment: command.alignment };
  if (command.type === 'page') return { kind: 'page', page: command.page };
  return command.location.kind === 'image'
    ? { kind: 'image', location: command.location }
    : {
        kind: 'offset',
        chapterIndex: command.location.chapterIndex,
        offset: command.location.charOffset,
        alignment: target.kind === 'location' ? (target.alignment ?? 'center') : 'top',
      };
}

interface ReaderState {
  transaction: TransactionState;
  /** Reports only. No entry target, resolution flag, or lifecycle lives here. */
  paging: { page: number; pages: number | null };
  priorPage: number;
  turnKey: number;
  turnDirection: 1 | -1;
  localTurn: { id: number; pending: boolean } | null;
  /** Resize-interrupted drag placement must not publish page state before acknowledgment. */
  deferPageUntilApplied: boolean;
  layoutSnapshot: LayoutSnapshot | null;
  preferences: ReaderPreferences;
  /** Settings used by the document, frozen until midpoint capture has finished. */
  appliedPreferences: ReaderPreferences;
  preferencesLoaded: boolean;
  fontReady: boolean;
  initialPositionApplied: boolean;
  chromeVisible: boolean;
  progress: ReadingProgress | null;
  location: LogicalLocation;
  locationFraction: number;
  visibleEnd: LogicalLocation | null;
  visibleEndText: ReadingPosition | null;
  pendingAiLimit: ReadingPosition | null;
  visibleChapter: number;
  /** Last semantically placed continuous target when no browser sample was available. */
  displayedTarget: SemanticTarget | null;
  aiSelection: AiSelection | null;
  begin(options: {
    chapterIndex: number;
    preferences: ReaderPreferences;
    saved: ReadingPosition | LogicalLocation | null;
  }): void;
  loadPreferences(): unknown | null;
  setPreferences(patch: Partial<ReaderPreferences>): unknown | null;
  documentStarted(): void;
  browserDocumentReady(documentId: string): void;
  capturePosition(identity: Identity, location: LogicalLocation | null): void;
  invalidateLayout(identity?: Identity, pendingDragPage?: number): void;
  acceptLayoutMeasurement(
    identity: Identity,
    measurement: LayoutMeasurement | ContinuousLayoutMeasurement,
  ): void;
  acceptPageWindow(identity: Identity, measurement: LayoutMeasurement, currentPage: number): boolean;
  acknowledgeApplied(
    identity: Identity,
    observation: ReaderObservation | null,
    progress?: Extract<ReadingProgress, { mode: 'continuous' }>,
  ): boolean;
  placementFailed(identity: Identity, progress?: Extract<ReadingProgress, { mode: 'continuous' }>): boolean;
  acceptObservation(identity: Identity, observation: ReaderObservation): boolean;
  acceptPageTurn(
    event: {
      phase: 'start' | 'settled';
      page: number;
      turnId: number;
      observation?: ReaderObservation | null;
    },
    identity: Identity,
  ): boolean;
  acceptProgress(progress: ReadingProgress, identity: Identity): void;
  reportLocation(
    location: LogicalLocation,
    fraction: number,
    identity: Identity,
    visibleEnd?: LogicalLocation,
    visibleEndText?: ReadingPosition,
  ): boolean;
  goToPage(page: number, animate?: boolean): void;
  turnPage(direction: -1 | 1, animate?: boolean): void;
  gotoChapter(chapterIndex: number, fragment?: string): void;
  gotoOffset(chapterIndex: number, offset: number, chapterStart?: boolean): void;
  gotoAnchor(name: string, chapterIndex: number): void;
  gotoImage(location: Extract<LogicalLocation, { kind: 'image' }>): void;
  crossChapterBoundary(direction: -1 | 1, identity: Identity, readableIndices: readonly number[]): boolean;
  currentChapter(): number;
  toggleChrome(): void;
  setAiSelection(selection: AiSelection | null): void;
}
function validObservation(observation: ReaderObservation): boolean {
  return (
    Number.isFinite(observation.fraction) &&
    observation.fraction >= 0 &&
    observation.fraction <= 1 &&
    Number.isSafeInteger(observation.visibleEndChapter) &&
    observation.visibleEndChapter >= 0 &&
    Number.isFinite(observation.visibleEnd) &&
    observation.visibleEnd >= 0
  );
}

function observationPatch(observation: ReaderObservation): Partial<ReaderState> | null {
  if (!validObservation(observation)) return null;
  const visibleEndText = { chapterIndex: observation.visibleEndChapter, charOffset: observation.visibleEnd };
  return {
    location: observation.location,
    locationFraction: observation.fraction,
    visibleChapter: observation.location.chapterIndex,
    visibleEnd: observation.viewportEnd,
    visibleEndText,
  };
}

function semanticTargetChapter(target: SemanticTarget, fallback: number): number {
  if (target.kind === 'location') return target.location.chapterIndex;
  if (target.kind === 'page') return fallback;
  return target.chapterIndex;
}

function safeTextLocation(chapterIndex: number, charOffset = 0): LogicalLocation {
  return { kind: 'text', chapterIndex, charOffset: Math.max(0, charOffset) };
}

function earlierLimit(
  current: ReadingPosition | null,
  candidate: ReadingPosition,
): ReadingPosition {
  if (!current || candidate.chapterIndex < current.chapterIndex
    || (candidate.chapterIndex === current.chapterIndex && candidate.charOffset < current.charOffset)) return candidate;
  return current;
}

function targetLimit(state: ReaderState, target: SemanticTarget): ReadingPosition {
  const previous: ReadingPosition =
    state.location.kind === 'text'
      ? { chapterIndex: state.location.chapterIndex, charOffset: state.location.charOffset }
      : { chapterIndex: state.location.chapterIndex, charOffset: 0 };
  let desired: ReadingPosition;
  if (target.kind === 'location') {
    desired =
      target.location.kind === 'text'
        ? { chapterIndex: target.location.chapterIndex, charOffset: target.location.charOffset }
        : { chapterIndex: target.location.chapterIndex, charOffset: 0 };
  } else if (target.kind === 'page' && state.layoutSnapshot) {
    const page =
      state.layoutSnapshot.pages[
        Math.max(0, Math.min(state.layoutSnapshot.pages.length - 1, target.page - 1))
      ];
    desired = page
      ? { chapterIndex: page.owner?.chapterIndex ?? 0, charOffset: page.owner?.offset ?? 0 }
      : previous;
  } else {
    desired = {
      chapterIndex: target.kind === 'page' ? previous.chapterIndex : target.chapterIndex,
      charOffset: 0,
    };
  }
  const targetIsEarlier =
    desired.chapterIndex < previous.chapterIndex ||
    (desired.chapterIndex === previous.chapterIndex && desired.charOffset < previous.charOffset);
  return targetIsEarlier ? desired : previous;
}

export function targetForPage(snapshot: LayoutSnapshot, pageNumber: number): SemanticTarget {
  const page = snapshot.pages[pageNumber - 1];
  if (!page) return { kind: 'chapter-start', chapterIndex: pageTarget(snapshot, pageNumber).chapter };
  const image = page.imageOccurrences[0];
  if (image)
    return {
      kind: 'location',
      location: {
        kind: 'image',
        chapterIndex: image.chapterIndex,
        image: image.identity,
        imagePosition: (image.startFraction + image.endFraction) / 2,
      },
    };
  const text = page.textRanges[0];
  if (text)
    return {
      kind: 'location',
      location: { kind: 'text', chapterIndex: text.chapterIndex, charOffset: text.startOffset },
    };
  const owner = page.owner;
  return owner
    ? {
        kind: 'location',
        location: { kind: 'text', chapterIndex: owner.chapterIndex, charOffset: owner.offset },
      }
    : { kind: 'chapter-start', chapterIndex: pageTarget(snapshot, pageNumber).chapter };
}

function pageSafeLimit(state: ReaderState, pageNumber: number): ReadingPosition | null {
  if (pageNumber >= state.paging.page || !state.layoutSnapshot) return null;
  const target = targetForPage(state.layoutSnapshot, pageNumber);
  const chapterIndex =
    target.kind === 'location'
      ? target.location.chapterIndex
      : target.kind === 'page'
        ? pageTarget(state.layoutSnapshot, pageNumber).chapter
        : target.chapterIndex;
  const charOffset =
    target.kind === 'location' && target.location.kind === 'text' ? target.location.charOffset : 0;
  return { chapterIndex, charOffset: chapterIndex < state.location.chapterIndex ? 0 : charOffset };
}

function fallbackObservation(state: ReaderState, target: SemanticTarget): ReaderObservation {
  let chapterIndex: number;
  let location: LogicalLocation | null = null;
  if (target.kind === 'location') {
    location = target.location;
    chapterIndex = target.location.chapterIndex;
  } else {
    const chapter =
      target.kind === 'page'
        ? state.layoutSnapshot?.pages[
            Math.max(0, Math.min((state.layoutSnapshot?.pages.length ?? 1) - 1, target.page - 1))
          ]?.owner?.chapterIndex
        : target.chapterIndex;
    chapterIndex = chapter ?? state.location.chapterIndex;
    const destination = state.layoutSnapshot
      ? transactionDestination(target, state.layoutSnapshot, state.appliedPreferences.readingMode)
      : null;
    const page = destination?.kind === 'page' ? state.layoutSnapshot?.pages[destination.page - 1] : undefined;
    const image = page?.imageOccurrences[0];
    const text = page?.textRanges[0];
    if (image)
      location = {
        kind: 'image',
        chapterIndex: image.chapterIndex,
        image: image.identity,
        imagePosition: (image.startFraction + image.endFraction) / 2,
      };
    else if (text) location = { kind: 'text', chapterIndex: text.chapterIndex, charOffset: text.startOffset };
    else if (page?.owner)
      location = { kind: 'text', chapterIndex: page.owner.chapterIndex, charOffset: page.owner.offset };
    else location = safeTextLocation(chapterIndex);
  }
  location ??= state.location;
  return {
    location,
    viewportEnd: safeTextLocation(chapterIndex),
    visibleEndChapter: chapterIndex,
    visibleEnd: 0,
    fraction: location.kind === 'image' ? location.imagePosition : 0,
  };
}

function sameObservation(
  state: ReaderState,
  next: {
    location: LogicalLocation;
    fraction: number;
    visibleEnd?: LogicalLocation;
    visibleEndText?: ReadingPosition;
  },
): boolean {
  return (
    JSON.stringify(state.location) === JSON.stringify(next.location) &&
    state.locationFraction === next.fraction &&
    JSON.stringify(state.visibleEnd) === JSON.stringify(next.visibleEnd ?? next.location) &&
    JSON.stringify(state.visibleEndText) === JSON.stringify(next.visibleEndText ?? null)
  );
}

function measurementSnapshot(measurement: LayoutMeasurement | ContinuousLayoutMeasurement): LayoutSnapshot {
  if ('scrollLimit' in measurement) return createLayoutSnapshot({
    pages: [], chapterStarts: [], chapterLengths: measurement.chapterLengths,
    continuousChapterStarts: measurement.chapterStarts, continuousAnchors: measurement.anchors,
    continuousScrollTop: measurement.scrollTop, continuousScrollLimit: measurement.scrollLimit,
  });
  return createLayoutSnapshot({
    pages: measurement.measuredPages ?? measurement.chapters.map((chapter, index) => ({
      owner: { chapterIndex: chapter, offset: measurement.offsets[index] ?? 0 },
      textRanges: measurement.textPages?.[index] === false ? [] : [{
        chapterIndex: chapter, startOffset: measurement.offsets[index] ?? 0,
        endOffset: measurement.chapterLengths[chapter] ?? Number.MAX_SAFE_INTEGER,
      }],
    })),
    pageChapters: measurement.chapters, pageOffsets: measurement.offsets,
    anchors: measurement.anchors, chapterStarts: measurement.chapterFirstPage,
    chapterLengths: measurement.chapterLengths,
  });
}

function validPageMeasurement(measurement: LayoutMeasurement): boolean {
  return Number.isSafeInteger(measurement.pages) && measurement.pages > 0
    && Array.isArray(measurement.chapters) && measurement.chapters.length === measurement.pages
    && Array.isArray(measurement.offsets) && measurement.offsets.length === measurement.pages
    && Array.isArray(measurement.chapterFirstPage) && Array.isArray(measurement.chapterLengths);
}

export function matchesIdentity(state: Identity, identity: Identity): boolean {
  return (
    state.documentId === identity.documentId &&
    state.layoutId === identity.layoutId &&
    state.navigationId === identity.navigationId
  );
}
let database: SQLite.SQLiteDatabase | undefined;
function preferencesDb() {
  if (!database) {
    database = SQLite.openDatabaseSync('antimony-settings.db');
    database.execSync(
      'CREATE TABLE IF NOT EXISTS reader_preferences (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)',
    );
  }
  return database;
}
const layoutKeys: (keyof ReaderPreferences)[] = [
  'readingMode',
  'pageDirection',
  'pageTransition',
  'font',
  'fontSize',
  'lineHeight',
  'margin',
  'pageVerticalMargin',
  'indentParagraphs',
  'justify',
  'hyphenate',
];
export const useReader = create<ReaderState>((set, get) => {
  function navigate(target: SemanticTarget, animate = false, direction: 1 | -1 = 1) {
    const state = get();
    const targetChapter = target.kind === 'chapter-start' || target.kind === 'chapter-boundary-start' || target.kind === 'chapter-end' || target.kind === 'anchor'
      ? target.chapterIndex
      : target.kind === 'location' ? target.location.chapterIndex : null;
    const chapterMeasured = targetChapter === null || (state.layoutSnapshot !== null && (
      state.appliedPreferences.readingMode === 'continuous'
        ? state.layoutSnapshot.continuousChapterStarts[targetChapter] != null
        : state.layoutSnapshot.chapterStarts[targetChapter] != null
    ));
    const snapshotReady =
      (state.transaction.phase === 'following' || state.transaction.phase === 'applying') &&
      state.layoutSnapshot !== null && chapterMeasured;
    const destination = snapshotReady
      ? transactionDestination(target, state.layoutSnapshot!, state.appliedPreferences.readingMode)
      : null;
    set({
      transaction: reduceTransaction(state.transaction, { type: 'navigate', target, snapshotReady }),
      appliedPreferences: state.preferences,
      localTurn: null,
      aiSelection: null,
      ...(destination?.kind === 'page'
        ? {
            paging: { ...state.paging, page: destination.page },
            priorPage: animate ? state.paging.page : destination.page,
            progress: {
              mode: 'paginated' as const,
              page: destination.page,
              pages: state.paging.pages ?? state.layoutSnapshot!.pages.length,
            },
          }
        : {}),
      pendingAiLimit: targetLimit(state, target),
      turnKey: animate ? state.turnKey + 1 : state.turnKey,
      turnDirection: direction,
    });
  }
  return {
    transaction: initialTransactionState,
    paging: { page: 1, pages: null },
    priorPage: 1,
    turnKey: 0,
    turnDirection: 1,
    localTurn: null,
    deferPageUntilApplied: false,
    layoutSnapshot: null,
    preferences: defaultReaderPreferences,
    appliedPreferences: defaultReaderPreferences,
    preferencesLoaded: false,
    fontReady: false,
    initialPositionApplied: false,
    chromeVisible: true,
    progress: null,
    location: { kind: 'text', chapterIndex: 0, charOffset: 0 },
    locationFraction: 0,
    visibleEnd: null,
    visibleEndText: null,
    pendingAiLimit: null,
    visibleChapter: 0,
    displayedTarget: null,
    aiSelection: null,
    begin({ chapterIndex, preferences, saved }) {
      const location: LogicalLocation = saved
        ? 'kind' in saved
          ? saved
          : { kind: 'text', ...saved }
        : { kind: 'text', chapterIndex, charOffset: 0 };
      set({
        transaction: reduceTransaction(get().transaction, {
          type: 'document-changed',
          documentId: '',
          target: saved ? { kind: 'location', location } : { kind: 'chapter-start', chapterIndex },
        }),
        preferences,
        appliedPreferences: preferences,
        location,
        locationFraction: 0,
        visibleEnd: null,
        visibleEndText: null,
        visibleChapter: chapterIndex,
        displayedTarget: null,
        paging: { page: 1, pages: null },
        priorPage: 1,
        localTurn: null,
        turnKey: 0,
        deferPageUntilApplied: false,
        layoutSnapshot: null,
        fontReady: false,
        initialPositionApplied: false,
        pendingAiLimit: { chapterIndex: location.chapterIndex, charOffset: 0 },
        progress: null,
        chromeVisible: true,
        aiSelection: null,
      });
    },
    loadPreferences() {
      if (get().preferencesLoaded) return null;
      try {
        const row = preferencesDb().getFirstSync<{ value: string }>(
          'SELECT value FROM reader_preferences WHERE id = 1',
        );
        let preferences = defaultReaderPreferences;
        if (row) {
          try {
            preferences = normalizeReaderPreferences(JSON.parse(row.value));
          } catch {}
        }
        set({ preferences, appliedPreferences: preferences, preferencesLoaded: true });
        return null;
      } catch (error) {
        set({ preferencesLoaded: true });
        return error;
      }
    },
    setPreferences(patch) {
      const state = get();
      const preferences = normalizeReaderPreferences({ ...state.preferences, ...patch });
      try {
        preferencesDb().runSync(
          'INSERT OR REPLACE INTO reader_preferences (id, value) VALUES (1, ?)',
          JSON.stringify(preferences),
        );
      } catch (error) {
        return error;
      }
      const changed = layoutKeys.some((key) => state.preferences[key] !== preferences[key]);
      const transaction = changed
        ? reduceTransaction(state.transaction, { type: 'layout-invalidated' })
        : state.transaction;
      set({
        preferences,
        transaction,
        ...(changed
          ? {
              localTurn: null,
              pendingAiLimit: earlierLimit(
                state.pendingAiLimit,
                targetLimit(state, state.displayedTarget ?? transaction.target
                  ?? { kind: 'location', location: state.location }),
              ),
            }
          : {}),
        ...(transaction.phase !== 'capturing' ? { appliedPreferences: preferences } : {}),
      });
      return null;
    },
    documentStarted() {
      set({ fontReady: false, localTurn: null });
    },
    browserDocumentReady(documentId) {
      const state = get();
      set({
        transaction: reduceTransaction(state.transaction, {
          type: 'document-changed',
          documentId,
          target: state.transaction.target ?? state.displayedTarget ?? { kind: 'location', location: state.location },
        }),
        appliedPreferences: state.preferences,
        layoutSnapshot: null,
        fontReady: false,
        pendingAiLimit: earlierLimit(
          state.pendingAiLimit,
          targetLimit(state, state.displayedTarget ?? state.transaction.target
            ?? { kind: 'location', location: state.location }),
        ),
      });
    },
    capturePosition(identity, location) {
      const state = get();
      const page =
        state.appliedPreferences.readingMode === 'paginated'
          ? state.layoutSnapshot?.pages[state.paging.page - 1]
          : undefined;
      const image = page?.imageOccurrences[0];
      const text = page?.textRanges[0];
      const fallback: LogicalLocation =
        state.preferences.readingMode === 'continuous'
          ? state.location
          : image
            ? {
                kind: 'image',
                chapterIndex: image.chapterIndex,
                image: image.identity,
                imagePosition: (image.startFraction + image.endFraction) / 2,
              }
            : text
              ? {
                  kind: 'text',
                  chapterIndex: text.chapterIndex,
                  charOffset: Math.floor((text.startOffset + text.endOffset) / 2),
                }
              : state.location;
      const transaction = reduceTransaction(state.transaction, {
        type: 'captured',
        ...identity,
        location: location ?? fallback,
        ...(location === null && state.displayedTarget ? { semanticTarget: state.displayedTarget } : {}),
      });
      if (transaction !== state.transaction) set({
        transaction,
        appliedPreferences: state.preferences,
        ...(location !== null ? { displayedTarget: null } : {}),
      });
    },
    invalidateLayout(identity, pendingDragPage) {
      const state = get();
      if (identity && !matchesIdentity(state.transaction, identity)) return;
      let transaction = reduceTransaction(state.transaction, { type: 'layout-invalidated' });
      if (pendingDragPage !== undefined && state.layoutSnapshot) {
        transaction = reduceTransaction(transaction, {
          type: 'navigate',
          target: targetForPage(state.layoutSnapshot, pendingDragPage),
        });
      }
      set({
        transaction,
        localTurn: null,
        deferPageUntilApplied: pendingDragPage !== undefined || state.deferPageUntilApplied,
        pendingAiLimit: earlierLimit(
          state.pendingAiLimit,
          targetLimit(state, state.displayedTarget ?? transaction.target
            ?? { kind: 'location', location: state.location }),
        ),
      });
    },
    acceptLayoutMeasurement(identity, measurement) {
      const state = get();
      const transaction = reduceTransaction(state.transaction, { type: 'measurement-ready', ...identity });
      if (transaction === state.transaction || transaction.phase !== 'applying') return;
      const continuous = 'scrollLimit' in measurement;
      if (continuous !== (state.appliedPreferences.readingMode === 'continuous')) return;
      const snapshot = measurementSnapshot(measurement);
      const destination = transactionDestination(
        transaction.target,
        snapshot,
        state.appliedPreferences.readingMode,
      );
      const paging =
        destination.kind === 'page'
          ? {
              page: state.deferPageUntilApplied ? state.paging.page : destination.page,
              pages: snapshot.pages.length,
            }
          : { page: state.paging.page, pages: null };
      set({
        transaction,
        layoutSnapshot: snapshot,
        paging,
        fontReady: true,
        ...(!state.deferPageUntilApplied && destination.kind === 'page'
          ? {
              priorPage: state.turnKey ? state.paging.page : destination.page,
              progress: { mode: 'paginated' as const, page: destination.page, pages: snapshot.pages.length },
            }
          : {}),
      });
    },
    acceptPageWindow(identity, measurement, currentPage) {
      const state = get();
      if (!matchesIdentity(state.transaction, identity) || state.transaction.phase !== 'following'
        || state.appliedPreferences.readingMode !== 'paginated' || state.localTurn?.pending
        || !validPageMeasurement(measurement)) return false;
      const snapshot = measurementSnapshot(measurement);
      if (!Number.isSafeInteger(currentPage) || currentPage < 1 || currentPage > snapshot.pages.length) return false;
      set({
        layoutSnapshot: snapshot,
        paging: { page: currentPage, pages: snapshot.pages.length },
        priorPage: currentPage,
        progress: { mode: 'paginated', page: currentPage, pages: snapshot.pages.length },
      });
      return true;
    },
    acceptObservation(identity, observation) {
      const state = get();
      if (
        !matchesIdentity(state.transaction, identity) ||
        state.transaction.phase !== 'following' ||
        state.localTurn?.pending
      )
        return false;
      const patch = observationPatch(observation);
      if (!patch) return false;
      set({ ...patch, displayedTarget: null, pendingAiLimit: null });
      return true;
    },
    acknowledgeApplied(identity, observation, progress) {
      const state = get();
      if (
        !matchesIdentity(state.transaction, identity) ||
        state.transaction.phase !== 'applying' ||
        !state.transaction.target
      )
        return false;
      const unsampledSemanticPlacement = !observation && state.displayedTarget !== null;
      const continuousWithoutObservation =
        state.appliedPreferences.readingMode === 'continuous' && !observation;
      if (!observation && !continuousWithoutObservation && !unsampledSemanticPlacement) {
        observation = fallbackObservation(state, state.transaction.target);
      }
      const transaction = reduceTransaction(state.transaction, { type: 'applied', ...identity });
      if (transaction === state.transaction) return false;
      const observed = observation ? observationPatch(observation) : {};
      if (!observed) return false;
      const destination = state.layoutSnapshot
        ? transactionDestination(
            state.transaction.target,
            state.layoutSnapshot,
            state.appliedPreferences.readingMode,
          )
        : null;
      const paging =
        destination?.kind === 'page'
          ? { page: destination.page, pages: state.layoutSnapshot!.pages.length }
          : state.paging;
      set({
        ...observed,
        ...(continuousWithoutObservation
          ? {
              visibleChapter: semanticTargetChapter(state.transaction.target, state.visibleChapter),
              displayedTarget: state.transaction.target,
            }
          : unsampledSemanticPlacement
            ? { visibleChapter: semanticTargetChapter(state.displayedTarget!, state.visibleChapter) }
            : { displayedTarget: null }),
        transaction,
        pendingAiLimit: continuousWithoutObservation || unsampledSemanticPlacement ? state.pendingAiLimit : null,
        deferPageUntilApplied: false,
        initialPositionApplied: true,
        paging,
        ...(state.appliedPreferences.readingMode === 'continuous' && progress ? { progress } : {}),
        priorPage: destination?.kind === 'page' ? destination.page : state.paging.page,
        ...(destination?.kind === 'page'
          ? {
              progress: {
                mode: 'paginated' as const,
                page: destination.page,
                pages: state.layoutSnapshot!.pages.length,
              },
            }
          : {}),
      });
      return true;
    },
    placementFailed(identity, progress) {
      const state = get();
      const transaction = reduceTransaction(state.transaction, { type: 'placement-failed', ...identity });
      if (transaction === state.transaction) return false;
      set({ transaction, initialPositionApplied: true,
        ...(state.appliedPreferences.readingMode === 'continuous' && progress ? { progress } : {}) });
      return true;
    },
    acceptPageTurn({ phase, page, turnId, observation }, identity) {
      const state = get();
      if (
        !matchesIdentity(state.transaction, identity) ||
        state.transaction.phase !== 'following' ||
        state.appliedPreferences.readingMode !== 'paginated' ||
        !state.paging.pages ||
        !Number.isSafeInteger(page) ||
        page < 1 ||
        page > state.paging.pages ||
        !Number.isSafeInteger(turnId) ||
        turnId < 1
      )
        return false;
      const previous = state.localTurn;
      if (
        previous &&
        (turnId < previous.id ||
          (turnId === previous.id &&
            (!previous.pending || phase !== 'settled' || page !== state.paging.page)))
      )
        return false;
      const settledObservation =
        phase === 'settled' ? (observation ?? fallbackObservation(state, { kind: 'page', page })) : undefined;
      const observed = settledObservation ? observationPatch(settledObservation) : {};
      if (phase === 'settled' && !observed) return false;
      const pendingAiLimit = phase === 'start' ? pageSafeLimit(state, page) : null;
      set({
        ...observed,
        paging: { ...state.paging, page },
        priorPage: phase === 'start' ? state.paging.page : page,
        aiSelection: null,
        pendingAiLimit,
        localTurn: { id: turnId, pending: phase === 'start' },
        progress: { mode: 'paginated', page, pages: state.paging.pages },
      });
      return true;
    },
    acceptProgress(progress, identity) {
      const state = get();
      if (
        matchesIdentity(state.transaction, identity) &&
        state.transaction.phase === 'following' &&
        progress.mode === state.appliedPreferences.readingMode
      )
        set({ progress });
    },
    reportLocation(location, fraction, identity, visibleEnd, visibleEndText) {
      const state = get();
      if (
        !matchesIdentity(state.transaction, identity) ||
        state.transaction.phase !== 'following' ||
        state.localTurn?.pending
      )
        return false;
      if (!state.pendingAiLimit && sameObservation(state, { location, fraction, visibleEnd, visibleEndText })) {
        if (state.displayedTarget) set({ displayedTarget: null });
        return false;
      }
      set({
        location,
        displayedTarget: null,
        locationFraction: fraction,
        visibleChapter: location.chapterIndex,
        pendingAiLimit: null,
        ...(visibleEnd ? { visibleEnd } : {}),
        ...(visibleEndText ? { visibleEndText } : {}),
      });
      return true;
    },
    goToPage(page, animate = true) {
      navigate({ kind: 'page', page }, animate);
    },
    turnPage(direction, animate = true) {
      const state = get();
      const page = state.paging.page + direction;
      if (
        state.appliedPreferences.readingMode !== 'paginated' ||
        !state.paging.pages ||
        page < 1 ||
        page > state.paging.pages
      )
        return;
      navigate({ kind: 'page', page }, animate, direction);
    },
    gotoChapter(chapterIndex, fragment) {
      navigate(
        fragment ? { kind: 'anchor', chapterIndex, name: fragment } : { kind: 'chapter-start', chapterIndex },
      );
    },
    gotoOffset(chapterIndex, offset, chapterStart = false) {
      navigate(
        chapterStart
          ? { kind: 'chapter-start', chapterIndex }
          : {
              kind: 'location',
              location: { kind: 'text', chapterIndex, charOffset: offset },
              alignment: 'top',
            },
      );
    },
    gotoAnchor(name, chapterIndex) {
      navigate({ kind: 'anchor', chapterIndex, name });
    },
    gotoImage(location) {
      navigate({ kind: 'location', location });
    },
    crossChapterBoundary(direction, identity, readableIndices) {
      const state = get();
      if (!matchesIdentity(state.transaction, identity)
        || state.transaction.phase !== 'following'
        || state.appliedPreferences.readingMode !== 'continuous'
        || state.localTurn?.pending) return false;
      const current = state.visibleChapter;
      const ordered = [...new Set(readableIndices.filter(Number.isSafeInteger))].sort((a, b) => a - b);
      const currentPosition = ordered.indexOf(current);
      if (currentPosition < 0) return false;
      const neighbor = ordered[currentPosition + direction];
      if (neighbor === undefined) return false;
      navigate(direction > 0
        ? { kind: 'chapter-boundary-start', chapterIndex: neighbor }
        : { kind: 'chapter-end', chapterIndex: neighbor });
      return true;
    },
    currentChapter() {
      const state = get();
      return state.appliedPreferences.readingMode === 'paginated' && state.layoutSnapshot
        ? pageTarget(state.layoutSnapshot, state.paging.page).chapter
        : state.visibleChapter;
    },
    toggleChrome() {
      set({ chromeVisible: !get().chromeVisible });
    },
    setAiSelection(aiSelection) {
      set({ aiSelection });
    },
  };
});
