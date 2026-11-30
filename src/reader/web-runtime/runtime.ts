/**
 * Browser-side reader runtime.
 *
 * The document renders and measures pages; the host owns navigation state and
 * drives this runtime through `window.__reader`. It uses standard browser DOM
 * APIs with capability checks and runs on both iOS and Android WebViews.
 */

import { resolveGesture } from './gesture';
import { ContinuousBoundaryController } from './continuous-boundary';
import {
  cleanText,
  digestState,
  domOffset,
  walkDigest,
  DIGEST_BLOCK,
  DIGEST_SKIP,
  type DigestState,
} from './digest';
import type { ReaderObservation } from '../observation';

export type PageDirection = 'horizontal' | 'vertical';
export type PageTransition = 'instant' | 'slide' | 'fade';
export type ReadingMode = 'continuous' | 'paginated';
export type Alignment = 'top' | 'center';

export type ReadingProgress =
  | { mode: 'continuous'; fraction: number }
  | { mode: 'paginated'; page: number; pages: number };

export interface ReaderOptions {
  /** Identifies this document in every message posted to the host. */
  documentId: string;
  /** Page-turn axis, mirroring the host's stored reading flow. */
  pageDirection: PageDirection;
  /** Spine item shown before the first continuous layout. */
  initialChapter?: number;
  /** Outward drag time required to cross a continuous chapter boundary. */
  boundaryDurationMs: number;
  /** Fraction of the boundary drag completed before showing progress. */
  boundaryIndicatorDelayFraction: number;
  /** Gaps between touch updates beyond this do not count as dragging. */
  boundaryPauseMs: number;
  /** Slide page-turn duration in milliseconds. */
  slideMs: number;
  /** Crossfade page-turn duration in milliseconds. */
  crossfadeMs: number;
}

/** A rectangle in viewport coordinates, as Range and Element geometry report it. */
interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

interface TextRange {
  chapterIndex: number;
  startOffset: number;
  endOffset: number;
}

type ImageIdentity = { kind: 'id'; id: string } | { kind: 'ordinal'; ordinal: number };

interface ImageOccurrence {
  chapterIndex: number;
  identity: ImageIdentity;
  startFraction: number;
  endFraction: number;
}

/** An image occurrence bound to the page column it was measured on. */
interface PageImageOccurrence extends ImageOccurrence {
  page: number;
}

interface MeasuredPage {
  textRanges: TextRange[];
  imageOccurrences: ImageOccurrence[];
}

interface PageAnchor {
  chapterIndex: number;
  name: string;
  page: number;
}

interface ContinuousAnchor {
  chapterIndex: number;
  name: string;
  top: number;
}

interface ContinuousMeasurement {
  chapterStarts: (number | null)[];
  chapterLengths: number[];
  anchors: ContinuousAnchor[];
  scrollTop: number;
  scrollLimit: number;
}

type TextLocation = { kind: 'text'; chapterIndex: number; charOffset: number };
type ImageLocation = {
  kind: 'image';
  chapterIndex: number;
  image: ImageIdentity;
  imagePosition: number;
};
type ReaderLocation = TextLocation | ImageLocation;

interface CaretLocation {
  chapter: number;
  offset: number;
}

interface MessageRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface DigestRange {
  charStart: number;
  charEnd: number;
}

interface FlowState {
  readingMode: ReadingMode;
  pageDirection: PageDirection;
  pageTransition: PageTransition;
}

interface Appearance {
  vars: Record<string, string>;
  tintMatrix: string | null;
}

interface LayoutPreparation {
  layoutRevision: number;
  navigationRevision: number;
  flow: FlowState;
  vars: Record<string, string>;
  font: { faces: string; stack: string };
  windowChapter?: number;
}

interface ImageEntry {
  path: string;
  dataUrl: string;
}

interface ActiveMotion {
  page: number;
  localId?: number;
  dragged: boolean;
  settleOnly: boolean;
  transition?: ViewTransition;
}

interface TouchPoint {
  clientX: number;
  clientY: number;
}

interface Drag {
  identifier: number;
  x: number;
  y: number;
  lastX: number;
  lastY: number;
  page: number;
  width: number;
  delta: number;
  cross: number;
  velocity: number;
  lastAt: number;
  startedAt: number;
  dragged: boolean;
}

interface SuppressedClick {
  x: number;
  y: number;
  expires: number;
}

export type ReaderMessage =
  | { type: 'ready' }
  | { type: 'fontReady' }
  | {
      type: 'pages';
      layoutRevision: number;
      pages: number;
      chapters: number[];
      offsets: number[];
      measuredPages: MeasuredPage[];
      anchors: PageAnchor[];
      textPages: boolean[];
      chapterFirstPage: number[];
      chapterLengths: number[];
    }
  | {
      type: 'pageWindow';
      layoutRevision: number;
      pages: number;
      chapters: number[];
      offsets: number[];
      measuredPages: MeasuredPage[];
      anchors: PageAnchor[];
      textPages: boolean[];
      chapterFirstPage: number[];
      chapterLengths: number[];
      page: number;
    }
  | { type: 'continuousLayout'; layoutRevision: number; measurement: ContinuousMeasurement }
  | {
      type: 'layoutCapture';
      layoutRevision: number;
      navigationRevision: number;
      location: ReaderLocation | null;
    }
  | {
      type: 'resolutionFailed';
      commandRevision: number;
      progress: { mode: 'continuous'; fraction: number };
    }
  | { type: 'geometryChanged'; layoutRevision: number; pendingDragPage?: number }
  | { type: 'observationRequested'; requestId: number; observation: ReaderObservation | null }
  | { type: 'motionFinished'; requestId: number }
  | { type: 'chapterBoundary'; direction: -1 | 1 }
  | { type: 'progress'; progress: ReadingProgress }
  | {
      type: 'pageTurn';
      phase: 'start' | 'settled';
      page: number;
      turnId: number;
      observation?: ReaderObservation | null;
    }
  | {
      type: 'pageApplied';
      page: number;
      pages: number;
      layoutRevision: number;
      observation: ReaderObservation | null;
    }
  | {
      type: 'location';
      chapter: number;
      charOffset: number;
      visibleEnd: number;
      visibleEndChapter: number;
      fraction: number;
      location: ReaderLocation;
      viewportEnd: ReaderLocation;
      navigationRevision: number;
    }
  | {
      type: 'selection';
      text: string;
      chapter?: number;
      charStart: number;
      charEnd: number;
      rect: MessageRect | null;
    }
  | { type: 'offsetScroll'; top: number; chapter: number }
  | { type: 'imageScroll'; top: number }
  | {
      type: 'scrollApplied';
      commandRevision: number;
      layoutRevision: number;
      observation: ReaderObservation | null;
      progress: { mode: 'continuous'; fraction: number };
    }
  | { type: 'link'; href: string; chapter: number }
  | { type: 'tap'; x: number; y: number };

/** Commands the host drives on the document. */
export interface ReaderApi {
  syncNavigation(revision?: number): void;
  setAppearance(appearance: Appearance): void;
  measure(): void;
  showPage(number: number | string, animKey?: number | string, direction?: number, revision?: number): void;
  setImages(entries: ImageEntry[]): Promise<void[]>;
  markImagesUnavailable(paths: string[]): void;
  resolveImage(location: ImageLocation, revision?: number): boolean;
  resolveOffset(
    target: number | string | null,
    chapter: number | string,
    revision?: number,
    alignment?: Alignment,
  ): boolean;
  showScroll(
    top: number | string | null,
    revision?: number,
    commandRevision?: number,
    alignment?: Alignment,
  ): void;
  capturePosition(identity: { layoutRevision: number; navigationRevision: number }): void;
  requestObservation(request: { requestId: number }): void;
  finishMotion(request: { requestId: number }): void;
  prepareLayout(command: LayoutPreparation): void;
  digestLength(): number;
  selectionDigest(): DigestRange | null;
}

interface ReaderWindow extends Window {
  /** Host bridge in a WebView; absent in a plain browser. */
  ReactNativeWebView?: { postMessage(message: string): void };
  __reader?: ReaderApi;
}

/**
 * Install the reading runtime into the current document and return its command
 * surface. Safe to call once per document; a second call rebinds the global.
 */
export function installReader(options: ReaderOptions): ReaderApi {
  const host = window as ReaderWindow;
  const root = document.documentElement;
  const viewport = must(document.getElementById('reader-scroll'));
  const content = must(document.getElementById('reader-content'));
  const boundaryIndicator = document.getElementById('reader-boundary-progress');
  const boundaryArc = boundaryIndicator?.querySelector<SVGCircleElement>('.boundary-arc') ?? null;
  root.dataset.pageDirection = options.pageDirection;
  const fontSheet = must(document.getElementById('reader-font')) as HTMLStyleElement;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (n: number, low: number, high: number): number => Math.min(high, Math.max(low, n));
  const paginated = (): boolean => root.dataset.readingMode === 'paginated';
  const pageWidth = (): number => Math.max(1, viewport.getBoundingClientRect().width);
  const pageCount = (): number => Math.max(1, Math.ceil((viewport.scrollWidth - 1) / pageWidth()));
  const scrolling = (): Element => document.scrollingElement ?? root;
  const scrollLimit = (): number => Math.max(0, scrolling().scrollHeight - scrolling().clientHeight);
  // The WebView's scroll container can be taller than its visible native frame.
  // Use the same screen-clipped viewport convention as viewportOffset().
  // In continuous flow #reader-scroll grows to the whole book and its rect
  // moves as the document scrolls. The visible WebView frame does not.
  const visibleViewportMidpoint = (): number => window.innerHeight / 2;

  function must(element: HTMLElement | null): HTMLElement {
    if (!element) throw new Error('reader runtime: missing element');
    return element;
  }

  function post(message: ReaderMessage): void {
    const payload = JSON.stringify({
      navigationRevision,
      layoutRevision,
      ...message,
      documentId: options.documentId,
    });
    if (host.ReactNativeWebView) {
      host.ReactNativeWebView.postMessage(payload);
      return;
    }
    // Plain-browser transport: one document event per message, same payload.
    host.dispatchEvent(new CustomEvent('reader-message', { detail: payload }));
  }

  // ── the book's page map ───────────────────────────────────────────
  // Built once per layout revision over the whole strip. Each page records the
  // chapter it belongs to and the chapter-local digest offset of its first
  // text, which is the same coordinate the AI and saved positions use.
  let pageChapter: number[] = [];
  let pageOffset: number[] = [];
  let chapterFirstPage: number[] = [];
  let chapterLengths: number[] = [];

  function queryAll<T extends Element>(node: ParentNode, selector: string): T[] {
    return Array.from(node.querySelectorAll<T>(selector));
  }

  /** `Element.matches`, tolerated when a minimal document omits it. */
  function matchesSelector(element: Element, selector: string): boolean {
    const probe = element as Element & { matches?: (value: string) => boolean };
    return typeof probe.matches === 'function' ? probe.matches(selector) : false;
  }

  function chapterData(node: Node): string | undefined {
    return (node as HTMLElement).dataset?.chapter;
  }

  function chapterOf(node: Node | null): number {
    let current: Node | null = node;
    while (current && current !== content) {
      if (current.nodeType === 1) {
        const value = chapterData(current);
        if (value != null) return Number(value);
      }
      current = current.parentNode;
    }
    return -1;
  }

  function chapterRoot(chapter: number): HTMLElement | null {
    for (const section of queryAll<HTMLElement>(content, '[data-chapter]')) {
      if (Number(section.dataset.chapter) === Number(chapter)) return section;
    }
    return null;
  }

  let lastPageMeasurement: Omit<Extract<ReaderMessage, { type: 'pages' }>, 'type'> | null = null;

  function buildPageMap(emitMeasurement = true): void {
    root.style.setProperty('--page-width', pageWidth() + 'px');
    const pages = pageCount();
    const textRanges: TextRange[][] = Array.from({ length: pages }, () => []);
    const chapters = new Array<number>(pages).fill(-1);
    const offsets = new Array<number>(pages).fill(0);
    const hasTextOffset = new Array<boolean>(pages).fill(false);
    chapterFirstPage = [];
    const sections = queryAll<HTMLElement>(content, '[data-chapter]');
    const chapterCount = sections.reduce((count, section) => Math.max(count, Number(section.dataset.chapter) + 1), 0);
    chapterLengths = new Array<number>(chapterCount).fill(0);
    const contentLeft = viewport.getBoundingClientRect().left;
    let chapter = -1;
    let state: DigestState = digestState();

    walkSections(content);

    function walkSections(node: Node): void {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 1) {
          const value = chapterData(child);
          if (value != null) {
            chapter = Number(value);
            state = digestState();
            collect(child);
            chapterLengths[chapter] = state.length;
            continue;
          }
          walkSections(child);
        } else if (child.nodeType === 9) {
          walkSections(child);
        }
      }
    }

    function collect(node: Node): void {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          const raw = child.nodeValue ?? '';
          const value = cleanText(raw);
          if (value.trim()) {
            // Measure the whole node once to discover its columns, then binary
            // search for the first character on each column. This avoids one
            // DOM Range query per code unit on long text nodes.
            const range = document.createRange();
            range.selectNodeContents(child);
            const touchedPages = new Set<number>();
            for (const rect of Array.from(range.getClientRects())) {
              if (!rect.width && !rect.height) continue;
              touchedPages.add(
                clamp(
                  Math.floor((rect.left + viewport.scrollLeft - contentLeft) / pageWidth()),
                  0,
                  pages - 1,
                ),
              );
            }
            const nextTextIndex = (from: number): number => {
              let index = from;
              while (
                index < raw.length &&
                (raw[index] === '\u00AD' ||
                  (raw.charCodeAt(index) >= 0xdc00 && raw.charCodeAt(index) <= 0xdfff))
              )
                index++;
              return index;
            };
            const codePointLength = (index: number): number => {
              const first = raw.charCodeAt(index);
              return first >= 0xd800 &&
                first <= 0xdbff &&
                index + 1 < raw.length &&
                raw.charCodeAt(index + 1) >= 0xdc00 &&
                raw.charCodeAt(index + 1) <= 0xdfff
                ? 2
                : 1;
            };
            const pageCache = new Map<number, number | null>();
            const characterPage = (index: number): number | null => {
              const cached = pageCache.get(index);
              if (cached !== undefined) return cached;
              const end = Math.min(raw.length, index + codePointLength(index));
              range.setStart(child, index);
              range.setEnd(child, end);
              for (const rect of Array.from(range.getClientRects())) {
                if (rect.width || rect.height) {
                  const page = clamp(
                    Math.floor((rect.left + viewport.scrollLeft - contentLeft) / pageWidth()),
                    0,
                    pages - 1,
                  );
                  pageCache.set(index, page);
                  return page;
                }
              }
              pageCache.set(index, null);
              return null;
            };
            for (const page of touchedPages) {
              let low = 0;
              let high = raw.length;
              while (low < high) {
                const mid = Math.floor((low + high) / 2);
                const probe = nextTextIndex(mid);
                if (probe >= raw.length) {
                  high = mid;
                  continue;
                }
                const foundPage = characterPage(probe);
                if (foundPage == null || foundPage >= page) high = mid;
                else low = probe + codePointLength(probe);
              }
              const first = nextTextIndex(low);
              if (first >= raw.length || characterPage(first) !== page) continue;
              let endLow = first;
              let endHigh = raw.length;
              while (endLow < endHigh) {
                const mid = Math.floor((endLow + endHigh) / 2);
                const probe = nextTextIndex(mid);
                const probePage = probe >= raw.length ? null : characterPage(probe);
                if (probe >= raw.length || (probePage != null && probePage > page)) endHigh = mid;
                else endLow = probe + codePointLength(probe);
              }
              const after = Math.min(raw.length, endLow);
              textRanges[page].push({
                chapterIndex: chapter,
                startOffset: state.length + cleanText(raw.slice(0, first)).length,
                endOffset: state.length + cleanText(raw.slice(0, after)).length,
              });
              if (chapters[page] < 0) chapters[page] = chapter;
              if (!hasTextOffset[page]) {
                offsets[page] = state.length + cleanText(raw.slice(0, first)).length;
                hasTextOffset[page] = true;
              }
            }
          }
          state.add(value);
        } else if (child.nodeType === 1) {
          const tag = ((child as Element).tagName || '').toLowerCase();
          if (DIGEST_SKIP.has(tag)) continue;
          if (DIGEST_BLOCK.has(tag)) state.separate();
          collect(child);
          if (DIGEST_BLOCK.has(tag)) state.separate();
        }
      }
    }

    // A chapter may begin on a page already owned by the previous one, so its
    // first page is measured from the section element itself.
    for (const section of sections) {
      const index = Number(section.dataset.chapter);
      const rects = Array.from(section.getClientRects());
      if (!rects.length) continue;
      let left = Infinity;
      for (const rect of rects) if (rect.width || rect.height) left = Math.min(left, rect.left);
      if (!Number.isFinite(left)) continue;
      const firstPage = clamp(
        Math.floor((left + viewport.scrollLeft - contentLeft) / pageWidth()),
        0,
        pages - 1,
      );
      chapterFirstPage[index] = firstPage + 1;
      // Section geometry owns image-only and otherwise textless pages too.
      for (const rect of rects) {
        if (!rect.width && !rect.height) continue;
        const first = clamp(
          Math.floor((rect.left + viewport.scrollLeft - contentLeft) / pageWidth()),
          0,
          pages - 1,
        );
        const last = clamp(
          Math.floor((rect.right + viewport.scrollLeft - contentLeft - 1) / pageWidth()),
          first,
          pages - 1,
        );
        for (let page = first; page <= last; page++) {
          if (chapters[page] < 0) chapters[page] = index;
        }
      }
    }

    // A page with no text of its own (an illustration, a gap) inherits the
    // next page's chapter and offset so every page maps to something readable.
    for (let i = pages - 1; i >= 0; i--) {
      if (chapters[i] < 0) {
        const next = i + 1 < pages ? { chapter: chapters[i + 1], offset: offsets[i + 1] } : null;
        chapters[i] = next ? next.chapter : chapter;
        offsets[i] = next ? next.offset : chapterLengths[chapter] || 0;
      }
    }
    if (pages && chapters[0] < 0) {
      chapters[0] = 0;
      offsets[0] = 0;
    }

    // Image-only pages still need a chapter-local coordinate. Use the nearest
    // prior text position within that chapter, or the next one for leading
    // image pages. This keeps page offsets ordered for pageOfOffset lookups.
    const hasNeighborOffset = new Array<boolean>(pages).fill(false);
    let previousChapter = -1;
    let previousOffset = 0;
    for (let i = 0; i < pages; i++) {
      if (hasTextOffset[i]) {
        previousChapter = chapters[i];
        previousOffset = offsets[i];
      } else if (chapters[i] === previousChapter) {
        offsets[i] = previousOffset;
        hasNeighborOffset[i] = true;
      }
    }
    let nextChapter = -1;
    let nextOffset = 0;
    for (let i = pages - 1; i >= 0; i--) {
      if (hasTextOffset[i]) {
        nextChapter = chapters[i];
        nextOffset = offsets[i];
        continue;
      }
      if (!hasNeighborOffset[i] && chapters[i] === nextChapter) {
        offsets[i] = nextOffset;
        hasNeighborOffset[i] = true;
      }
      if (!hasNeighborOffset[i]) offsets[i] = chapterLengths[chapters[i]] || 0;
    }

    pageChapter = chapters;
    pageOffset = offsets;
    const pageAtRect = (rect: Box): number =>
      clamp(Math.floor((rect.left + viewport.scrollLeft - contentLeft) / pageWidth()), 0, pages - 1);
    const images: PageImageOccurrence[] = [];
    for (const section of queryAll<HTMLElement>(content, '[data-chapter]')) {
      const chapterIndex = Number(section.dataset.chapter);
      const chapterImages = queryAll<HTMLImageElement>(section, 'img');
      const idCounts = new Map<string, number>();
      for (const image of chapterImages)
        if (image.id) idCounts.set(image.id, (idCounts.get(image.id) || 0) + 1);
      for (let ordinal = 0; ordinal < chapterImages.length; ordinal++) {
        const image = chapterImages[ordinal];
        const identity: ImageIdentity =
          image.id && idCounts.get(image.id) === 1
            ? { kind: 'id', id: image.id }
            : { kind: 'ordinal', ordinal };
        const rects = Array.from(image.getClientRects()).filter((rect) => rect.width || rect.height);
        const totalHeight = rects.reduce((sum, rect) => sum + rect.height, 0);
        let consumedHeight = 0;
        for (const rect of rects) {
          const fragmentStart = totalHeight > 0 ? consumedHeight / totalHeight : 0;
          consumedHeight += rect.height;
          const fragmentEnd = totalHeight > 0 ? consumedHeight / totalHeight : 1;
          const first = pageAtRect(rect);
          const last = clamp(
            Math.floor((rect.right + viewport.scrollLeft - contentLeft - 1) / pageWidth()),
            first,
            pages - 1,
          );
          // A horizontal overflow fragment repeats the same vertical interval;
          // publish that interval once, on the first page, rather than counting
          // it repeatedly as progress through the image.
          images.push({
            chapterIndex,
            identity,
            startFraction: clamp(fragmentStart, 0, 1),
            endFraction: clamp(fragmentEnd, 0, 1),
            page: first + 1,
          });
          for (let page = first + 1; page <= last; page++) {
            images.push({
              chapterIndex,
              identity,
              startFraction: clamp(fragmentStart, 0, 1),
              endFraction: clamp(fragmentEnd, 0, 1),
              page: page + 1,
            });
          }
        }
      }
    }
    const anchors: PageAnchor[] = [];
    for (const section of queryAll<HTMLElement>(content, '[data-chapter]')) {
      const chapterIndex = Number(section.dataset.chapter);
      const seen = new Set<string>();
      const elements: Element[] = [
        ...(matchesSelector(section, '[id], [name]') ? [section] : []),
        ...queryAll<Element>(section, '[id], [name]'),
      ];
      for (const element of elements) {
        for (const value of [element.getAttribute('id'), element.getAttribute('name')]) {
          if (!value || seen.has(value)) continue;
          const rect = Array.from(element.getClientRects()).find(
            (candidate) => candidate.width || candidate.height,
          );
          if (!rect) continue;
          seen.add(value);
          anchors.push({ chapterIndex, name: value, page: pageAtRect(rect) + 1 });
        }
      }
    }
    const measuredPages: MeasuredPage[] = textRanges.map((ranges, page) => ({
      textRanges: ranges,
      imageOccurrences: images
        .filter((image) => image.page === page + 1)
        .map((image) => ({
          chapterIndex: image.chapterIndex,
          identity: image.identity,
          startFraction: image.startFraction,
          endFraction: image.endFraction,
        })),
    }));
    lastPageMeasurement = {
      layoutRevision, pages, chapters, offsets, measuredPages, anchors,
      textPages: hasTextOffset, chapterFirstPage, chapterLengths,
    };
    if (emitMeasurement) post({ type: 'pages', ...lastPageMeasurement });
  }

  let continuousChapterLengths: number[] | null = null;

  function measureContinuousLayout(): void {
    const sections = queryAll<HTMLElement>(content, '[data-chapter]');
    const chapterCount = sections.reduce(
      (count, section) => Math.max(count, Number(section.dataset.chapter) + 1),
      0,
    );
    const chapterStarts = new Array<number | null>(chapterCount).fill(null);
    if (!continuousChapterLengths) {
      continuousChapterLengths = new Array<number>(chapterCount).fill(0);
      for (const section of sections) {
        const digest = digestState();
        walkDigest(section, digest, (node, state) => state.add(cleanText(node.nodeValue ?? '')));
        continuousChapterLengths[Number(section.dataset.chapter)] = digest.length;
      }
    }
    const anchors: ContinuousAnchor[] = [];
    const topPadding = parseFloat(getComputedStyle(document.body).paddingTop) || 0;
    const scrollTop = scrolling().scrollTop;
    for (const section of sections) {
      if (section.hidden) continue;
      const chapterIndex = Number(section.dataset.chapter);
      const sectionRects = Array.from(section.getClientRects()).filter((rect) => rect.width || rect.height);
      const sectionRect = sectionRects[0] || section.getBoundingClientRect();
      if (sectionRect.width || sectionRect.height) {
        chapterStarts[chapterIndex] = Math.max(0, scrollTop + sectionRect.top - topPadding);
      }
      const seen = new Set<string>();
      const elements: Element[] = [
        ...(matchesSelector(section, '[id], [name]') ? [section] : []),
        ...queryAll<Element>(section, '[id], [name]'),
      ];
      for (const element of elements) {
        for (const name of [element.getAttribute('id'), element.getAttribute('name')]) {
          if (!name || seen.has(name)) continue;
          // Empty legacy named anchors can have zero dimensions but still
          // expose a valid vertical coordinate in their client rect.
          const rect = Array.from(element.getClientRects())[0];
          if (!rect || !Number.isFinite(rect.top)) continue;
          seen.add(name);
          anchors.push({ chapterIndex, name, top: Math.max(0, scrollTop + rect.top - topPadding) });
        }
      }
    }
    post({
      type: 'continuousLayout',
      layoutRevision,
      measurement: { chapterStarts, chapterLengths: continuousChapterLengths, anchors, scrollTop, scrollLimit: scrollLimit() },
    });
  }

  let fontLayoutPending = false;
  let preparationId = 0;
  let pendingContinuousPreparation: LayoutPreparation | null = null;
  function measure(): void {
    if (fontLayoutPending) return;
    measuring = true;
    if (!paginated()) {
      measureContinuousLayout();
      post({ type: 'progress', progress: continuousProgress() });
      measuring = false;
      initialMeasurementComplete = true;
      return;
    }
    buildPageMap();
    measuring = false;
    initialMeasurementComplete = true;
  }

  let fadeTimer: ReturnType<typeof setTimeout> | undefined;
  let frameId: number | null = null;
  let currentPage = 1;
  let activeWindowChapter: number | null = null;
  let rebasingWindow = false;
  let queuedTurn: { direction: -1 | 1; id: number; awaitingReflow: boolean; captureNavigation?: number } | null = null;
  let geometryCapturePending = false;
  let geometryRequestPosted = false;
  let deferredImageSets: Array<{ entries: ImageEntry[]; resolve: (value: void[]) => void }> = [];
  let pagePlaced = false;
  let hasPlacedPage = false;
  let initialMeasurementComplete = false;
  let measuring = false;
  let geometryInvalidated = false;
  let stableLocation: ReaderLocation | null = null;
  let turnId = 0;
  let activeMotion: ActiveMotion | null = null;
  const continuousBoundary = new ContinuousBoundaryController({
    durationMs: options.boundaryDurationMs,
    pauseMs: options.boundaryPauseMs,
  });
  let continuousTouchId: number | null = null;
  let pendingContinuousBoundary: -1 | 1 | null = null;

  function cancelContinuousTouch(): void {
    continuousBoundary.cancel();
    continuousTouchId = null;
    pendingContinuousBoundary = null;
    if (boundaryIndicator) boundaryIndicator.hidden = true;
  }
  let pendingDragPage: number | null = null;
  let lastAnimKey = -1;
  let navigationRevision = 0;
  let layoutRevision = 0;
  let lastPageRevision = -1;

  function acceptNavigation(revision?: number | null): boolean {
    if (revision == null) return true;
    const next = Number(revision);
    if (!Number.isSafeInteger(next) || next < navigationRevision) return false;
    navigationRevision = next;
    return true;
  }

  function invalidateMotion(): void {
    const motion = activeMotion;
    activeMotion = null;
    if (fadeTimer !== undefined) clearTimeout(fadeTimer);
    fadeTimer = undefined;
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
    try {
      motion?.transition?.skipTransition();
    } catch {
      /* The transition already ended. */
    }
    content.style.opacity = '1';
    content.style.transition = '';
  }

  function finishPage(page: number, localId?: number, settleOnly = false): void {
    viewport.scrollLeft = (page - 1) * pageWidth();
    currentPage = clamp(Math.round(viewport.scrollLeft / pageWidth()) + 1, 1, pageChapter.length || 1);
    pagePlaced = true;
    hasPlacedPage = true;
    const sampled = sampleObservation();
    if (geometryInvalidated) stableLocation = null;
    else stableLocation = sampled?.observation.location ?? null;
    reveal();
    if (localId == null) emitDeferredGeometryChanged();
    if (localId != null)
      post({
        type: 'pageTurn',
        phase: 'settled',
        page: currentPage,
        turnId: localId,
        observation: sampled?.observation ?? null,
      });
    else if (!settleOnly)
      post({
        type: 'pageApplied',
        page: currentPage,
        pages: pageChapter.length,
        layoutRevision,
        observation: sampled?.observation ?? null,
      });
    const destinationChapter = pageChapter[currentPage - 1];
    const destinationIsInWindow = queryAll<HTMLElement>(content, '[data-chapter]')
      .some((section) => Number(section.dataset.chapter) === destinationChapter
        && section.dataset.windowVisible === 'true');
    if ((localId != null || !settleOnly) && destinationIsInWindow
      && destinationChapter >= 0 && destinationChapter !== activeWindowChapter)
      rebaseChapterWindow(destinationChapter, currentPage);
    flushDeferredImageSets();
    if (localId != null) emitDeferredGeometryChanged();
    postLocation();
    flushGeometryChanged();
    if (localId == null && queuedTurn?.awaitingReflow) queuedTurn.awaitingReflow = false;
    if (localId == null) resumeQueuedTurn();
  }

  function rebaseChapterWindow(chapter: number, settledPage: number): void {
    const section = queryAll<HTMLElement>(content, '[data-chapter]')
      .find((candidate) => Number(candidate.dataset.chapter) === chapter);
    if (!section || !lastPageMeasurement) return;
    rebasingWindow = true;
    try {
      const beforeLeft = section.getBoundingClientRect().left;
      const oldChapterFirstPage = chapterFirstPage[chapter] ?? settledPage;
      const oldLocalPage = Math.max(0, settledPage - oldChapterFirstPage);
      setChapterWindow(chapter, 'paginated');
      // Force the new section order/visibility to settle before compensating.
      content.getBoundingClientRect();
      const afterLeft = section.getBoundingClientRect().left;
      viewport.scrollLeft += afterLeft - beforeLeft;
      buildPageMap(false);
      const measurement = lastPageMeasurement;
      if (!measurement) return;
      const first = measurement.chapterFirstPage[chapter] ?? 1;
      const chapterNext = measurement.chapterFirstPage
        .slice(chapter + 1).find((page) => page > 0) ?? measurement.pages + 1;
      const rebasedPage = clamp(first + oldLocalPage, first, Math.max(first, chapterNext - 1));
      currentPage = rebasedPage;
      viewport.scrollLeft = (rebasedPage - 1) * pageWidth();
      pagePlaced = true;
      hasPlacedPage = true;
      post({ type: 'pageWindow', ...measurement, page: rebasedPage });
    } finally {
      rebasingWindow = false;
    }
  }

  function completeActiveMotion(): void {
    if (!activeMotion) return;
    const { page, localId, settleOnly } = activeMotion;
    invalidateMotion();
    finishPage(page, localId, settleOnly);
  }

  function cancelForExplicitResolution(): void {
    drag = null;
    queuedTurn = null;
    geometryCapturePending = false;
    invalidateMotion();
    flushDeferredImageSets();
  }

  function renderPage(
    page: number,
    transition: string | undefined,
    localId?: number,
    dragged = false,
    settleOnly = false,
  ): void {
    const left = (page - 1) * pageWidth();
    const from = viewport.scrollLeft;
    if (transition === 'instant' || reduceMotion.matches || root.dataset.pending != null || from === left) {
      finishPage(page, localId, settleOnly);
      return;
    }
    const motion: ActiveMotion = { page, localId, dragged, settleOnly };
    activeMotion = motion;
    const finish = (): void => {
      if (activeMotion !== motion) return;
      activeMotion = null;
      content.style.transition = '';
      finishPage(page, localId, settleOnly);
    };
    // Slide motion must stay in the scroll position so touch movement and
    // post-release settling share one physical path. View Transitions only
    // provide the snapshot effect, not the continuous page movement we need.
    if (transition !== 'slide' && !dragged && typeof document.startViewTransition === 'function') {
      const running = document.startViewTransition(() => {
        if (activeMotion === motion) viewport.scrollLeft = left;
      });
      motion.transition = running;
      running.ready.catch(() => {});
      running.finished.then(finish, finish);
      return;
    }
    if (transition === 'slide') {
      const startedAt = performance.now();
      const duration = Math.max(1, options.slideMs);
      const step = (time: number): void => {
        if (activeMotion !== motion) return;
        const progress = clamp((time - startedAt) / duration, 0, 1);
        viewport.scrollLeft = from + (left - from) * (1 - Math.pow(1 - progress, 3));
        if (progress >= 1) finish();
        else frameId = requestAnimationFrame(step);
      };
      frameId = requestAnimationFrame(step);
      return;
    }
    const half = Math.round(options.crossfadeMs / 2);
    content.style.transition = 'opacity ' + half + 'ms ease-in-out';
    content.style.opacity = '0.75';
    fadeTimer = setTimeout(() => {
      if (activeMotion !== motion) return;
      viewport.scrollLeft = left;
      frameId = requestAnimationFrame(() => {
        if (activeMotion !== motion) return;
        content.style.opacity = '1';
        fadeTimer = setTimeout(finish, half);
      });
    }, half);
  }

  function showPage(
    number: number | string,
    animKey?: number | string,
    _direction?: number,
    revision?: number,
  ): void {
    const page = Math.max(1, Number(number) || 1);
    const key = Number.isFinite(Number(animKey)) ? Number(animKey) : -1;
    if (!acceptNavigation(revision)) return;
    pendingDragPage = null;
    const carryQueuedTurn = queuedTurn?.awaitingReflow === true
      && queuedTurn.captureNavigation === navigationRevision
      && (revision == null || revision === navigationRevision);
    if (!carryQueuedTurn) {
      queuedTurn = null;
      geometryCapturePending = false;
      geometryRequestPosted = false;
    }
    // A resize has invalidated the page map; the host will re-resolve this
    // target after the queued geometry notification.
    if (geometryInvalidated) return;
    const animate = lastAnimKey !== -1 && key > lastAnimKey;
    const explicit = animate || (revision != null && revision > lastPageRevision);
    if (!explicit && (drag || activeMotion)) return;
    if (revision != null) lastPageRevision = revision;
    lastAnimKey = key;
    if (carryQueuedTurn) {
      drag = null;
      invalidateMotion();
      flushDeferredImageSets();
    } else cancelForExplicitResolution();
    currentPage = page;
    renderPage(page, animate ? root.dataset.pageTransition : 'instant');
  }

  function setVars(vars: Record<string, string>): void {
    for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
  }

  // The source is rebuilt when this setting changes, so no text snapshots
  // or hyphenation state are kept in the document.
  function stripHyphens(): void {
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      node.nodeValue = (node.nodeValue ?? '').replace(/\u00AD/g, '');
    }
  }

  function setAppearance({ vars, tintMatrix }: Appearance): void {
    const apply = (): void => {
      setVars(vars);
      root.dataset.tintImages = String(tintMatrix != null);
      if (tintMatrix != null) {
        document.getElementById('reader-image-tint-matrix')?.setAttribute('values', tintMatrix);
      }
    };
    // Wipe the screen for theme changes (new page background), but not for
    // the first apply and not for tint-only changes. The class names the
    // root element only while the transition runs so page turns keep their
    // own snapshot scope.
    const previousBackground = root.style.getPropertyValue('--page-bg');
    const themeChanged =
      Boolean(previousBackground) && vars['--page-bg'] != null && vars['--page-bg'] !== previousBackground;
    if (!themeChanged || reduceMotion.matches || typeof document.startViewTransition !== 'function') {
      apply();
      return;
    }
    root.classList.add('theme-wipe');
    const transition = document.startViewTransition(apply);
    transition.ready.catch(() => {});
    transition.finished.finally(() => root.classList.remove('theme-wipe'));
  }

  let geometryFrame: number | null = null;
  let geometryDeferred = false;
  function scheduleGeometryChanged(): void {
    if ((queuedTurn || drag) && paginated()) geometryCapturePending = true;
    if (queuedTurn && geometryRequestPosted) return;
    if (measuring || !initialMeasurementComplete) return;
    if (!hasPlacedPage) {
      geometryDeferred = true;
      return;
    }
    if (drag || activeMotion || fontLayoutPending) {
      geometryDeferred = true;
      return;
    }
    if (geometryFrame !== null) return;
    geometryFrame = requestAnimationFrame(() => {
      geometryFrame = null;
      if (drag || activeMotion || fontLayoutPending) {
        geometryDeferred = true;
        return;
      }
      postGeometryChanged();
    });
  }

  function flushGeometryChanged(): void {
    if (!geometryDeferred) return;
    geometryDeferred = false;
    scheduleGeometryChanged();
  }

  function emitDeferredGeometryChanged(): void {
    if (!geometryDeferred) return;
    geometryDeferred = false;
    if (geometryFrame !== null) cancelAnimationFrame(geometryFrame);
    geometryFrame = null;
    postGeometryChanged();
  }

  function postGeometryChanged(): void {
    if (queuedTurn) geometryRequestPosted = true;
    const pending = pendingDragPage;
    pendingDragPage = null;
    post({
      type: 'geometryChanged',
      layoutRevision,
      ...(pending == null ? {} : { pendingDragPage: pending }),
    });
  }

  function reveal(): void {
    delete root.dataset.pending;
  }

  function setChapterWindow(activeChapter: number | undefined, mode: ReadingMode): number | null {
    const sections = queryAll<HTMLElement>(content, '[data-chapter]');
    const readable = sections.map((section) => Number(section.dataset.chapter));
    const requested = activeChapter ?? activeWindowChapter ?? readable[0] ?? 0;
    const position = readable.indexOf(requested);
    const active = position < 0 ? (readable[0] ?? null) : readable[position];
    const selected = mode === 'continuous'
      ? (active == null ? [] : [active])
      : position < 0 ? readable.slice(0, 2) : readable.slice(Math.max(0, position - 1), position + 2);
    const visible = new Set(selected);
    activeWindowChapter = active;
    for (const section of sections) {
      const show = visible.has(Number(section.dataset.chapter));
      section.hidden = !show;
      if (show) section.dataset.windowVisible = 'true';
      else delete section.dataset.windowVisible;
    }
    return active;
  }

  function windowChapters(activeChapter: number): Set<number> {
    const readable = queryAll<HTMLElement>(content, '[data-chapter]').map((section) => Number(section.dataset.chapter));
    const position = readable.indexOf(activeChapter);
    return new Set(position < 0 ? readable.slice(0, 2) : readable.slice(Math.max(0, position - 1), position + 2));
  }

  function chapterImagesReady(chapter: number): boolean {
    const section = queryAll<HTMLElement>(content, '[data-chapter]')
      .find((candidate) => Number(candidate.dataset.chapter) === chapter);
    return !section || queryAll<HTMLImageElement>(section, 'img')
      .every((image) => image.getAttribute('data-image-loading') !== 'true'
        && (!image.getAttribute('src') || image.complete !== false));
  }

  function resumeContinuousPreparation(): void {
    const command = pendingContinuousPreparation;
    if (!command) return;
    const chapter = command.windowChapter ?? activeWindowChapter;
    if (chapter == null || chapterImagesReady(chapter)) prepareLayout(command);
  }

  function turnReady(page: number): boolean {
    const destinationChapter = pageChapter[page - 1];
    if (destinationChapter == null || destinationChapter < 0) return false;
    const chapters = new Set<number>();
    for (const section of queryAll<HTMLElement>(content, '[data-chapter]'))
      if (section.dataset.windowVisible === 'true') chapters.add(Number(section.dataset.chapter));
    for (const chapter of windowChapters(destinationChapter)) chapters.add(chapter);
    return [...chapters].every(chapterImagesReady);
  }

  function resumeQueuedTurn(): void {
    const pending = queuedTurn;
    if (!pending || pending.awaitingReflow || geometryCapturePending || drag || activeMotion) return;
    const page = currentPage + pending.direction;
    if (page < 1 || page > pageChapter.length) {
      queuedTurn = null;
      return;
    }
    if (!turnReady(page)) return;
    queuedTurn = null;
    currentPage = page;
    post({ type: 'pageTurn', phase: 'start', page, turnId: pending.id });
    renderPage(page, root.dataset.pageTransition, pending.id);
  }

  function prepareLayout(command: LayoutPreparation): void {
    const { layoutRevision: nextLayout, navigationRevision: nextNavigation, flow, vars, font, windowChapter } = command;
    if (
      !Number.isSafeInteger(nextLayout) ||
      nextLayout < layoutRevision ||
      !Number.isSafeInteger(nextNavigation) ||
      nextNavigation < navigationRevision
    )
      return;
    cancelContinuousTouch();
    const targetChapter = windowChapter ?? activeWindowChapter;
    if (flow.readingMode === 'continuous' && targetChapter != null && !chapterImagesReady(targetChapter)) {
      pendingContinuousPreparation = command;
      return;
    }
    pendingContinuousPreparation = null;
    layoutRevision = nextLayout;
    navigationRevision = nextNavigation;
    stableLocation = null;
    geometryInvalidated = false;
    const preparation = ++preparationId;
    drag = null;
    const preserveQueuedTurn = queuedTurn?.awaitingReflow === true
      && queuedTurn.captureNavigation === nextNavigation;
    if (!preserveQueuedTurn) {
      queuedTurn = null;
      geometryCapturePending = false;
      geometryRequestPosted = false;
    }
    invalidateMotion();
    pagePlaced = false;
    root.dataset.readingMode = flow.readingMode;
    setChapterWindow(windowChapter, flow.readingMode);
    root.dataset.pageDirection = flow.pageDirection;
    root.dataset.pageTransition = flow.pageTransition;
    setVars(vars);
    fontSheet.textContent = font.faces;
    setVars({ '--font-family': font.stack });
    fontLayoutPending = true;
    flushDeferredImageSets();
    content.getBoundingClientRect();
    document.fonts.ready.then(() => {
      if (
        preparation !== preparationId ||
        nextLayout !== layoutRevision ||
        nextNavigation !== navigationRevision
      )
        return;
      fontLayoutPending = false;
      measure();
      post({ type: 'fontReady' });
      flushGeometryChanged();
    });
  }

  function capturePosition(identity: { layoutRevision: number; navigationRevision: number }): void {
    const { layoutRevision: captureLayout, navigationRevision: captureNavigation } = identity;
    if (!Number.isSafeInteger(captureLayout) || !Number.isSafeInteger(captureNavigation)
      || captureLayout < layoutRevision || captureNavigation < navigationRevision) return;
    cancelContinuousTouch();
    if (drag) endTouch(true);
    if (queuedTurn && geometryCapturePending && captureNavigation >= navigationRevision) {
      queuedTurn.awaitingReflow = true;
      queuedTurn.captureNavigation = captureNavigation;
      geometryCapturePending = false;
      geometryRequestPosted = false;
    }
    if (activeMotion) completeActiveMotion();
    const location =
      paginated() && geometryInvalidated
        ? stableLocation
        : (sampleObservation()?.observation.location ?? null);
    post({
      type: 'layoutCapture',
      layoutRevision: captureLayout,
      navigationRevision: captureNavigation,
      location,
    });
  }

  function requestObservation({ requestId }: { requestId: number }): void {
    const observation =
      drag || activeMotion || fontLayoutPending || geometryInvalidated || !pagePlaced
        ? null
        : (sampleObservation()?.observation ?? null);
    post({ type: 'observationRequested', requestId, observation });
  }

  function syncNavigation(revision?: number): void {
    const previous = navigationRevision;
    if (!acceptNavigation(revision) || previous === navigationRevision || !paginated()) return;
    queuedTurn = null;
    geometryCapturePending = false;
    geometryRequestPosted = false;
    drag = null;
    invalidateMotion();
    flushDeferredImageSets();
    pagePlaced = false;
  }

  // ── digest coordinates ─────────────────────────────────────────────
  // Mirrors src/ai/digest.ts exactly (block set, skipped tags, U+00AD
  // removal, NL-NL separators). Change both sides together.
  /** First text node at or after (container, offset); element-safe. */
  function textTarget(container: Node, offset: number): { node: Text; offset: number } | null {
    if (container.nodeType === 3) return { node: container as Text, offset };
    let node: Node | null = container.childNodes[offset] ?? container;
    while (node && node.nodeType !== 3) node = node.childNodes[0] ?? null;
    return node && node.nodeType === 3 ? { node: node as Text, offset: 0 } : null;
  }

  /** Digest offsets of a live range, or null when it holds no text. */
  function digestRange(range: Range): DigestRange | null {
    const start = textTarget(range.startContainer, range.startOffset);
    const end = textTarget(range.endContainer, range.endOffset);
    if (!start || !end) return null;
    const state = digestState();
    let charStart = -1;
    let charEnd = -1;
    const chapter = chapterOf(start.node);
    walkDigest(chapterRoot(chapter), state, (node, st) => {
      const value = cleanText(node.nodeValue ?? '');
      if (node === start.node)
        charStart = st.length + cleanText((node.nodeValue ?? '').slice(0, start.offset)).length;
      if (node === end.node)
        charEnd = st.length + cleanText((node.nodeValue ?? '').slice(0, end.offset)).length;
      st.add(value);
    });
    if (charStart < 0 || charEnd < 0 || charEnd < charStart) return null;
    return { charStart, charEnd };
  }

  let selectionTimer: ReturnType<typeof setTimeout> | undefined;
  function reportSelection(): void {
    const selection = window.getSelection();
    const range =
      selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const inside =
      range != null && content.contains(range.startContainer) && content.contains(range.endContainer);
    const digest = inside && range ? digestRange(range) : null;
    if (!range || !digest) {
      post({ type: 'selection', text: '', charStart: 0, charEnd: 0, rect: null });
      return;
    }
    const rect = range.getBoundingClientRect();
    post({
      type: 'selection',
      text: range.toString(),
      chapter: chapterOf(range.startContainer),
      charStart: digest.charStart,
      charEnd: digest.charEnd,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    });
  }
  document.addEventListener('selectionchange', () => {
    if (selectionTimer !== undefined) clearTimeout(selectionTimer);
    selectionTimer = setTimeout(reportSelection, 120);
  });

  /**
   * Caret range at a viewport point. Standards-first (`caretPositionFromPoint`)
   * with a feature-detected fallback to the legacy `caretRangeFromPoint`.
   */
  function caretRangeAt(x: number, y: number): Range | null {
    const probe = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };
    if (typeof probe.caretPositionFromPoint === 'function') {
      const position = probe.caretPositionFromPoint(x, y);
      if (!position || !position.offsetNode) return null;
      const range = document.createRange();
      range.setStart(position.offsetNode, position.offset);
      range.collapse(true);
      return range;
    }
    if (typeof probe.caretRangeFromPoint === 'function') return probe.caretRangeFromPoint(x, y);
    return null;
  }

  function canProbeCaret(): boolean {
    const probe = document as Document & {
      caretPositionFromPoint?: unknown;
      caretRangeFromPoint?: unknown;
    };
    return (
      typeof probe.caretPositionFromPoint === 'function' || typeof probe.caretRangeFromPoint === 'function'
    );
  }

  /** Paginated caret probing retains the column/page-map behavior. */
  function pageViewportOffset(fromBottom = false): CaretLocation | null {
    if (!canProbeCaret()) return null;
    const box = viewport.getBoundingClientRect();
    const left = Math.max(0, box.left);
    const right = Math.min(window.innerWidth, box.right);
    const x = (left + right) / 2;
    // #reader-scroll is auto-height in continuous mode; its vertical rect is
    // the book, not the visible native WebView frame.
    const top = 0;
    const bottom = window.innerHeight;
    if (right <= left || bottom <= top) return null;
    const middle = (top + bottom) / 2;
    const start = fromBottom ? Math.max(top, bottom - 120) : Math.max(top, middle - 60);
    const end = fromBottom ? bottom : Math.min(bottom, middle + 60);
    for (let step = 0; step <= Math.ceil((end - start) / 12); step += 1) {
      const y = fromBottom
        ? bottom - 4 - step * 12
        : middle + (step === 0 ? 0 : (step % 2 ? -1 : 1) * Math.ceil(step / 2) * 12);
      if (y < start || y >= end) continue;
      const range = caretRangeAt(x, y);
      if (!range || range.startContainer.nodeType !== 3 || !content.contains(range.startContainer)) continue;
      const target = textTarget(range.startContainer, range.startOffset);
      if (!target) continue;
      const state = digestState();
      let offset = -1;
      const chapter = chapterOf(target.node);
      walkDigest(chapterRoot(chapter), state, (node, st) => {
        const value = cleanText(node.nodeValue ?? '');
        if (offset < 0 && node === target.node)
          offset = st.length + cleanText((node.nodeValue ?? '').slice(0, target.offset)).length;
        st.add(value);
      });
      if (offset >= 0) return { offset, chapter };
    }
    return null;
  }

  /** Pick visible text by line geometry, not by caret API search order. */
  function viewportOffset(fromBottom = false): CaretLocation | null {
    if (paginated() || fromBottom) return pageViewportOffset(fromBottom);
    const box = viewport.getBoundingClientRect();
    const left = Math.max(0, box.left);
    const right = Math.min(window.innerWidth, box.right);
    const bottom = window.innerHeight;
    if (right <= left || bottom <= 0) return null;
    const x = (left + right) / 2;
    const y = fromBottom ? bottom - 1 : bottom / 2;
    const visible = (rect: DOMRect): boolean =>
      rect.width > 0 &&
      rect.height > 0 &&
      rect.right > left &&
      rect.left < right &&
      rect.bottom > 0 &&
      rect.top < bottom;
    const distance = (rect: DOMRect): number => Math.abs((rect.top + rect.bottom) / 2 - y);
    const horizontalDistance = (rect: DOMRect): number => Math.abs(clamp(x, rect.left, rect.right) - x);
    const entries: { node: Text; chapter: number; start: number; rects: DOMRect[] }[] = [];
    const entryByNode = new Map<Text, (typeof entries)[number]>();
    for (const section of queryAll<HTMLElement>(content, '[data-chapter]')) {
      const sectionRect = section.getBoundingClientRect();
      if (!visible(sectionRect)) continue;
      const state = digestState();
      walkDigest(section, state, (node, st) => {
        const value = cleanText(node.nodeValue ?? '');
        if (value.trim()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          const rects = Array.from(range.getClientRects()).filter(visible);
          if (rects.length) {
            const entry = { node, chapter: Number(section.dataset.chapter), start: st.length, rects };
            entries.push(entry);
            entryByNode.set(node, entry);
          }
        }
        st.add(value);
      });
    }
    let best: CaretLocation | null = null;
    let bestDistance = Infinity;
    let bestHorizontal = Infinity;
    const consider = (node: Text, offset: number, rects: DOMRect[]): void => {
      const entry = entryByNode.get(node);
      if (!entry) return;
      for (const rect of rects.filter(visible)) {
        const vertical = distance(rect);
        const horizontal = horizontalDistance(rect);
        if (vertical > bestDistance || (vertical === bestDistance && horizontal >= bestHorizontal)) continue;
        bestDistance = vertical;
        bestHorizontal = horizontal;
        best = {
          chapter: entry.chapter,
          offset: entry.start + cleanText((node.nodeValue ?? '').slice(0, offset)).length,
        };
      }
    };
    const characterRects = (node: Text, offset: number): DOMRect[] => {
      const raw = node.nodeValue ?? '';
      let index = Math.min(offset, raw.length - 1);
      // Use the same printable neighbor as digest-to-DOM restoration.
      while (raw[index] === '\u00AD' && index + 1 < raw.length) index++;
      while (index >= 0 && raw[index] === '\u00AD') index--;
      if (index < 0) return [];
      if (index > 0 && raw.charCodeAt(index) >= 0xdc00 && raw.charCodeAt(index) <= 0xdfff) index--;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, Math.min(raw.length, index + (raw.codePointAt(index)! > 0xffff ? 2 : 1)));
      return Array.from(range.getClientRects());
    };
    if (canProbeCaret()) {
      const points = [{ x, y }];
      const lines = entries
        .flatMap((entry) => entry.rects)
        .sort(
          (a, b) =>
            distance(a) - distance(b) ||
            horizontalDistance(a) - horizontalDistance(b) ||
            a.top - b.top ||
            a.left - b.left,
        );
      // Probe only the two closest visible lines. For each, query the point
      // nearest the viewport center and the line center to cover text wholly
      // to either side of the center line.
      for (const rect of lines.slice(0, 2)) {
        const lineLeft = Math.max(left, rect.left);
        const lineRight = Math.min(right, rect.right);
        const lineY = clamp((rect.top + rect.bottom) / 2, 0, bottom - 1);
        points.push({ x: clamp(x, lineLeft, lineRight - 0.5), y: lineY });
        points.push({ x: (lineLeft + lineRight) / 2, y: lineY });
      }
      const seen = new Set<string>();
      for (const point of points) {
        const key = `${point.x}:${point.y}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const caret = caretRangeAt(point.x, point.y);
        if (!caret || caret.startContainer.nodeType !== 3 || !content.contains(caret.startContainer))
          continue;
        const node = caret.startContainer as Text;
        consider(node, caret.startOffset, characterRects(node, caret.startOffset));
      }
      // An available API that cannot identify visible text is not permission
      // to invent a position from a section or an unrelated DOM node.
      return best;
    }
    // Geometry-only fallback: split ranges to prune offscreen fragments and
    // lines farther away than the best visible character.
    for (const entry of entries) {
      const raw = entry.node.nodeValue ?? '';
      const visit = (start: number, end: number): void => {
        if (end <= start) return;
        const range = document.createRange();
        range.setStart(entry.node, start);
        range.setEnd(entry.node, end);
        const rects = Array.from(range.getClientRects()).filter(visible);
        if (
          !rects.some(
            (rect) =>
              distance(rect) < bestDistance ||
              (distance(rect) === bestDistance && horizontalDistance(rect) < bestHorizontal),
          )
        )
          return;
        if (end - start === 1) {
          if (cleanText(raw[start]).trim()) consider(entry.node, start, rects);
          return;
        }
        const middle = Math.floor((start + end) / 2);
        visit(start, middle);
        visit(middle, end);
      };
      visit(0, raw.length);
    }
    return best;
  }

  /** Resolve a digest offset to a printable DOM code point, skipping U+00AD. */
  function printableDomOffset(value: string, offset: number): number {
    if (!value.length) return -1;
    let index = Math.min(domOffset(value, Math.max(0, offset)), value.length - 1);
    if (value[index] === '\u00AD') {
      let forward = index + 1;
      while (forward < value.length && value[forward] === '\u00AD') forward++;
      if (forward < value.length) index = forward;
      else {
        index--;
        while (index >= 0 && value[index] === '\u00AD') index--;
      }
    }
    if (index < 0) return -1;
    if (index > 0 && value.charCodeAt(index) >= 0xdc00 && value.charCodeAt(index) <= 0xdfff) index--;
    return index;
  }

  /** Return the current continuous scroll fraction using the normal report formula. */
  function continuousProgress(): { mode: 'continuous'; fraction: number } {
    const top = scrolling().scrollTop;
    const limit = scrollLimit();
    return { mode: 'continuous', fraction: limit ? clamp(top / limit, 0, 1) : 1 };
  }

  /** Report an unresolved target without claiming a successful placement. */
  function postResolutionFailed(revision?: number): void {
    // A failed initial target must reveal the document shell so it cannot stay
    // on the pending blank state. This is not a placement acknowledgment.
    pagePlaced = true;
    hasPlacedPage = true;
    reveal();
    post({
      type: 'resolutionFailed',
      commandRevision: revision ?? navigationRevision,
      progress: continuousProgress(),
    });
    postLocation();
  }

  /** Convert a digest offset into a continuous scroll coordinate. */
  function resolveOffset(
    offset: number,
    chapter: number | string,
    revision?: number,
    alignment: Alignment = 'top',
  ): boolean {
    const alignmentOffset = alignment === 'center' ? visibleViewportMidpoint() : 0;
    const topPadding = alignment === 'center' ? 0 : parseFloat(getComputedStyle(document.body).paddingTop);
    // Native state resolves paginated offsets and sends an absolute page.
    if (paginated()) return true;
    if (!acceptNavigation(revision)) return false;
    const targetChapter = Number(chapter);
    const section = chapterRoot(targetChapter);
    if (!section) {
      postResolutionFailed(revision);
      return false;
    }
    cancelForExplicitResolution();
    if (offset === 0 && alignment === 'top') {
      // Offset zero names the section start, including any opening artwork
      // before its first text node.
      const sectionRect = section.getBoundingClientRect();
      if (!(sectionRect.width || sectionRect.height)) {
        postResolutionFailed(revision);
        return false;
      }
      post({
        type: 'offsetScroll',
        top: scrolling().scrollTop + sectionRect.top - topPadding - alignmentOffset,
        chapter: targetChapter,
      });
      return true;
    }
    const state = digestState();
    // The paragraph walk fills this holder; a holder keeps the assigned values
    // readable after the callback returns.
    const probe: {
      rect: DOMRect | null;
      lastTextNode: Text | null;
      lastTextEnd: number;
      attempted: boolean;
    } = {
      rect: null,
      lastTextNode: null,
      lastTextEnd: 0,
      attempted: false,
    };
    walkDigest(section, state, (node, st) => {
      const value = cleanText(node.nodeValue ?? '');
      if (value.trim()) {
        probe.lastTextNode = node;
        probe.lastTextEnd = st.length + value.length;
      }
      if (value.trim() && !probe.attempted && offset < st.length + value.length) {
        probe.attempted = true;
        const local = Math.max(0, offset - st.length);
        try {
          const range = document.createRange();
          const nodeText = node.nodeValue ?? '';
          const index = printableDomOffset(nodeText, local);
          if (index < 0) throw new Error('no printable character at digest offset');
          range.setStart(node, index);
          range.setEnd(
            node,
            Math.min(nodeText.length, index + (nodeText.codePointAt(index)! > 0xffff ? 2 : 1)),
          );
          const candidate = range.getBoundingClientRect();
          if (candidate.height || candidate.width) probe.rect = candidate;
        } catch {
          /* Try the next text node. */
        }
      }
      st.add(value);
    });
    let rect = probe.rect as DOMRect | null;
    if (!paginated()) {
      // Saved text offsets can outlive a changed chapter. Clamp past-end
      // positions to its final text. Missing text is not section geometry.
      const lastTextNode = probe.lastTextNode as Text | null;
      if (!rect && lastTextNode && offset >= probe.lastTextEnd) {
        const tail = lastTextNode;
        try {
          const range = document.createRange();
          const tailText = tail.nodeValue ?? '';
          const index = printableDomOffset(tailText, cleanText(tailText).length - 1);
          if (index < 0) throw new Error('no printable text at chapter end');
          range.setStart(tail, index);
          range.setEnd(
            tail,
            Math.min(tailText.length, index + (tailText.codePointAt(index)! > 0xffff ? 2 : 1)),
          );
          const candidate = range.getBoundingClientRect();
          if (candidate.height || candidate.width) rect = candidate;
        } catch {
          /* No usable target geometry. */
        }
      }
      if (!rect) {
        postResolutionFailed(revision);
        return false;
      }
      const targetY = alignment === 'center' && rect.height > 0 ? rect.top + rect.height / 2 : rect.top;
      post({
        type: 'offsetScroll',
        top: scrolling().scrollTop + targetY - topPadding - alignmentOffset,
        chapter: targetChapter,
      });
    }
    // Paginated offsets are resolved by native from the page map.
    return Boolean(rect);
  }

  function resolveImage(location: ImageLocation, revision?: number): boolean {
    if (!acceptNavigation(revision) || paginated()) return false;
    const section = chapterRoot(location.chapterIndex);
    if (!section) {
      postResolutionFailed(revision);
      return false;
    }
    const images = queryAll<HTMLImageElement>(section, 'img');
    const identity = location.image;
    const image =
      identity.kind === 'id'
        ? images.find((candidate) => candidate.id === identity.id)
        : images[identity.ordinal];
    if (!image) {
      postResolutionFailed(revision);
      return false;
    }
    const rect = image.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) {
      postResolutionFailed(revision);
      return false;
    }
    const rects = Array.from(image.getClientRects()).filter(
      (fragment) => fragment.width > 0 && fragment.height > 0,
    );
    if (!rects.length) rects.push(rect);
    const totalHeight = rects.reduce((sum, fragment) => sum + fragment.height, 0);
    let targetY = clamp(location.imagePosition, 0, 1) * totalHeight;
    let fragment = rects[rects.length - 1];
    for (const candidate of rects) {
      if (targetY <= candidate.height) {
        fragment = candidate;
        break;
      }
      targetY -= candidate.height;
    }
    const top = scrolling().scrollTop + fragment.top + targetY - visibleViewportMidpoint();
    post({ type: 'imageScroll', top });
    return true;
  }

  function visibleImageLocation(atViewportEnd = false): ImageLocation | null {
    const box = viewport.getBoundingClientRect();
    const left = Math.max(0, box.left);
    const right = Math.min(window.innerWidth, box.right);
    const top = 0;
    const bottom = window.innerHeight;
    if (right <= left || bottom <= top) return null;
    const midpointX = (left + right) / 2;
    const midpointY = atViewportEnd ? Math.max(top, bottom - 1) : window.innerHeight / 2;
    for (const image of queryAll<HTMLImageElement>(content, 'img')) {
      const chapterIndex = chapterOf(image);
      if (chapterIndex < 0) continue;
      const allRects = Array.from(image.getClientRects());
      const rects = allRects.filter(
        (rect) =>
          rect.width > 0 &&
          rect.height > 0 &&
          rect.right > left &&
          rect.left < right &&
          rect.bottom > top &&
          rect.top < bottom,
      );
      const rect = rects.find(
        (candidate) =>
          candidate.left <= midpointX &&
          midpointX <= candidate.right &&
          candidate.top <= midpointY &&
          midpointY <= candidate.bottom,
      );
      if (!rect) continue;
      const root = chapterRoot(chapterIndex);
      const chapterImages = root ? queryAll<HTMLImageElement>(root, 'img') : [];
      const ids = new Map<string, number>();
      for (const candidate of chapterImages)
        if (candidate.id) ids.set(candidate.id, (ids.get(candidate.id) || 0) + 1);
      const ordinal = chapterImages.indexOf(image);
      const identity: ImageIdentity =
        image.id && ids.get(image.id) === 1 ? { kind: 'id', id: image.id } : { kind: 'ordinal', ordinal };
      const totalHeight = allRects.reduce(
        (sum, item) => sum + (item.width > 0 && item.height > 0 ? item.height : 0),
        0,
      );
      let consumedHeight = 0;
      let position = 0;
      for (const fragment of allRects) {
        if (!(fragment.width > 0 && fragment.height > 0)) continue;
        if (fragment === rect) {
          position =
            (consumedHeight + clamp(midpointY - fragment.top, 0, fragment.height)) / Math.max(1, totalHeight);
          break;
        }
        consumedHeight += fragment.height;
      }
      return { kind: 'image', chapterIndex, image: identity, imagePosition: clamp(position, 0, 1) };
    }
    return null;
  }

  /** Digest insertion point before an image, after the preceding chapter text. */
  function digestOffsetBeforeImage(location: ImageLocation): CaretLocation | null {
    const section = chapterRoot(location.chapterIndex);
    if (!section) return null;
    const images = queryAll<HTMLImageElement>(section, 'img');
    const identity = location.image;
    const image =
      identity.kind === 'id'
        ? images.find((candidate) => candidate.id === identity.id)
        : images[identity.ordinal];
    if (!image) return null;
    const state = digestState();
    const visit = (node: Node): boolean => {
      for (const child of Array.from(node.childNodes)) {
        if (child === image) return true;
        if (child.nodeType === 3) {
          state.add(cleanText(child.nodeValue ?? ''));
        } else if (child.nodeType === 1) {
          const tag = ((child as Element).tagName || '').toLowerCase();
          if (DIGEST_SKIP.has(tag)) continue;
          if (DIGEST_BLOCK.has(tag)) state.separate();
          if (visit(child)) return true;
          if (DIGEST_BLOCK.has(tag)) state.separate();
        }
      }
      return false;
    };
    visit(section);
    return { chapter: location.chapterIndex, offset: state.length };
  }

  let locationTimer: ReturnType<typeof setTimeout> | undefined;
  function locationFromPageMap(caret: CaretLocation | null): CaretLocation | null {
    const index = clamp(Math.round(viewport.scrollLeft / pageWidth()), 0, pageChapter.length - 1);
    const mapped = pageChapter.length
      ? { chapter: pageChapter[index], offset: pageOffset[index] || 0 }
      : null;
    // The page map is authoritative when the visible column has no text,
    // and prevents a caret probe from borrowing text in an adjacent section.
    return caret && (!mapped || caret.chapter === mapped.chapter) ? caret : mapped;
  }

  function sampleObservation(): {
    observation: ReaderObservation;
    chapter: number;
    charOffset: number;
  } | null {
    const caretLocation = viewportOffset();
    const imageLocation = visibleImageLocation();
    const viewportImageEnd = visibleImageLocation(true);
    const imageEndSource = viewportImageEnd ?? imageLocation;
    const sameImage = (left: ImageLocation | null, right: ImageLocation | null): boolean =>
      left != null &&
      right != null &&
      left.chapterIndex === right.chapterIndex &&
      left.image.kind === right.image.kind &&
      (left.image.kind === 'id'
        ? right.image.kind === 'id' && left.image.id === right.image.id
        : right.image.kind === 'ordinal' && left.image.ordinal === right.image.ordinal);
    const midpointImageOffset = !paginated() && imageLocation ? digestOffsetBeforeImage(imageLocation) : null;
    const imageEnd = imageEndSource
      ? sameImage(imageEndSource, imageLocation)
        ? midpointImageOffset
        : digestOffsetBeforeImage(imageEndSource)
      : null;
    const textLocation = paginated()
      ? locationFromPageMap(caretLocation)
      : (caretLocation ?? midpointImageOffset);
    if (!textLocation) return null;
    const endLocation = viewportOffset(true);
    const visibleEndChapter = endLocation?.chapter ?? imageEnd?.chapter ?? textLocation.chapter;
    const visibleEnd =
      endLocation && endLocation.chapter === textLocation.chapter
        ? Math.max(textLocation.offset, endLocation.offset)
        : (endLocation?.offset ?? imageEnd?.offset ?? textLocation.offset);
    const fraction = paginated()
      ? clamp(viewport.scrollLeft / Math.max(1, viewport.scrollWidth - pageWidth()), 0, 1)
      : clamp(scrolling().scrollTop / Math.max(1, scrollLimit()), 0, 1);
    return {
      observation: {
        location: imageLocation ?? {
          kind: 'text',
          chapterIndex: textLocation.chapter,
          charOffset: textLocation.offset,
        },
        viewportEnd: viewportImageEnd ?? {
          kind: 'text',
          chapterIndex: visibleEndChapter,
          charOffset: visibleEnd,
        },
        visibleEndChapter,
        visibleEnd,
        fraction,
      },
      chapter: textLocation.chapter,
      charOffset: textLocation.offset,
    };
  }

  function postLocation(): void {
    if (locationTimer !== undefined) clearTimeout(locationTimer);
    const locationRevision = navigationRevision;
    locationTimer = setTimeout(() => {
      if (locationRevision !== navigationRevision || (paginated() && (drag || activeMotion))) return;
      const sampled = sampleObservation();
      if (!sampled) return;
      const { observation } = sampled;
      post({
        type: 'location',
        chapter: sampled.chapter,
        charOffset: sampled.charOffset,
        visibleEnd: observation.visibleEnd,
        visibleEndChapter: observation.visibleEndChapter,
        fraction: observation.fraction,
        location: observation.location,
        viewportEnd: observation.viewportEnd,
        navigationRevision: locationRevision,
      });
    }, 250);
  }

  // ── transient paginated gesture input ───────────────────────────────
  // Touch motion stays in the document. Native receives only committed page
  // reports.
  let drag: Drag | null = null;
  const suppressedClicks: SuppressedClick[] = [];
  const dragDelay = 110;
  const touchSlop = 12;

  function updateTouch(gesture: Drag, touch: TouchPoint): void {
    if (touch.clientX === gesture.lastX && touch.clientY === gesture.lastY) return;
    const vertical = root.dataset.pageDirection === 'vertical';
    const dx = touch.clientX - gesture.x;
    const dy = touch.clientY - gesture.y;
    const delta = vertical ? dy : dx;
    const now = performance.now();
    gesture.velocity = (delta - gesture.delta) / Math.max(1, now - gesture.lastAt);
    gesture.delta = delta;
    gesture.cross = vertical ? dx : dy;
    gesture.lastAt = now;
    gesture.lastX = touch.clientX;
    gesture.lastY = touch.clientY;
  }

  function endTouch(cancelled: boolean, released?: TouchPoint): void {
    const gesture = drag;
    drag = null;
    if (!gesture) return;
    if (cancelled) {
      viewport.scrollLeft = (gesture.page - 1) * pageWidth();
      flushDeferredImageSets();
      flushGeometryChanged();
      return;
    }
    flushDeferredImageSets();
    if (released) updateTouch(gesture, released);
    const { page, suppressClick } = resolveGesture(
      gesture,
      cancelled,
      performance.now(),
      pageChapter.length,
      touchSlop,
    );
    if (suppressClick) {
      suppressedClicks.push({ x: gesture.lastX, y: gesture.lastY, expires: performance.now() + 450 });
    }
    if (page === gesture.page) {
      if (gesture.dragged && Math.abs(viewport.scrollLeft - (gesture.page - 1) * pageWidth()) > 0.5) {
        renderPage(gesture.page, 'slide', undefined, true, true);
        return;
      }
      viewport.scrollLeft = (gesture.page - 1) * pageWidth();
      flushDeferredImageSets();
      postLocation();
      flushGeometryChanged();
      return;
    }
    const direction = page > gesture.page ? 1 : -1;
    const id = ++turnId;
    if (geometryCapturePending || !turnReady(page)) {
      queuedTurn = { direction, id, awaitingReflow: false };
      currentPage = gesture.page;
      viewport.scrollLeft = (gesture.page - 1) * pageWidth();
      flushGeometryChanged();
      return;
    }
    if (!gesture.dragged) {
      currentPage = page;
      post({ type: 'pageTurn', phase: 'start', page, turnId: id });
    }
    renderPage(
      page,
      gesture.dragged ? 'slide' : root.dataset.pageTransition,
      id,
      gesture.dragged,
    );
  }

  function boundaryInput(touch: TouchPoint, touchCount: number) {
    return {
      x: touch.clientX,
      y: touch.clientY,
      scrollTop: scrolling().scrollTop,
      maxScroll: scrollLimit(),
      timeMs: performance.now(),
      touchCount,
      selecting: window.getSelection()?.isCollapsed === false,
    };
  }

  function updateContinuousBoundary(touch: TouchPoint, touchCount: number): void {
    const wasCharging = continuousBoundary.progress() != null;
    continuousBoundary.update(boundaryInput(touch, touchCount));
    const progress = continuousBoundary.progress();
    if (!progress) {
      if (wasCharging) cancelContinuousTouch();
      else if (boundaryIndicator) boundaryIndicator.hidden = true;
      return;
    }
    const chapters = queryAll<HTMLElement>(content, '[data-chapter]')
      .map((section) => Number(section.dataset.chapter));
    const index = activeWindowChapter == null ? -1 : chapters.indexOf(activeWindowChapter);
    const direction = progress.direction === 'next' ? 1 : -1;
    if (index < 0 || chapters[index + direction] == null) {
      cancelContinuousTouch();
      return;
    }
    const delay = options.boundaryIndicatorDelayFraction;
    const visible = progress.fraction >= delay;
    if (boundaryIndicator) boundaryIndicator.hidden = !visible;
    if (visible && boundaryArc) {
      const visibleFraction = (progress.fraction - delay) / (1 - delay);
      boundaryArc.style.strokeDashoffset = String(1 - visibleFraction);
    }
    if (continuousBoundary.takeCompleted()) pendingContinuousBoundary = direction;
  }

  document.addEventListener('touchstart', (event) => {
    if (paginated() || !pagePlaced || fontLayoutPending || pendingContinuousPreparation || root.dataset.pending != null)
      return;
    if (event.touches.length !== 1) {
      cancelContinuousTouch();
      return;
    }
    const touch = event.touches[0];
    continuousTouchId = touch.identifier;
    continuousBoundary.begin(boundaryInput(touch, event.touches.length));
  }, { passive: true });

  document.addEventListener('touchmove', (event) => {
    if (continuousTouchId == null) return;
    const touch = Array.from(event.touches).find((item) => item.identifier === continuousTouchId);
    if (!touch || event.touches.length !== 1) cancelContinuousTouch();
    else updateContinuousBoundary(touch, event.touches.length);
  }, { passive: true });

  document.addEventListener('touchend', (event) => {
    if (continuousTouchId == null) return;
    const released = Array.from(event.changedTouches ?? []).find((item) => item.identifier === continuousTouchId);
    if (!released) {
      if (!event.touches.length) cancelContinuousTouch();
      return;
    }
    updateContinuousBoundary(released, 1);
    const direction = pendingContinuousBoundary;
    cancelContinuousTouch();
    if (direction == null) return;
    if (event.cancelable) event.preventDefault();
    suppressedClicks.push({ x: released.clientX, y: released.clientY, expires: performance.now() + 450 });
    post({ type: 'chapterBoundary', direction });
  }, { passive: false });
  document.addEventListener('touchcancel', cancelContinuousTouch);

  document.addEventListener(
    'touchstart',
    (event) => {
      if (
        !paginated() ||
        rebasingWindow ||
        queuedTurn != null ||
        !pageChapter.length ||
        !pagePlaced ||
        fontLayoutPending ||
        geometryInvalidated ||
        root.dataset.pending != null
      )
        return;
      if (drag) endTouch(true);
      if (activeMotion) completeActiveMotion();
      if (event.touches.length !== 1 || window.getSelection()?.isCollapsed === false) return;
      const touch = event.touches[0];
      const now = performance.now();
      drag = {
        identifier: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
        lastX: touch.clientX,
        lastY: touch.clientY,
        page: currentPage,
        width: pageWidth(),
        delta: 0,
        cross: 0,
        velocity: 0,
        lastAt: now,
        startedAt: now,
        dragged: false,
      };
    },
    { passive: true },
  );

  document.addEventListener(
    'touchmove',
    (event) => {
      if (!drag) return;
      if (event.touches.length !== 1) {
        endTouch(true);
        return;
      }
      updateTouch(drag, event.touches[0]);
      const primary = Math.abs(drag.delta) >= Math.abs(drag.cross);
      if (!primary && !drag.dragged) return;
      if (event.cancelable && (drag.dragged || Math.abs(drag.delta) > touchSlop)) event.preventDefault();
      if (root.dataset.pageTransition !== 'slide') return;
      if (
        !drag.dragged &&
        Math.abs(drag.delta) > touchSlop &&
        performance.now() - drag.startedAt >= dragDelay
      )
        drag.dragged = true;
      if (drag.dragged) {
        const destination = drag.page + (drag.delta < 0 ? 1 : -1);
        if (geometryCapturePending || !turnReady(destination)) {
          viewport.scrollLeft = (drag.page - 1) * drag.width;
          return;
        }
        viewport.scrollLeft = clamp(
          (drag.page - 1) * drag.width - drag.delta,
          Math.max(0, (drag.page - 2) * drag.width),
          Math.min(viewport.scrollWidth - drag.width, drag.page * drag.width),
        );
      }
    },
    { passive: false },
  );

  document.addEventListener('touchend', (event) => {
    const gesture = drag;
    if (!gesture) return;
    const released = Array.from(event.changedTouches ?? []).find(
      (touch) => touch.identifier === gesture.identifier,
    );
    if (released || !event.touches.length) endTouch(false, released);
  });
  document.addEventListener('touchcancel', () => endTouch(true));

  function forwardClick(event: MouseEvent): void {
    const target = event.target instanceof Element ? event.target : null;
    const link = target ? target.closest('a') : null;
    if (link) {
      event.preventDefault();
      const href = link.getAttribute('href') || '';
      if (href && !href.startsWith('javascript:')) post({ type: 'link', href, chapter: chapterOf(link) });
    } else if (window.getSelection()?.isCollapsed !== false) {
      post({ type: 'tap', x: event.clientX / window.innerWidth, y: event.clientY / window.innerHeight });
    }
  }

  document.addEventListener('click', (event) => {
    while (suppressedClicks.length && suppressedClicks[0].expires < performance.now())
      suppressedClicks.shift();
    const nearRelease = (entry: SuppressedClick): boolean =>
      Math.abs(event.clientX - entry.x) < 36 &&
      Math.abs(event.clientY - entry.y) < 36 &&
      performance.now() <= entry.expires;
    const suppressionIndex = suppressedClicks.findIndex(nearRelease);
    if (suppressionIndex >= 0) {
      suppressedClicks.splice(suppressionIndex, 1);
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    forwardClick(event);
  });

  window.addEventListener(
    'scroll',
    () => {
      if (!paginated()) postLocation();
    },
    { passive: true },
  );
  window.addEventListener('resize', () => {
    cancelContinuousTouch();
    if (paginated() && hasPlacedPage) {
      const motion = activeMotion;
      const committedTarget = motion && (motion.localId != null || motion.dragged) ? motion.page : null;
      if (committedTarget != null) {
        pendingDragPage = committedTarget;
        currentPage = committedTarget;
      }
      // A live drag has not committed a target; cancel it at the old page.
      drag = null;
      if (motion) invalidateMotion();
      geometryInvalidated = true;
      if (queuedTurn) geometryCapturePending = true;
      viewport.scrollLeft = (currentPage - 1) * pageWidth();
    }
    scheduleGeometryChanged();
  });
  const imagesByPath = new Map<string, HTMLImageElement[]>();
  for (const image of Array.from(document.images)) {
    const path = image.getAttribute('data-src');
    if (path) {
      const bucket = imagesByPath.get(path);
      if (bucket) bucket.push(image);
      else imagesByPath.set(path, [image]);
    }
    image.addEventListener('load', () => {
      image.removeAttribute('data-image-loading');
      const visible = imageAffectsVisibleLayout(image);
      if (visible && !pendingContinuousPreparation) scheduleGeometryChanged();
      resumeContinuousPreparation();
      if (!visible) resumeQueuedTurn();
    });
    image.addEventListener('error', () => {
      image.removeAttribute('data-image-loading');
      const visible = imageAffectsVisibleLayout(image);
      if (visible && !pendingContinuousPreparation) scheduleGeometryChanged();
      resumeContinuousPreparation();
      if (!visible) resumeQueuedTurn();
    });
  }

  function imageAffectsVisibleLayout(image: HTMLImageElement): boolean {
    const chapter = chapterOf(image);
    if (chapter < 0) return true;
    return queryAll<HTMLElement>(content, '[data-chapter]')
      .some((section) => Number(section.dataset.chapter) === chapter && section.dataset.windowVisible === 'true');
  }

  function applyImageEntries(entries: ImageEntry[]): Promise<void[]> {
    const decode: Promise<void>[] = [];
    for (const entry of entries) {
      for (const image of imagesByPath.get(entry.path) ?? []) {
        if (image.getAttribute('src') !== entry.dataUrl) image.setAttribute('src', entry.dataUrl);
        if (typeof image.decode === 'function') decode.push(image.decode().catch(() => {}));
      }
    }
    return Promise.all(decode);
  }

  function flushDeferredImageSets(): void {
    if (drag || activeMotion || deferredImageSets.length === 0) return;
    const queued = deferredImageSets;
    deferredImageSets = [];
    for (const item of queued) applyImageEntries(item.entries).then(item.resolve);
  }

  const api: ReaderApi = {
    syncNavigation,
    setAppearance,
    measure,
    showPage,
    markImagesUnavailable(paths: string[]): void {
      for (const path of paths) {
        for (const image of imagesByPath.get(path) ?? []) image.removeAttribute('data-image-loading');
      }
      resumeContinuousPreparation();
      resumeQueuedTurn();
    },
    setImages(entries: ImageEntry[]): Promise<void[]> {
      const deferred: ImageEntry[] = [];
      const immediate: ImageEntry[] = [];
      for (const entry of entries) {
        const images = imagesByPath.get(entry.path) ?? [];
        if ((drag || activeMotion) && images.some(imageAffectsVisibleLayout)) deferred.push(entry);
        else immediate.push(entry);
      }
      const applied = applyImageEntries(immediate);
      if (!deferred.length) return applied;
      return Promise.all([
        applied,
        new Promise<void[]>((resolve) => deferredImageSets.push({ entries: deferred, resolve })),
      ]).then(([now, later]) => [...now, ...later]);
    },
    resolveImage,
    requestObservation,
    finishMotion({ requestId }): void {
      cancelContinuousTouch();
      if (queuedTurn) {
        queuedTurn = null;
        geometryCapturePending = false;
        geometryRequestPosted = false;
        viewport.scrollLeft = (currentPage - 1) * pageWidth();
      }
      if (drag) endTouch(true);
      completeActiveMotion();
      flushDeferredImageSets();
      post({ type: 'motionFinished', requestId });
    },
    resolveOffset(
      target: number | string | null,
      chapter: number | string,
      revision?: number,
      alignment?: Alignment,
    ): boolean {
      return resolveOffset(Math.max(0, Number(target) || 0), chapter, revision, alignment);
    },
    showScroll(
      top: number | string | null,
      revision?: number,
      commandRevision?: number,
      alignment?: Alignment,
    ): void {
      if (paginated() || !acceptNavigation(revision)) return;
      cancelContinuousTouch();
      const targetTop = Number(top) || 0;
      const centeredTop = alignment === 'center' ? targetTop - visibleViewportMidpoint() : targetTop;
      scrolling().scrollTop = clamp(centeredTop, 0, scrollLimit());
      pagePlaced = true;
      hasPlacedPage = true;
      const sampled = sampleObservation();
      if (geometryInvalidated) stableLocation = null;
      else stableLocation = sampled?.observation.location ?? null;
      reveal();
      emitDeferredGeometryChanged();
      if (commandRevision != null)
        post({
          type: 'scrollApplied',
          commandRevision,
          layoutRevision,
          observation: sampled?.observation ?? null,
          progress: continuousProgress(),
        });
      postLocation();
    },
    prepareLayout,
    capturePosition,
    digestLength(): number {
      const state = digestState();
      walkDigest(content, state, (node, st) => st.add(cleanText(node.nodeValue ?? '')));
      return state.length;
    },
    selectionDigest(): DigestRange | null {
      const selection = window.getSelection();
      const range =
        selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      return range && content.contains(range.startContainer) ? digestRange(range) : null;
    },
  };
  host.__reader = api;
  if (root.dataset.hyphenate === 'false') stripHyphens();
  setChapterWindow(options.initialChapter, paginated() ? 'paginated' : 'continuous');
  // Force initial style/layout with the embedded font faces before awaiting the
  // font set; this makes fonts.ready cover the face used for the first map.
  content.getBoundingClientRect();
  document.fonts.ready.then(() => {
    content.getBoundingClientRect();
    post({ type: 'ready' });
  });
  return api;
}
