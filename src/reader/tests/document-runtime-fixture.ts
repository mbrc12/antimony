import { runInNewContext } from 'node:vm';
import { readingRuntime } from '../../../scripts/reader-browser-test';

type Message = {
  type: string;
  commandRevision?: number;
  documentId?: string;
  pendingDragPage?: number;
  requestId?: number;
  observation?: {
    location: {
      kind: 'text' | 'image';
      chapterIndex: number;
      charOffset?: number;
      image?: { kind: string; id?: string; ordinal?: number };
      imagePosition?: number;
    };
    viewportEnd: {
      kind: 'text' | 'image';
      chapterIndex: number;
      charOffset?: number;
      image?: { kind: string; id?: string; ordinal?: number };
      imagePosition?: number;
    };
    visibleEndChapter: number;
    visibleEnd: number;
    fraction: number;
  } | null;
  phase?: 'start' | 'settled';
  turnId?: number;
  cancelled?: boolean;
  displacement?: number;
  crossDisplacement?: number;
  width?: number;
  velocity?: number;
  velocityAgeMs?: number;
  href?: string;
  navigationRevision?: number;
  layoutRevision?: number;
  pages?: number;
  page?: number;
  top?: number;
  chapters?: number[];
  offsets?: number[];
  measuredPages?: {
    textRanges: { chapterIndex: number; startOffset: number; endOffset: number }[];
    imageOccurrences: {
      chapterIndex: number;
      identity: { kind: string; id?: string; ordinal?: number };
      startFraction: number;
      endFraction: number;
    }[];
  }[];
  anchors?: { chapterIndex: number; name: string; page: number }[];
  chapterFirstPage?: number[];
  textPages?: boolean[];
  chapter?: number;
  charOffset?: number;
  visibleEnd?: number;
  visibleEndChapter?: number;
  location?: {
    kind: string;
    chapterIndex: number;
    charOffset?: number;
    imagePosition?: number;
    image?: { kind: string; id?: string; ordinal?: number };
  };
  viewportEnd?: {
    kind: string;
    chapterIndex: number;
    charOffset?: number;
    imagePosition?: number;
    image?: { kind: string; id?: string; ordinal?: number };
  };
  progress?: { mode: string; fraction?: number };
  paths?: string[];
  measurement?: {
    chapterStarts: (number | null)[];
    chapterLengths: number[];
    anchors: { chapterIndex: number; name: string; top: number }[];
    scrollTop: number;
    scrollLimit: number;
  };
};

/** A minimal DOM for testing the document's stateless measurement and commands. */
export function documentRuntime(
  mode: 'paginated' | 'continuous',
  transition: 'instant' | 'fade' | 'slide' = 'slide',
  direction: 'horizontal' | 'vertical' = 'horizontal',
  deferTimers = false,
  fontReady?: (callback: () => void) => void,
  autoStart = true,
  documentId = 'test-document',
) {
  let width = 377.28125;
  let scrollWidth = 10941;
  let visibleHeight = 700;
  let screenHeight = 700;
  let viewportTop = 0;
  let paddingTop = 0;
  let textRectTop = 850;
  let textRectHeight = 20;
  type TextBox = { left: number; right: number; top: number; bottom: number; width: number; height: number };
  let textGeometry: ((node: unknown, start: number, end: number) => TextBox[]) | undefined;
  let position = 0;
  let caretNode: unknown = null;
  let caretOffset = 0;
  let endCaretNode: unknown = null;
  let endCaretOffset = 0;
  const caretPoints: { x: number; y: number }[] = [];
  const viewport = {
    get scrollWidth() {
      return scrollWidth;
    },
    get clientHeight() {
      return visibleHeight;
    },
    getBoundingClientRect: () => ({
      width,
      left: 0,
      right: width,
      top: viewportTop,
      bottom: viewportTop + visibleHeight,
    }),
    get scrollLeft() {
      return position;
    },
    set scrollLeft(value: number) {
      position = Math.max(0, Math.min(value, scrollWidth - width));
    },
  };
  const scroller = { scrollTop: 0, scrollHeight: 1900, clientHeight: 700 };
  const vars = new Map<string, string>();
  const messages: Message[] = [];
  let rangeQueries = 0;
  const measuredTextNodes: unknown[] = [];
  let now = 0;
  let reducedMotion = false;
  let nextFrame = 0;
  let nextTimer = 0;
  const timers = new Map<number, { callback: () => void; delay: number }>();
  const frames = new Map<number, (time: number) => void>();
  const root = {
    dataset: { readingMode: mode, pageDirection: direction, pageTransition: transition, startAt: 'end' },
    style: { setProperty: (key: string, value: string) => vars.set(key, value) },
  };
  const window = Object.assign(new EventTarget(), {
    matchMedia: () => ({
      get matches() {
        return reducedMotion;
      },
    }),
    innerWidth: 377,
    getSelection: () => null,
    ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) },
  }) as unknown as EventTarget & {
    __reader: {
      showPage: (page: number, animKey?: number, direction?: number, revision?: number) => void;
      showScroll: (top: number, revision?: number, commandRevision?: number, alignment?: 'center') => void;
      syncNavigation: (revision: number) => void;
      prepareLayout: (command: {
        layoutRevision: number;
        navigationRevision: number;
        flow: {
          readingMode: 'continuous' | 'paginated';
          pageDirection: 'horizontal' | 'vertical';
          pageTransition: 'instant' | 'slide' | 'fade';
        };
        vars: Record<string, string>;
        font: { faces: string; stack: string };
      }) => void;
      capturePosition: (identity: { layoutRevision: number; navigationRevision: number }) => void;
      requestObservation: (request: { requestId: number }) => void;
      finishMotion: (request: { requestId: number }) => void;
      measure: () => void;
      resolveOffset: (
        offset: number,
        chapter: number,
        revision?: number,
        alignment?: 'top' | 'center',
      ) => boolean;
      markImagesUnavailable: (paths: string[]) => void;
      setImages: (entries: { path: string; dataUrl: string }[]) => Promise<void[]>;
      resolveImage: (
        location: {
          kind: 'image';
          chapterIndex: number;
          image: { kind: 'id'; id: string } | { kind: 'ordinal'; ordinal: number };
          imagePosition: number;
        },
        revision?: number,
      ) => boolean;
    };
  };
  Object.defineProperty(window, 'innerHeight', { get: () => screenHeight });
  // Text positions are modeled per character so tests can cover a node that
  // spans pages, as browser Range geometry does in the actual reader.
  let characterPage = (index: number) => Math.floor(index / 40);
  let laterChapterPage = 2;
  let imageChapterPage = 3;
  const chapterImages: unknown[][] = [[], [], []];
  const chapterAnchors: unknown[][] = [[], [], []];
  let chapterRects = [{ left: 0, right: 754, width: 754, top: 0, bottom: 700, height: 700 }];
  const text = {
    nodeType: 3,
    nodeValue: 'x'.repeat(39) + '\u00AD' + 'x'.repeat(40),
    parentNode: null as unknown,
  };
  const paragraph = { nodeType: 1, tagName: 'P', childNodes: [text], parentNode: null as unknown };
  const text2 = { nodeType: 3, nodeValue: 'y'.repeat(40), parentNode: null as unknown };
  const paragraph2 = { nodeType: 1, tagName: 'P', childNodes: [text2], parentNode: null as unknown };
  const sectionBounds = [
    { left: 0, right: 754, width: 754, top: 0, bottom: 700, height: 700 },
    { left: 754, right: 1131, width: 377, top: 800, bottom: 900, height: 100 },
    { left: 1131, right: 1508, width: 377, top: 1100, bottom: 1500, height: 400 },
  ];
  const section = {
    nodeType: 1,
    tagName: 'SECTION',
    dataset: { chapter: '0' },
    childNodes: [paragraph] as unknown[],
    getClientRects: () => (root.dataset.readingMode === 'continuous' ? [sectionBounds[0]] : chapterRects),
    querySelectorAll: (selector: string) => (selector === 'img' ? chapterImages[0] : chapterAnchors[0]),
    getBoundingClientRect: () => sectionBounds[0],
    parentNode: null as unknown,
  };
  const section2 = {
    nodeType: 1,
    tagName: 'SECTION',
    dataset: { chapter: '1' },
    childNodes: [paragraph2] as unknown[],
    getClientRects: () =>
      root.dataset.readingMode === 'continuous'
        ? [sectionBounds[1]]
        : [
            {
              left: laterChapterPage * width,
              right: (laterChapterPage + 1) * width,
              width,
              top: 0,
              bottom: 700,
              height: 700,
            },
          ],
    querySelectorAll: (selector: string) => (selector === 'img' ? chapterImages[1] : chapterAnchors[1]),
    getBoundingClientRect: () => sectionBounds[1],
    parentNode: null as unknown,
  };
  const imageSection = {
    nodeType: 1,
    tagName: 'SECTION',
    dataset: { chapter: '2' },
    childNodes: [],
    getClientRects: () =>
      root.dataset.readingMode === 'continuous'
        ? [sectionBounds[2]]
        : [
            {
              left: imageChapterPage * width,
              right: (imageChapterPage + 1) * width,
              width,
              top: 0,
              bottom: 700,
              height: 700,
            },
          ],
    querySelectorAll: (selector: string) => (selector === 'img' ? chapterImages[2] : chapterAnchors[2]),
    getBoundingClientRect: () => sectionBounds[2],
    parentNode: null as unknown,
  };
  paragraph.parentNode = section;
  text.parentNode = paragraph;
  paragraph2.parentNode = section2;
  text2.parentNode = paragraph2;
  const anchor = {
    nodeType: 1,
    dataset: {},
    childNodes: [],
    parentNode: section,
    getAttribute: (name: string) =>
      name === 'id' ? 'duplicate' : name === 'href' ? '../next.xhtml#part' : null,
    closest: (selector: string) => (selector === 'a' ? anchor : null),
    getBoundingClientRect: () => ({ left: 10, right: 20, width: 10, top: 0, bottom: 20, height: 20 }),
    getClientRects: () => [{ left: 10, right: 20, width: 10, top: 0, bottom: 20, height: 20 }],
  };
  const duplicateAnchor = {
    ...anchor,
    parentNode: section2,
    getBoundingClientRect: () => ({ left: 800, right: 820, width: 20, top: 0, bottom: 20, height: 20 }),
  };
  section.childNodes.push(anchor);
  section2.childNodes.push(duplicateAnchor);
  const opacityChanges: string[] = [];
  const contentStyle = {
    _opacity: '1',
    transition: '',
    get opacity() {
      return this._opacity;
    },
    set opacity(value: string) {
      this._opacity = value;
      opacityChanges.push(value);
    },
  };
  const imageAttributes = new Map([['data-src', 'images/test.svg'], ['data-image-loading', 'true']]);
  let imageRect = { left: 0, right: 0, width: 0, top: 0, bottom: 0, height: 0 };
  const image = Object.assign(new EventTarget(), {
    getAttribute: (name: string) => imageAttributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => imageAttributes.set(name, value),
    removeAttribute: (name: string) => imageAttributes.delete(name),
    getBoundingClientRect: () => imageRect,
  });
  const windowImageAttributes = new Map([['data-src', 'images/window.svg']]);
  const windowImage = Object.assign(new EventTarget(), {
    nodeType: 1, tagName: 'IMG', parentNode: section2 as unknown,
    getAttribute: (name: string) => windowImageAttributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => windowImageAttributes.set(name, value),
    removeAttribute: (name: string) => windowImageAttributes.delete(name),
    getBoundingClientRect: () => imageRect,
    getClientRects: () => imageRect.width || imageRect.height ? [imageRect] : [],
  });
  chapterImages[1].push(windowImage);
  const documentImages: EventTarget[] = [image, windowImage];
  const content = {
    style: contentStyle,
    nodeType: 1,
    tagName: 'DIV',
    childNodes: [section, section2, imageSection],
    querySelectorAll: (selector: string) =>
      selector === 'img'
        ? [...chapterImages[0], ...chapterImages[1], ...chapterImages[2]]
        : [section, section2, imageSection],
    contains: () => true,
    getBoundingClientRect: () => ({ width: 377.28125, left: 0, top: 0, bottom: 700 }),
  };
  const fontSheet = { textContent: '' };
  const document = Object.assign(new EventTarget(), {
    fonts: {
      ready: {
        then(callback: () => void) {
          (fontReady ?? ((ready) => ready()))(callback);
        },
      },
    },
    documentElement: root,
    scrollingElement: scroller,
    getElementById: (id: string) =>
      id === 'reader-scroll'
        ? viewport
        : id === 'reader-content'
          ? content
          : id === 'reader-font'
            ? fontSheet
            : id === 'duplicate'
              ? anchor
              : null,
    getElementsByName: () => [],
    caretRangeFromPoint: (x: number, y: number) => {
      caretPoints.push({ x, y });
      const useEnd = y >= 600 && endCaretNode;
      const node = useEnd ? endCaretNode : caretNode;
      return node ? { startContainer: node, startOffset: useEnd ? endCaretOffset : caretOffset } : null;
    },
    createRange: () => {
      let start = 0;
      let end = 0;
      let startNode: unknown;
      let allNode: typeof text | typeof text2 | null = null;
      return {
        selectNodeContents(node: typeof text | typeof text2) {
          allNode = node;
          startNode = node;
        },
        setStart(node: unknown, offset: number) {
          allNode = null;
          startNode = node;
          start = offset;
        },
        setEnd(_node: unknown, offset: number) {
          end = offset;
        },
        collapse() {},
        getClientRects: () => {
          rangeQueries++;
          if (root.dataset.readingMode === 'continuous') {
            measuredTextNodes.push(startNode);
            if (textGeometry)
              return textGeometry(startNode, allNode ? 0 : start, allNode ? allNode.nodeValue.length : end);
            const top = startNode === text2 ? textRectTop : 20;
            return [
              { left: 0, right: 100, top, bottom: top + textRectHeight, width: 100, height: textRectHeight },
            ];
          }
          const base = startNode === text2 ? laterChapterPage : 0;
          if (allNode) {
            const node = allNode;
            allNode = null;
            const seen = new Set<number>();
            const rects = [];
            for (let index = 0; index < node.nodeValue.length; index++) {
              const page = base + characterPage(index);
              if (seen.has(page)) continue;
              seen.add(page);
              const left = page * width;
              rects.push({ left, right: left + width, top: 0, bottom: 20, width, height: 20 });
            }
            return rects;
          }
          const index = base + characterPage(start);
          const left = index * width + (start % 40);
          return [{ left, right: left + 1, top: 0, bottom: 20, width: 1, height: 20 }];
        },
        getBoundingClientRect: () =>
          textGeometry
            ? (textGeometry(startNode, start, end)[0] ?? {
                left: 0,
                right: 0,
                top: 0,
                bottom: 0,
                width: 0,
                height: 0,
              })
            : {
                left: 0,
                top: startNode === text2 ? textRectTop : 20,
                right: 100,
                bottom: (startNode === text2 ? textRectTop : 20) + textRectHeight,
                width: 100,
                height: textRectHeight,
              },
      };
    },
    images: documentImages,
  });
  runInNewContext(
    readingRuntime({ readingMode: mode, pageDirection: direction, pageTransition: transition }, documentId),
    {
      document,
      window,
      Element: Object,
      performance: { now: () => now },
      setTimeout: (callback: () => void, delay = 0) => {
        const id = ++nextTimer;
        if (deferTimers) timers.set(id, { callback, delay });
        else callback();
        return id;
      },
      clearTimeout: (id: number) => {
        timers.delete(id);
      },
      innerWidth: 377,
      get innerHeight() {
        return screenHeight;
      },
      getComputedStyle: () => ({ paddingTop: paddingTop + 'px' }),
      requestAnimationFrame: (callback: (time: number) => void) => {
        const id = ++nextFrame;
        frames.set(id, callback);
        return id;
      },
      cancelAnimationFrame: (id: number) => {
        frames.delete(id);
      },
    },
  );
  if (autoStart) {
    window.__reader.prepareLayout({
      layoutRevision: 0,
      navigationRevision: 0,
      flow: { readingMode: mode, pageDirection: direction, pageTransition: transition },
      vars: {},
      font: { faces: '', stack: 'serif' },
    });
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  }
  return {
    window,
    document,
    messages,
    viewport,
    scroller,
    vars,
    opacityChanges,
    contentStyle,
    image,
    imageAttributes,
    windowImage,
    windowImageAttributes,
    setImageRect(rect: typeof imageRect) {
      imageRect = rect;
    },
    addVisibleImage(path: string, rect: typeof imageRect, loading = true) {
      const attributes = new Map<string, string>([['data-src', path]]);
      if (loading) attributes.set('data-image-loading', 'true');
      const extra = Object.assign(new EventTarget(), {
        getAttribute: (name: string) => attributes.get(name) ?? null,
        setAttribute: (name: string, value: string) => attributes.set(name, value),
        removeAttribute: (name: string) => attributes.delete(name),
        getBoundingClientRect: () => rect,
      });
      documentImages.push(extra);
      return extra;
    },
    caretPoints,
    measuredTextNodes,
    root,
    resize(nextWidth: number, nextScrollWidth: number) {
      width = nextWidth;
      scrollWidth = nextScrollWidth;
      window.dispatchEvent(new Event('resize'));
    },
    setGeometry(nextPage: (index: number) => number, rects = chapterRects) {
      characterPage = nextPage;
      chapterRects = rects;
    },
    setLaterPages(chapter: number, image: number) {
      laterChapterPage = chapter;
      imageChapterPage = image;
    },
    clickLink(x = 1, y = 1) {
      const event = new Event('click');
      Object.defineProperties(event, {
        target: { value: anchor },
        clientX: { value: x },
        clientY: { value: y },
      });
      document.dispatchEvent(event);
    },
    setScrollLeft(value: number) {
      position = value;
    },
    setReducedMotion(value: boolean) {
      reducedMotion = value;
    },
    setTime(value: number) {
      now = value;
    },
    setVisibleHeight(value: number) {
      visibleHeight = value;
    },
    setVisibleDimensions(viewportHeight: number, screen: number, top = 0) {
      visibleHeight = viewportHeight;
      screenHeight = screen;
      viewportTop = top;
    },
    setPaddingTop(value: number) {
      paddingTop = value;
    },
    setTextRect(top: number, height = 20) {
      textRectTop = top;
      textRectHeight = height;
    },
    setTextGeometry(geometry: typeof textGeometry) {
      textGeometry = geometry;
    },
    disableCaretApi() {
      Object.assign(document, { caretRangeFromPoint: undefined });
    },
    frame(time: number) {
      now = time;
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(time);
    },
    runTimers() {
      const pending = [...timers.values()];
      timers.clear();
      for (const timer of pending) timer.callback();
    },
    runNextTimer() {
      const next = [...timers.entries()].sort((a, b) => a[1].delay - b[1].delay)[0];
      if (!next) return false;
      timers.delete(next[0]);
      next[1].callback();
      return true;
    },
    setCaret(node: unknown, offset = 0) {
      caretNode = node;
      caretOffset = offset;
    },
    setEndCaret(node: unknown, offset = 0) {
      endCaretNode = node;
      endCaretOffset = offset;
    },
    textNodes: { first: text, second: text2 },
    setSectionBounds(chapter: number, bounds: (typeof sectionBounds)[number]) {
      sectionBounds[chapter] = bounds;
    },
    appendImageToChapter(chapter: number, image: unknown) {
      const parent = [section, section2, imageSection][chapter];
      parent.childNodes.push(image);
      (image as { parentNode?: unknown }).parentNode = parent;
    },
    setMeasuredElements(chapter: number, images: unknown[], anchors: unknown[] = []) {
      chapterImages[chapter] = images;
      const parent = [section, section2, imageSection][chapter];
      for (const item of images) (item as { parentNode?: unknown }).parentNode = parent;
      chapterAnchors[chapter] = anchors;
    },
    get rangeQueries() {
      return rangeQueries;
    },
  };
}
