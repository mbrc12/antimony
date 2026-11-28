import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readingRuntime } from '../reading-runtime';
import { initialPagingState, reducePagingState } from '../paging-state';

type Message = { type: string; cancelled?: boolean; displacement?: number; crossDisplacement?: number; width?: number; velocity?: number; velocityAgeMs?: number; href?: string; navigationRevision?: number; layoutRevision?: number; pages?: number; page?: number; top?: number; chapters?: number[]; offsets?: number[]; measuredPages?: { textRanges: { chapterIndex: number; startOffset: number; endOffset: number }[]; imageOccurrences: { chapterIndex: number; identity: { kind: string; id?: string; ordinal?: number }; startFraction: number; endFraction: number }[] }[]; anchors?: { chapterIndex: number; name: string; page: number }[]; chapterFirstPage?: number[]; textPages?: boolean[]; chapter?: number; charOffset?: number; visibleEnd?: number; visibleEndChapter?: number; location?: { kind: string; chapterIndex: number; charOffset?: number; imagePosition?: number; image?: { kind: string; id?: string; ordinal?: number } }; viewportEnd?: { kind: string; chapterIndex: number; charOffset?: number; imagePosition?: number; image?: { kind: string; id?: string; ordinal?: number } }; progress?: { mode: string; fraction?: number }; measurement?: { chapterStarts: (number | null)[]; chapterLengths: number[]; anchors: { chapterIndex: number; name: string; top: number }[]; scrollTop: number; scrollLimit: number } };

/** A minimal DOM for testing the document's stateless measurement and commands. */
function documentRuntime(
  mode: 'paginated' | 'continuous',
  transition: 'instant' | 'fade' | 'slide' = 'slide',
  direction: 'horizontal' | 'vertical' = 'horizontal',
  deferTimers = false,
  fontReady?: (callback: () => void) => void,
  autoStart = true,
) {
  let width = 377.28125;
  let scrollWidth = 10941;
  let visibleHeight = 700;
  let screenHeight = 700;
  let viewportTop = 0;
  let paddingTop = 0;
  let textRectTop = 850;
  let textRectHeight = 20;
  let position = 0;
  let caretNode: unknown = null;
  let caretOffset = 0;
  let endCaretNode: unknown = null;
  let endCaretOffset = 0;
  const caretPoints: { x: number; y: number }[] = [];
  const viewport = {
    get scrollWidth() { return scrollWidth; },
    get clientHeight() { return visibleHeight; },
    getBoundingClientRect: () => ({ width, left: 0, right: width, top: viewportTop, bottom: viewportTop + visibleHeight }),
    get scrollLeft() { return position; },
    set scrollLeft(value: number) { position = Math.max(0, Math.min(value, scrollWidth - width)); },
  };
  const scroller = { scrollTop: 0, scrollHeight: 1900, clientHeight: 700 };
  const vars = new Map<string, string>();
  const messages: Message[] = [];
  let rangeQueries = 0;
  let now = 0;
  let nextFrame = 0;
  let nextTimer = 0;
  const timers = new Map<number, { callback: () => void; delay: number }>();
  const frames = new Map<number, (time: number) => void>();
  const root = {
    dataset: { readingMode: mode, pageDirection: direction, pageTransition: transition, startAt: 'end' },
    style: { setProperty: (key: string, value: string) => vars.set(key, value) },
  };
  const window = Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: false }),
    getSelection: () => null,
    ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) },
  }) as unknown as EventTarget & { __reader: { showPage: (page: number, animKey?: number, direction?: number, revision?: number, activeGestureInputRevision?: number | null, activeGesturePreviewOffset?: number | null) => void; showPreview: (left: number, revision?: number) => void; showScroll: (top: number) => void; setFlow: (value: object, revision?: number, layoutRevision?: number) => void; start: (revision: number) => void; syncNavigation: (revision: number) => void; setFont: (font: { faces: string; stack: string; layoutRevision?: number }) => void; setLayout: (layout: { vars: Record<string, string>; layoutRevision: number; waitForFont?: boolean }) => void; measure: () => void; resolveOffset: (offset: number, chapter: number, revision?: number, alignment?: 'top' | 'center') => boolean; resolveImage: (location: { kind: 'image'; chapterIndex: number; image: { kind: 'id'; id: string } | { kind: 'ordinal'; ordinal: number }; imagePosition: number }, revision?: number) => boolean } };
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
    getClientRects: () => root.dataset.readingMode === 'continuous' ? [sectionBounds[0]] : chapterRects,
    querySelectorAll: (selector: string) => selector === 'img' ? chapterImages[0] : chapterAnchors[0],
    getBoundingClientRect: () => sectionBounds[0],
    parentNode: null as unknown,
  };
  const section2 = {
    nodeType: 1,
    tagName: 'SECTION',
    dataset: { chapter: '1' },
    childNodes: [paragraph2] as unknown[],
    getClientRects: () => root.dataset.readingMode === 'continuous' ? [sectionBounds[1]] : [{ left: laterChapterPage * width, right: (laterChapterPage + 1) * width, width, top: 0, bottom: 700, height: 700 }],
    querySelectorAll: (selector: string) => selector === 'img' ? chapterImages[1] : chapterAnchors[1],
    getBoundingClientRect: () => sectionBounds[1],
    parentNode: null as unknown,
  };
  const imageSection = {
    nodeType: 1,
    tagName: 'SECTION',
    dataset: { chapter: '2' },
    childNodes: [],
    getClientRects: () => root.dataset.readingMode === 'continuous' ? [sectionBounds[2]] : [{ left: imageChapterPage * width, right: (imageChapterPage + 1) * width, width, top: 0, bottom: 700, height: 700 }],
    querySelectorAll: (selector: string) => selector === 'img' ? chapterImages[2] : chapterAnchors[2],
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
    getAttribute: (name: string) => name === 'id' ? 'duplicate' : name === 'href' ? '../next.xhtml#part' : null,
    closest: (selector: string) => selector === 'a' ? anchor : null,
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
    get opacity() { return this._opacity; },
    set opacity(value: string) { this._opacity = value; opacityChanges.push(value); },
  };
  const image = new EventTarget();
  const content = {
    style: contentStyle,
    nodeType: 1,
    tagName: 'DIV',
    childNodes: [section, section2, imageSection],
    querySelectorAll: (selector: string) => selector === 'img'
      ? [...chapterImages[0], ...chapterImages[1], ...chapterImages[2]]
      : [section, section2, imageSection],
    contains: () => true,
    getBoundingClientRect: () => ({ width: 377.28125, left: 0, top: 0, bottom: 700 }),
  };
  const fontSheet = { textContent: '' };
  const document = Object.assign(new EventTarget(), {
    fonts: { ready: { then(callback: () => void) { (fontReady ?? ((ready) => ready()))(callback); } } },
    documentElement: root,
    scrollingElement: scroller,
    getElementById: (id: string) => id === 'reader-scroll' ? viewport : id === 'reader-content' ? content : id === 'reader-font' ? fontSheet : id === 'duplicate' ? anchor : null,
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
        selectNodeContents(node: typeof text | typeof text2) { allNode = node; startNode = node; },
        setStart(node: unknown, offset: number) { allNode = null; startNode = node; start = offset; },
        setEnd(_node: unknown, offset: number) { end = offset; },
        collapse() {},
        getClientRects: () => {
          rangeQueries++;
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
        getBoundingClientRect: () => ({ left: 0, top: startNode === text2 ? textRectTop : 20, right: 100, bottom: (startNode === text2 ? textRectTop : 20) + textRectHeight, width: 100, height: textRectHeight }),
      };
    },
    images: [image],
  });
  runInNewContext(readingRuntime({ readingMode: mode, pageDirection: direction, pageTransition: transition }), {
    document, window, performance: { now: () => now },
    setTimeout: (callback: () => void, delay = 0) => {
      const id = ++nextTimer;
      if (deferTimers) timers.set(id, { callback, delay });
      else callback();
      return id;
    },
    clearTimeout: (id: number) => { timers.delete(id); },
    innerWidth: 377, get innerHeight() { return screenHeight; },
    getComputedStyle: () => ({ paddingTop: paddingTop + 'px' }),
    requestAnimationFrame: (callback: (time: number) => void) => { const id = ++nextFrame; frames.set(id, callback); return id; },
    cancelAnimationFrame: (id: number) => { frames.delete(id); },
  });
  if (autoStart) {
    window.__reader.start(0);
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  }
  return {
    window, document, messages, viewport, scroller, vars, opacityChanges, contentStyle, image, caretPoints,
    resize(nextWidth: number, nextScrollWidth: number) {
      width = nextWidth;
      scrollWidth = nextScrollWidth;
      window.dispatchEvent(new Event('resize'));
    },
    setGeometry(nextPage: (index: number) => number, rects = chapterRects) {
      characterPage = nextPage;
      chapterRects = rects;
    },
    setLaterPages(chapter: number, image: number) { laterChapterPage = chapter; imageChapterPage = image; },
    clickLink(x = 1, y = 1) {
      const event = new Event('click');
      Object.defineProperties(event, { target: { value: anchor }, clientX: { value: x }, clientY: { value: y } });
      document.dispatchEvent(event);
    },
    setScrollLeft(value: number) { position = value; },
    setVisibleHeight(value: number) { visibleHeight = value; },
    setVisibleDimensions(viewportHeight: number, screen: number, top = 0) { visibleHeight = viewportHeight; screenHeight = screen; viewportTop = top; },
    setPaddingTop(value: number) { paddingTop = value; },
    setTextRect(top: number, height = 20) { textRectTop = top; textRectHeight = height; },
    frame(time: number) { now = time; const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(time); },
    runTimers() { const pending = [...timers.values()]; timers.clear(); for (const timer of pending) timer.callback(); },
    runNextTimer() {
      const next = [...timers.entries()].sort((a, b) => a[1].delay - b[1].delay)[0];
      if (!next) return false;
      timers.delete(next[0]);
      next[1].callback();
      return true;
    },
    setCaret(node: unknown, offset = 0) { caretNode = node; caretOffset = offset; },
    setEndCaret(node: unknown, offset = 0) { endCaretNode = node; endCaretOffset = offset; },
    textNodes: { first: text, second: text2 },
    setSectionBounds(chapter: number, bounds: typeof sectionBounds[number]) { sectionBounds[chapter] = bounds; },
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
    get rangeQueries() { return rangeQueries; },
  };
}

test('startup waits for web fonts before announcing ready or measuring pages', () => {
  let releaseFonts!: () => void;
  const doc = documentRuntime('paginated', 'slide', 'horizontal', false, (callback) => { releaseFonts = callback; }, false);
  assert.equal(doc.messages.some((message) => message.type === 'ready' || message.type === 'pages'), false);
  releaseFonts();
  assert.equal(doc.messages.some((message) => message.type === 'ready'), true);
  assert.equal(doc.messages.some((message) => message.type === 'pages'), false);
  doc.window.__reader.start(9);
  doc.frame(0);
  assert.equal(doc.messages.find((message) => message.type === 'pages')?.navigationRevision, 9);
  assert.equal(doc.messages.some((message) => message.type === 'fontReady'), true);
});

test('live font changes update the existing runtime and request fresh geometry', () => {
  const doc = documentRuntime('paginated');
  const before = doc.messages.filter((message) => message.type === 'pages').length;
  doc.window.__reader.setFont({ faces: '@font-face {}', stack: 'Reader-Other, serif' });
  assert.ok(doc.messages.filter((message) => message.type === 'pages').length > before);
  assert.equal(doc.vars.get('--font-family'), 'Reader-Other, serif');
});

test('font layout readiness blocks queued measurements until the selected font is ready', () => {
  const doc = documentRuntime('paginated');
  const before = doc.messages.filter((message) => message.type === 'pages').length;
  doc.resize(378, 10942);
  doc.window.__reader.setLayout({ vars: { '--font-size': '20px' }, layoutRevision: 4, waitForFont: true });
  doc.frame(16);
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, before, 'an already queued resize frame cannot acknowledge stale geometry');
  doc.window.__reader.setFont({ faces: '@font-face {}', stack: 'Reader-Other, serif', layoutRevision: 4 });
  const measured = doc.messages.filter((message) => message.type === 'pages').at(-1);
  assert.equal(measured?.layoutRevision, 4);
});

test('flow remeasurement carries the store layout revision', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.setFlow({ readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'slide' }, 2, 9);
  doc.frame(16);
  assert.equal(doc.messages.filter((message) => message.type === 'continuousLayout').at(-1)?.layoutRevision, 9);
});

test('continuous layout emits absolute chapter starts, chapter-scoped anchors, and digest lengths together', () => {
  const doc = documentRuntime('continuous', 'slide', 'horizontal', false, undefined, false);
  doc.setPaddingTop(12);
  doc.setMeasuredElements(2, [], [{
    nodeType: 1, tagName: 'A', childNodes: [],
    getAttribute: (name: string) => name === 'id' ? 'section' : name === 'name' ? 'legacy-name' : null,
    getClientRects: () => [{ left: 0, right: 0, width: 0, top: 1225, bottom: 1225, height: 0 }],
  }]);
  doc.window.__reader.start(4);
  doc.frame(16);
  const layout = doc.messages.find((message) => message.type === 'continuousLayout');
  assert.equal(layout?.layoutRevision, 0);
  assert.deepEqual(layout?.measurement?.chapterStarts, [0, 788, 1088]);
  assert.deepEqual(layout?.measurement?.chapterLengths, [81, 42, 0]);
  assert.deepEqual(layout?.measurement?.anchors, [
    { chapterIndex: 2, name: 'section', top: 1213 },
    { chapterIndex: 2, name: 'legacy-name', top: 1213 },
  ]);
  assert.equal(layout?.measurement?.scrollLimit, 1200);
  assert.equal(layout?.measurement?.scrollTop, 0);
});

test('the document measures fractional-width columns without choosing a page', () => {
  const doc = documentRuntime('paginated');
  assert.equal(doc.viewport.scrollLeft, 0, 'even end entry is chosen by React Native');
  assert.equal(doc.vars.get('--page-width'), '377.28125px');
  const map = doc.messages.find((message) => message.type === 'pages');
  assert.equal(map?.pages, 29, 'the page count is measured');
  assert.equal(map?.chapters?.length, 29, 'every page knows its chapter');
  assert.equal(map?.offsets?.[0], 0, 'page one starts at the chapter offset 0');
  assert.equal(map?.offsets?.[1], 39, 'page offsets count text but not soft hyphens');
  assert.equal(map?.textPages?.[0], true);
  assert.equal(map?.textPages?.[1], true);
  assert.equal(map?.textPages?.[3], false, 'the image-only chapter page is explicitly marked textless');
  assert.deepEqual(map?.measuredPages?.[0]?.textRanges, [{ chapterIndex: 0, startOffset: 0, endOffset: 39 }]);
  assert.deepEqual(map?.measuredPages?.[1]?.textRanges, [{ chapterIndex: 0, startOffset: 39, endOffset: 79 }]);
  assert.deepEqual(map?.measuredPages?.[3]?.textRanges, [], 'image-only page has no text range');
  assert.ok(doc.rangeQueries < 40, `long text uses sublinear range queries, got ${doc.rangeQueries}`);
  assert.equal(map?.chapterFirstPage?.[0], 1, 'the first chapter begins on the first rendered page');
  assert.equal(doc.messages.some((message) => message.type === 'progress'), false);
});

test('image-only pages and spanning images report structured identity and vertical fractions', () => {
  const doc = documentRuntime('paginated');
  const image = (id: string, left: number, top: number, bottom: number, right = left + 800) => ({
    id,
    getBoundingClientRect: () => ({ left, right, top, bottom, width: right - left, height: bottom - top }),
    getClientRects: () => [{ left, right, top, bottom, width: right - left, height: bottom - top }],
  });
  doc.setMeasuredElements(2, [image('same', 1131, 1200, 1400), image('same', 1131, 1300, 1500)]);
  doc.window.__reader.measure();
  const map = doc.messages.filter((message) => message.type === 'pages').at(-1);
  const occurrences = map?.measuredPages?.flatMap((page) => page.imageOccurrences) ?? [];
  assert.equal(map?.measuredPages?.[3]?.textRanges.length, 0);
  assert.deepEqual([...new Set(occurrences.map((item) => JSON.stringify(item.identity)))].sort(), ['{\"kind\":\"ordinal\",\"ordinal\":0}', '{\"kind\":\"ordinal\",\"ordinal\":1}']);
  assert.ok(occurrences.every(({ startFraction, endFraction }) => startFraction === 0 && endFraction === 1));
  assert.ok(occurrences.length > 2, 'the wide image is reported on each horizontally intersected page');
});

test('image fractions follow cumulative fragment heights when WebKit fragments share a top', () => {
  const doc = documentRuntime('paginated');
  const heights = [100, 300, 300, 100];
  let top = 10;
  const fragments = heights.map((height) => {
    const rect = { left: 1131, right: 1200, width: 69, top, bottom: top + height, height };
    top += height;
    return rect;
  });
  doc.setMeasuredElements(2, [{
    id: 'fragmented',
    getBoundingClientRect: () => ({ left: 1131, right: 1200, width: 69, top: 10, bottom: 810, height: 800 }),
    getClientRects: () => fragments,
  }]);
  doc.window.__reader.measure();
  const occurrences = doc.messages.filter((message) => message.type === 'pages').at(-1)?.measuredPages?.flatMap((page) => page.imageOccurrences) ?? [];
  const intervals = [...new Map(occurrences.map(({ startFraction, endFraction }) => [`${startFraction}:${endFraction}`, [startFraction, endFraction]])).values()];
  assert.deepEqual(intervals, [[0, 0.125], [0.125, 0.5], [0.5, 0.875], [0.875, 1]]);
});

test('anchors keep chapter scope and use individual fragmented rect pages', () => {
  const doc = documentRuntime('paginated');
  const target = (chapter: number) => ({
    getAttribute: (name: string) => name === 'id' ? 'duplicate' : null,
    getClientRects: () => [{ left: chapter === 0 ? 0 : 754, right: chapter === 0 ? 20 : 774, width: 20, top: 0, bottom: 20, height: 20 }, { left: 1508, right: 1528, width: 20, top: 0, bottom: 20, height: 20 }],
    getBoundingClientRect: () => ({ left: 0, right: 20, width: 20, top: 0, bottom: 20, height: 20 }),
  });
  doc.setMeasuredElements(0, [], [target(0)]);
  doc.setMeasuredElements(1, [], [target(1)]);
  doc.window.__reader.measure();
  const anchors = doc.messages.filter((message) => message.type === 'pages').at(-1)?.anchors ?? [];
  assert.deepEqual(anchors.filter((anchor) => anchor.name === 'duplicate'), [
    { chapterIndex: 0, name: 'duplicate', page: 1 },
    { chapterIndex: 1, name: 'duplicate', page: 2 },
  ]);
});

test('measurement requests in one frame coalesce into one page-map rebuild', () => {
  const doc = documentRuntime('paginated');
  const initialMaps = doc.messages.filter((message) => message.type === 'pages').length;
  doc.resize(378, 10942);
  doc.resize(379, 10943);
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, initialMaps,
    'layout work is deferred until the scheduled frame');
  doc.frame(16);
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, initialMaps + 1,
    'multiple image/resize signals in one frame trigger only one page-map rebuild');
});

test('image load bursts are deferred throughout a gesture and coalesced afterward', () => {
  const doc = documentRuntime('paginated', 'slide');
  const initialMaps = doc.messages.filter((message) => message.type === 'pages').length;
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.image.dispatchEvent(new Event('load')); // queues a measure immediately before the gesture
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.image.dispatchEvent(new Event('load'));
  doc.image.dispatchEvent(new Event('load'));
  doc.frame(16);
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, initialMaps,
    'image signals do not rebuild page geometry during finger tracking');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  doc.frame(40);
  doc.image.dispatchEvent(new Event('load'));
  doc.image.dispatchEvent(new Event('load'));
  doc.frame(1000);
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, initialMaps,
    'measurement remains deferred until the native store command resolves the gesture');
  doc.window.__reader.showPage(2, 1, 1);
  doc.frame(1016);
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, initialMaps + 1,
    'all image loads during one gesture cause one post-command measurement');
});

test('document coordinates include the current horizontal scroll offset', () => {
  const doc = documentRuntime('paginated');
  doc.setScrollLeft(377.28125);
  doc.setGeometry((index) => Math.floor(index / 40), [{
    left: 0, right: 754, width: 754, top: 0, bottom: 700, height: 700,
  }]);
  doc.messages.length = 0;
  doc.window.__reader.measure();
  const map = doc.messages.find((message) => message.type === 'pages');
  assert.equal(map?.chapters?.[1], 0);
  assert.equal(map?.offsets?.[1], 0, 'the first visible character maps at local chapter offset zero');
  assert.equal(map?.offsets?.[2], 39, 'the next page maps to the character at its own start, excluding the soft hyphen');
});

test('textless pages inherit neighboring text offsets and stay monotonic across reflow', () => {
  const doc = documentRuntime('paginated');
  const pageWidth = 377.28125;
  doc.setGeometry((index) => index < 40 ? 0 : 4, [{
    left: 0, right: pageWidth * 6, width: pageWidth * 6, top: 0, bottom: 700, height: 700,
  }]);
  doc.setLaterPages(6, 7);
  doc.window.__reader.measure();
  let map = doc.messages.filter((message) => message.type === 'pages').at(-1);
  assert.deepEqual(map?.offsets?.slice(0, 6), [0, 0, 0, 0, 39, 39]);
  assert.ok(map?.offsets?.slice(0, 6).every((offset, index, offsets) => index === 0 || offset >= offsets[index - 1]));

  // A reflow moves the second text run, but image pages retain a useful
  // chapter-local neighbor offset rather than resetting to zero.
  doc.setGeometry((index) => index < 20 ? 0 : 3, [{
    left: 0, right: pageWidth * 6, width: pageWidth * 6, top: 0, bottom: 700, height: 700,
  }]);
  doc.window.__reader.measure();
  map = doc.messages.filter((message) => message.type === 'pages').at(-1);
  assert.deepEqual(map?.offsets?.slice(0, 6), [0, 0, 0, 20, 20, 20]);
  assert.ok(map?.offsets?.slice(0, 6).every((offset, index, offsets) => index === 0 || offset >= offsets[index - 1]));
});

test('link messages include the clicked link chapter', () => {
  const doc = documentRuntime('continuous');
  doc.clickLink();
  const message = doc.messages.find((item) => item.type === 'link');
  assert.equal(message?.href, '../next.xhtml#part');
  assert.equal(message?.chapter, 0);
});

test('paginated anchors are measured chapter-scoped data, not WebView navigation decisions', () => {
  const doc = documentRuntime('paginated');
  doc.setMeasuredElements(1, [], [
    { getAttribute: (name: string) => name === 'id' ? 'duplicate' : null,
      getClientRects: () => [{ left: 800, right: 820, width: 20, top: 0, bottom: 20, height: 20 }] },
  ]);
  doc.setScrollLeft(2 * 377.28125);
  doc.window.__reader.measure();
  const pages = doc.messages.filter((item) => item.type === 'pages').at(-1);
  assert.ok(pages?.anchors?.some((anchor) => anchor.chapterIndex === 1 && anchor.name === 'duplicate' && anchor.page === 5));
  assert.equal('resolveAnchor' in doc.window.__reader, false,
    'the runtime exposes no on-demand anchor resolver; the measured snapshot is authoritative');
  assert.equal(doc.messages.some((item) => item.type === 'anchorPage'), false);
});

test('offset resolution is scoped to the requested chapter', () => {
  const doc = documentRuntime('continuous');
  assert.equal(doc.window.__reader.resolveOffset(0, 1), true);
  const message = doc.messages.find((item) => item.type === 'offsetScroll');
  assert.equal(message?.top, 800, 'zero offset lands at the chapter start before its first text');
  assert.equal(message?.chapter, 1);
});

test('saved text offset centers its character while default chapter and TOC offsets remain top-aligned', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300);
  doc.setPaddingTop(12);
  doc.window.__reader.resolveOffset(25, 1, 0, 'center');
  assert.equal(doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.top, 710,
    'the text range center is placed at y=150 without subtracting body padding');
  doc.window.__reader.resolveOffset(0, 1, 0, 'top');
  assert.equal(doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.top, 788,
    'explicit TOC/chapter targets preserve top alignment');
});

test('text midpoint restore round-trips at a 300px viewport without padding drift', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300, 12);
  doc.setPaddingTop(12);
  doc.scroller.scrollTop = 1880;
  doc.setTextRect(449, 28);
  const resolve = () => doc.window.__reader.resolveOffset(25, 1, 0, 'center');
  resolve();
  let top = doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)!.top!;
  assert.equal(top, 2193);
  doc.setTextRect(449 - (top - doc.scroller.scrollTop), 28);
  doc.scroller.scrollTop = top;
  resolve();
  assert.equal(doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.top, top,
    'the second restore emits the same scroll command rather than oscillating');

  doc.setPaddingTop(24);
  doc.setTextRect(154, 28); // The DOM target moves with the changed page padding.
  resolve();
  top = doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)!.top!;
  assert.equal(top, 2211);
  doc.setTextRect(154 - (top - 2193), 28);
  doc.scroller.scrollTop = top;
  resolve();
  assert.equal(doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.top, top,
    'changing body padding shifts the target once, then remains stable');
});

test('zero offset in an image-only chapter resolves to its section start', () => {
  const doc = documentRuntime('continuous');
  assert.equal(doc.window.__reader.resolveOffset(0, 2), true);
  const message = doc.messages.find((item) => item.type === 'offsetScroll');
  assert.equal(message?.top, 1100);
  assert.equal(message?.chapter, 2);
});

test('continuous offsets beyond chapter text still resolve', () => {
  const doc = documentRuntime('continuous');
  assert.equal(doc.window.__reader.resolveOffset(9999, 1), true);
  assert.equal(doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.chapter, 1);
  assert.equal(doc.window.__reader.resolveOffset(9999, 2), true);
  assert.equal(doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.top, 1100);
});

test('paginated image-only pages report their mapped chapter and offset', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(4);
  const location = doc.messages.filter((message) => message.type === 'location').at(-1);
  assert.equal(location?.chapter, 2);
  assert.equal(location?.charOffset, 0);
  assert.equal(location?.visibleEnd, 0);
});

test('continuous image-only sections report geometry when the caret misses text', () => {
  const doc = documentRuntime('continuous');
  doc.setSectionBounds(0, { left: 0, right: 754, width: 754, top: -900, bottom: -100, height: 800 });
  doc.setSectionBounds(1, { left: 754, right: 1131, width: 377, top: -90, bottom: 0, height: 90 });
  doc.setSectionBounds(2, { left: 1131, right: 1508, width: 377, top: 20, bottom: 650, height: 630 });
  doc.window.__reader.showScroll(0);
  const location = doc.messages.filter((message) => message.type === 'location').at(-1);
  assert.equal(location?.chapter, 2);
  assert.equal(location?.charOffset, 0);
});

test('visible midpoint sampling stays fixed as the auto-height reader rect scrolls', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300, -1800);
  const image = {
    nodeType: 1, tagName: 'IMG', childNodes: [], id: 'scrolled-image', parentNode: null as unknown,
    getBoundingClientRect: () => ({ left: 100, right: 250, width: 150, top: 100, bottom: 200, height: 100 }),
    getClientRects: () => [{ left: 100, right: 250, width: 150, top: 100, bottom: 200, height: 100 }],
  };
  doc.setMeasuredElements(0, [image]);
  doc.window.__reader.showScroll(0);
  assert.deepEqual(doc.messages.filter((message) => message.type === 'location').at(-1)?.location, {
    kind: 'image', chapterIndex: 0, image: { kind: 'id', id: 'scrolled-image' }, imagePosition: 0.5,
  }, 'sampling uses the fixed screen midpoint even when the whole-book rect starts far above it');
});

test('continuous saved text location uses the viewport midpoint while progress end can cross chapters', () => {
  const doc = documentRuntime('continuous');
  doc.setCaret(doc.textNodes.first, 11);
  doc.setEndCaret(doc.textNodes.second, 7);
  doc.window.__reader.showScroll(0);
  const location = doc.messages.filter((message) => message.type === 'location').at(-1);
  assert.equal(doc.caretPoints[0]?.x, 188.5);
  assert.equal(doc.caretPoints[0]?.y, 350, 'the saved text position samples the actual viewport midpoint');
  assert.equal(location?.location?.kind, 'text');
  assert.equal(location?.charOffset, 11);
  assert.equal(location?.visibleEndChapter, 1, 'the bottom text edge keeps its own chapter');
  assert.equal(location?.visibleEnd, 7);
});

test('image location uses the midpoint image, not an offscreen cover intersecting only vertically', () => {
  const doc = documentRuntime('continuous');
  const makeImage = (id: string, rect: { left: number; right: number; top: number; bottom: number }) => ({
    id,
    getBoundingClientRect: () => ({ ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top }),
    getClientRects: () => [{ ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top }],
  });
  doc.setMeasuredElements(0, [
    makeImage('offscreen-cover', { left: -500, right: -100, top: 100, bottom: 500 }),
    makeImage('midpoint-image', { left: 100, right: 250, top: 250, bottom: 450 }),
  ]);
  doc.window.__reader.showScroll(0);
  const location = doc.messages.filter((message) => message.type === 'location').at(-1)?.location;
  assert.deepEqual(location, {
    kind: 'image', chapterIndex: 0, image: { kind: 'id', id: 'midpoint-image' }, imagePosition: 0.5,
  });
});

test('visible end during an image uses the preceding chapter text insertion offset', () => {
  const doc = documentRuntime('continuous');
  const image = {
    nodeType: 1, tagName: 'IMG', childNodes: [], id: 'visible-figure', parentNode: null as unknown,
    getBoundingClientRect: () => ({ left: 100, right: 250, width: 150, top: 250, bottom: 800, height: 550 }),
    getClientRects: () => [{ left: 100, right: 250, width: 150, top: 250, bottom: 800, height: 550 }],
  };
  doc.setMeasuredElements(0, [image]);
  doc.appendImageToChapter(0, image);
  doc.window.__reader.showScroll(0);
  const report = doc.messages.filter((message) => message.type === 'location').at(-1);
  assert.equal(report?.location?.kind, 'image', 'logical image progress remains image-based');
  assert.equal(report?.visibleEndChapter, 0);
  assert.equal(report?.visibleEnd, 81, 'visible text progress reaches the digest insertion point after the preceding paragraph');
  assert.deepEqual(report?.viewportEnd, {
    kind: 'image', chapterIndex: 0, image: { kind: 'id', id: 'visible-figure' }, imagePosition: 0.8163636363636364,
  }, 'the logical viewport endpoint preserves the image occurrence and vertical position');
});

test('continuous image restore resolves the identity and vertical fraction to a scroll command', () => {
  const doc = documentRuntime('continuous');
  const image = {
    id: 'figure',
    parentNode: null as unknown,
    getBoundingClientRect: () => ({ left: 20, right: 180, width: 160, top: 800, bottom: 1200, height: 400 }),
    getClientRects: () => [{ left: 20, right: 180, width: 160, top: 800, bottom: 1200, height: 400 }],
  };
  doc.setVisibleDimensions(4000, 300);
  doc.setVisibleDimensions(4000, 300);
  doc.setPaddingTop(12);
  doc.setMeasuredElements(2, [image]);
  assert.equal(doc.window.__reader.resolveImage({
    kind: 'image', chapterIndex: 2, image: { kind: 'id', id: 'figure' }, imagePosition: 0.25,
  }, 0), true);
  const message = doc.messages.filter((item) => item.type === 'imageScroll').at(-1);
  assert.equal(message?.top, 750, 'the saved point is centered in the visible 300px frame, not the 4000px scroll container');
  assert.equal(message?.navigationRevision, 0);
});

test('continuous fragmented image restore uses cumulative fragment-height fraction', () => {
  const doc = documentRuntime('continuous');
  const fragments = [
    { left: 20, right: 180, width: 160, top: 800, bottom: 900, height: 100 },
    { left: 20, right: 180, width: 160, top: 1200, bottom: 1500, height: 300 },
  ];
  const image = {
    id: 'fragmented-restore', parentNode: null as unknown,
    getBoundingClientRect: () => ({ left: 20, right: 180, width: 160, top: 800, bottom: 1500, height: 700 }),
    getClientRects: () => fragments,
  };
  doc.setVisibleDimensions(4000, 300);
  doc.setPaddingTop(12);
  doc.setMeasuredElements(2, [image]);
  doc.window.__reader.resolveImage({
    kind: 'image', chapterIndex: 2, image: { kind: 'id', id: 'fragmented-restore' }, imagePosition: 0.75,
  }, 0);
  assert.equal(doc.messages.filter((item) => item.type === 'imageScroll').at(-1)?.top, 1250,
    '75% maps 200px into the second fragment, then centers at visible viewport y=150');
});

test('image midpoint restore round-trips at a 300px viewport without padding drift', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300, 12);
  doc.setPaddingTop(12);
  doc.scroller.scrollTop = 1880;
  let imageTop = 449;
  const image = {
    id: 'round-trip', parentNode: null as unknown,
    getBoundingClientRect: () => ({ left: 20, right: 180, width: 160, top: imageTop, bottom: imageTop + 400, height: 400 }),
    getClientRects: () => [{ left: 20, right: 180, width: 160, top: imageTop, bottom: imageTop + 400, height: 400 }],
  };
  doc.setMeasuredElements(2, [image]);
  const location = { kind: 'image' as const, chapterIndex: 2, image: { kind: 'id' as const, id: 'round-trip' }, imagePosition: 0.25 };
  const resolve = () => doc.window.__reader.resolveImage(location, 0);
  resolve();
  let top = doc.messages.filter((item) => item.type === 'imageScroll').at(-1)!.top!;
  assert.equal(top, 2279);
  imageTop -= top - doc.scroller.scrollTop;
  doc.scroller.scrollTop = top;
  resolve();
  assert.equal(doc.messages.filter((item) => item.type === 'imageScroll').at(-1)?.top, top,
    'the saved image point remains centered after reopening');

  imageTop += 12; // Body padding changes, moving the image in document flow.
  doc.setPaddingTop(24);
  resolve();
  top = doc.messages.filter((item) => item.type === 'imageScroll').at(-1)!.top!;
  assert.equal(top, 2291);
  imageTop -= top - doc.scroller.scrollTop;
  doc.scroller.scrollTop = top;
  resolve();
  assert.equal(doc.messages.filter((item) => item.type === 'imageScroll').at(-1)?.top, top,
    'the padding shift is applied once, with no accumulating -12px error');
});

test('continuous image restore falls back to the chapter start when identity is missing', () => {
  const doc = documentRuntime('continuous');
  assert.equal(doc.window.__reader.resolveImage({
    kind: 'image', chapterIndex: 2, image: { kind: 'id', id: 'removed-image' }, imagePosition: 0.5,
  }, 0), false);
  const message = doc.messages.filter((item) => item.type === 'imageScroll').at(-1);
  assert.equal(message?.top, 1100);
});

test('continuous image-only section does not borrow a caret from another chapter', () => {
  const doc = documentRuntime('continuous');
  doc.setSectionBounds(0, { left: 0, right: 754, width: 754, top: -900, bottom: -100, height: 800 });
  doc.setSectionBounds(1, { left: 754, right: 1131, width: 377, top: -90, bottom: 0, height: 90 });
  doc.setSectionBounds(2, { left: 1131, right: 1508, width: 377, top: 20, bottom: 650, height: 630 });
  doc.setCaret(doc.textNodes.second, 5);
  doc.window.__reader.showScroll(0);
  const location = doc.messages.filter((message) => message.type === 'location').at(-1);
  assert.equal(location?.chapter, 2);
  assert.equal(location?.charOffset, 0);
});

test('only explicit page commands move the paginated viewport', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(28);
  assert.ok(Math.abs(doc.viewport.scrollLeft - 27 * 377.28125) < 1);
  assert.equal(doc.messages.filter((message) => message.type === 'pageApplied').at(-1)?.page, 28);
  doc.window.__reader.showPage(100);
  const applied = doc.messages.filter((message) => message.type === 'pageApplied').at(-1);
  assert.equal(applied?.page, 29, 'the acknowledgment reports the page actually clamped into view');
  assert.equal(applied?.pages, 29);
  const position = doc.viewport.scrollLeft;
  doc.resize(377.28125, 10941);
  assert.equal(doc.viewport.scrollLeft, position, 'remeasure does not pick or change a page');
  const start = { identifier: 1, clientX: 100, clientY: 200 };
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [start] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [{ ...start, clientX: 220 }] }));
  assert.equal(doc.viewport.scrollLeft, position, 'document touch listeners do not turn pages');
  assert.equal(doc.messages.some((message) => message.type === 'chapter'), false);
  assert.equal(doc.messages.some((message) => message.type === 'turnIntent'), false, 'a tap-sized touch is not a turn');
});

test('the WebView transports gesture input but commits only native page commands', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  assert.equal(doc.viewport.scrollLeft, 0, 'the WebView does not apply an uncommanded finger-follow position');
  doc.window.__reader.showPreview(220, 0);
  assert.equal(doc.viewport.scrollLeft, 220, 'only an explicit native preview command moves the strip');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  assert.equal(doc.viewport.scrollLeft, 220, 'release emits input without choosing or settling a page');
  assert.deepEqual(doc.messages.filter((message) => message.type.startsWith('pageGesture')).map((message) => message.type),
    ['pageGestureStart', 'pageGestureMove', 'pageGestureEnd']);
  assert.equal(doc.messages.filter((message) => message.type === 'pageApplied').at(-1)?.page, 1,
    'the displayed page is still the prior native command');
  doc.window.__reader.showPage(2, 1, 1);
  doc.frame(1000);
  assert.equal(doc.viewport.scrollLeft, 377.28125);
  assert.equal(doc.messages.filter((message) => message.type === 'pageApplied').at(-1)?.page, 2);
});

test('non-slide gesture modes transport input without independently committing a page', () => {
  for (const transition of ['instant', 'fade'] as const) {
    const doc = documentRuntime('paginated', transition);
    const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
    doc.window.__reader.showPage(1, 0);
    doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
    doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
    doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
    assert.equal(doc.viewport.scrollLeft, 0, transition + ' mode does not move the strip');
    assert.equal(doc.messages.filter((message) => message.type === 'pageGestureEnd').length, 1);
    assert.equal(doc.messages.some((message) => message.type === 'pageSettled'), false);
  }
});

test('cancelled gestures report cancellation and restore the last commanded page', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(5, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchcancel'), { touches: [], changedTouches: [point(80)] }));
  assert.equal(doc.viewport.scrollLeft, 4 * 377.28125);
  assert.equal(doc.messages.filter((message) => message.type === 'pageGestureEnd').at(-1)?.cancelled, true);
  assert.equal(doc.messages.some((message) => message.type === 'pageSettled'), false);
});

test('explicit native navigation supersedes a transient gesture preview', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.window.__reader.showPage(4, 1, 1, 1);
  doc.frame(1000);
  assert.equal(doc.viewport.scrollLeft, 3 * 377.28125);
});

test('flow and page commands accept the same revision and reject lower revisions', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.setFlow({ readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'instant' }, 12);
  doc.window.__reader.showPage(4, -1, 1, 12);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 4,
    'a page command at the flow revision remains valid');
  doc.window.__reader.showPage(2, 99, -1, 11);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 4,
    'a stale lower-revision command cannot replace the current page');
});

test('flow changes do not turn a gesture preview into a page decision', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(5, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  const preview = doc.viewport.scrollLeft;
  doc.window.__reader.setFlow({ readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'instant' }, 1);
  assert.equal(doc.viewport.scrollLeft, preview, 'flow config does not choose a page from a partial viewport');
  doc.window.__reader.showPage(5, 0, 1, 1);
  assert.equal(doc.viewport.scrollLeft, 4 * 377.28125, 'the next native command restores the store page');
});

test('multitouch abandonment reports cancelled input and restores the commanded page', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (x: number, identifier = 1) => ({ identifier, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(3, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(100)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), {
    touches: [point(100), point(110, 2)],
  }));
  assert.equal(doc.viewport.scrollLeft, 2 * 377.28125);
  assert.equal(doc.messages.filter((message) => message.type === 'pageGestureEnd').at(-1)?.cancelled, true);
});

test('paginated anchor resolution is left to the measured Zustand snapshot', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(5, 0);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  assert.equal('resolveAnchor' in doc.window.__reader, false);
  assert.equal(doc.viewport.scrollLeft, 4 * 377.28125,
    'the WebView does not apply a preview while resolving an anchor');
  doc.window.__reader.showPage(5, 0, 1, 1);
  assert.equal(doc.viewport.scrollLeft, 4 * 377.28125);
});

test('touch during a native fade preserves its destination and acknowledgments do not truncate it', () => {
  const doc = documentRuntime('paginated', 'fade', 'horizontal', true);
  doc.window.__reader.showPage(1, 0);
  doc.window.__reader.showPage(3, 1, 1);
  doc.window.__reader.showPage(3, 1, 1); // same-target native acknowledgment
  assert.equal(doc.viewport.scrollLeft, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), {
    touches: [{ identifier: 1, clientX: 300, clientY: 200 }],
  }));
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 3,
    'touch completes the active native fade at its intended destination');
  doc.runTimers();
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 3,
    'the cancelled timer cannot overwrite the destination');
});

test('native page fades remain owned through fade-in despite matching acknowledgments', () => {
  const doc = documentRuntime('paginated', 'fade', 'horizontal', true);
  doc.window.__reader.showPage(1, 0);
  doc.window.__reader.showPage(2, 1, 1);
  doc.runNextTimer(); // fade-out completion
  doc.frame(16);
  assert.match(doc.contentStyle.transition, /ease-in/);
  doc.window.__reader.showPage(2, 1, 1);
  assert.match(doc.contentStyle.transition, /ease-in/);
  doc.runNextTimer(); // fade-in completion
  assert.equal(doc.contentStyle.transition, '');
});

test('a TOC target at an active snap origin stays instant after revision sync', () => {
  const doc = documentRuntime('paginated', 'slide');
  const jobs: Array<{ callback: () => void; skipped: number }> = [];
  Object.assign(doc.document, {
    startViewTransition(callback: () => void) {
      const job = { callback, skipped: 0 };
      jobs.push(job);
      return { ready: Promise.resolve(), finished: new Promise<void>(() => {}), skipTransition() { job.skipped++; } };
    },
  });
  doc.window.__reader.showPage(1, 0, 1, 0);
  doc.window.__reader.showPage(2, 1, 1, 1);
  assert.equal(jobs.length, 1, 'the first navigation has an in-flight snap');
  doc.window.__reader.syncNavigation(2);
  doc.window.__reader.showPage(1, 1, 1, 2);
  assert.equal(jobs[0].skipped, 1, 'the newer TOC target cancels the old snap');
  assert.equal(doc.viewport.scrollLeft, 0, 'the origin target is applied immediately');
  assert.equal(jobs.length, 1, 'unchanged animation key keeps TOC navigation instant');
});

test('stale asynchronous snapshot callbacks cannot overwrite a newer navigation', async () => {
  const doc = documentRuntime('paginated', 'slide');
  const jobs: Array<{ callback: () => void; resolve: () => void; skipped: number }> = [];
  Object.assign(doc.document, {
    startViewTransition(callback: () => void) {
      let resolve!: () => void;
      const finished = new Promise<void>((done) => { resolve = done; });
      const job = { callback, resolve, skipped: 0 };
      jobs.push(job);
      return { ready: Promise.resolve(), finished, skipTransition() { job.skipped++; } };
    },
  });
  doc.window.__reader.showPage(1, 0);
  doc.window.__reader.showPage(2, 1, 1);
  doc.window.__reader.showPage(7, 2, 1);
  assert.equal(jobs[0].skipped, 1, 'invalidating an active native snapshot calls skipTransition');
  jobs[1].callback();
  jobs[0].callback();
  jobs[0].resolve();
  jobs[1].resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 7);
});

test('short flick transports measured velocity and suppresses its synthetic click', () => {
  const doc = documentRuntime('paginated', 'instant');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, -1);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(270)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(270)] }));
  const input = doc.messages.filter((message) => message.type === 'pageGestureEnd').at(-1);
  assert.ok(Math.abs(input?.velocity ?? 0) > 0, 'Zustand receives velocity and makes the momentum decision');
  assert.equal(doc.messages.some((message) => message.type === 'pageSettled'), false);
  doc.clickLink(270, 200);
  assert.equal(doc.messages.some((message) => message.type === 'link'), false);
});

test('tiny fast flick suppresses the synthetic link click accepted by native velocity policy', () => {
  const doc = documentRuntime('paginated', 'instant');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, -1);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(13);
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(293)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(293)] }));
  const input = doc.messages.filter((message) => message.type === 'pageGestureEnd').at(-1);
  assert.equal(input?.displacement, -7);
  assert.ok(Math.abs((input?.velocity ?? 0) - (-7 / 13)) < 0.01);
  doc.clickLink(293, 200);
  assert.equal(doc.messages.some((message) => message.type === 'link'), false,
    'the click is held until native resolution, with no second velocity heuristic');
  doc.window.__reader.showPage(2, 1, 1, 1);
  assert.equal(doc.messages.some((message) => message.type === 'link'), false,
    'Zustand’s accepted turn discards the queued synthetic click');
});

test('a preceding turn acknowledgment preserves a follow-up gesture already accepted by native state', () => {
  const doc = documentRuntime('paginated', 'instant');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, 0, 1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));

  // A second gesture arrives before React renders the first committed turn.
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.window.__reader.showPage(2, 1, 1, 1, 0, 600);
  assert.equal(doc.messages.filter((message) => message.type === 'pageApplied').at(-1)?.page, 2,
    'the prior command is acknowledged at its committed page');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  assert.equal(doc.messages.filter((message) => message.type === 'pageGestureEnd').length, 2,
    'the preceding acknowledgment must not cancel the follow-up gesture');
  doc.window.__reader.showPage(3, 2, 1, 2);
  assert.equal(doc.viewport.scrollLeft, 2 * 377.28125);
});

test('an accepted turn suppression survives a new touch until its delayed click arrives', () => {
  const doc = documentRuntime('paginated', 'instant');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, 0, 1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  doc.window.__reader.showPage(2, 1, 1, 1);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  doc.clickLink(80, 200);
  assert.equal(doc.messages.some((message) => message.type === 'link'), false,
    'a new touch cannot clear suppression for the earlier accepted turn');
});

test('a consumed synthetic click does not leave suppression for a later tap at the same coordinates', () => {
  const doc = documentRuntime('paginated', 'instant');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, 0, 1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  doc.clickLink(80, 200); // Synthetic click is captured before native resolution.
  assert.equal(doc.messages.some((message) => message.type === 'link'), false);
  doc.window.__reader.showPage(2, 1, 1, 1); // Native accepted the turn; consume queued click.
  assert.equal(doc.messages.some((message) => message.type === 'link'), false);

  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  doc.clickLink(80, 200);
  doc.window.__reader.showPage(2, 1, 1, 1); // Native rejected a turn on this tap.
  assert.equal(doc.messages.some((message) => message.type === 'link'), true,
    'the following legitimate click at the identical point is forwarded');
});

test('the runtime waits for Zustand’s commanded destination before forwarding a gesture click', () => {
  const doc = documentRuntime('paginated', 'instant');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, 0, 1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(300)] }));
  doc.clickLink(300, 200);
  assert.equal(doc.messages.some((message) => message.type === 'link'), false,
    'the click waits for Zustand’s actual turn decision rather than a runtime threshold');
  doc.window.__reader.showPage(1, 0, 1, 0);
  assert.equal(doc.messages.some((message) => message.type === 'link'), true,
    'a native stay decision forwards the original click');
});

test('multitouch completes an in-flight fallback slide at its commanded destination', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(1, 0, 1, 0);
  doc.window.__reader.showPage(2, 1, 1, 1);
  doc.frame(40);
  assert.ok(doc.viewport.scrollLeft > 0 && doc.viewport.scrollLeft < 377.28125,
    'fallback animation is in flight');
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), {
    touches: [{ identifier: 1, clientX: 100, clientY: 200 }, { identifier: 2, clientX: 110, clientY: 200 }],
  }));
  assert.equal(doc.viewport.scrollLeft, 377.28125,
    'multitouch interruption completes the already commanded destination');
  assert.equal(doc.messages.filter((message) => message.type === 'pageApplied').at(-1)?.page, 2,
    'the completed destination is acknowledged to native state');
});

test('a hold transports stale velocity age so Zustand can expire momentum', () => {
  const doc = documentRuntime('paginated', 'instant');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, -1);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(270)] }));
  doc.frame(250);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(270)] }));
  const input = doc.messages.filter((message) => message.type === 'pageGestureEnd').at(-1);
  assert.ok((input?.velocityAgeMs ?? 0) >= 100, 'the native reducer can ignore expired flick momentum');
});

test('post-swipe synthetic clicks are suppressed near the release point', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  doc.clickLink(80, 200);
  assert.equal(doc.messages.some((message) => message.type === 'link'), false);
});

test('slide preview stays transient until native paging state issues a command', () => {
  const doc = documentRuntime('paginated', 'slide');
  let transitionCount = 0;
  Object.assign(doc.document, {
    startViewTransition(callback: () => void) {
      transitionCount++;
      callback();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    },
  });
  doc.window.__reader.showPage(1, 0);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  assert.equal(doc.viewport.scrollLeft, 0, 'slide preview position must arrive as a native command');
  doc.window.__reader.showPreview(220, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  assert.equal(doc.viewport.scrollLeft, 220, 'release does not start a WebView-owned snap');
  assert.equal(transitionCount, 0);
  assert.equal(doc.messages.some((message) => message.type === 'pageSettled'), false);
  doc.window.__reader.showPage(2, 2, 1);
  assert.equal(transitionCount, 1, 'a fresh native animation key requests the selected transition');
  doc.frame(1000);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 2);
});

test('continuous scrolling only reports position and never requests a chapter', () => {
  const doc = documentRuntime('continuous');
  doc.scroller.scrollTop = 1200;
  doc.window.dispatchEvent(new Event('scroll'));
  assert.equal(doc.messages.filter((message) => message.type === 'progress').at(-1)?.progress?.fraction, 1);
  assert.equal(doc.messages.some((message) => message.type === 'chapter'), false);
});

test('a pending location timer stays suppressed after cancellation until native page command', () => {
  const doc = documentRuntime('paginated', 'slide', 'horizontal', true);
  doc.window.__reader.showPage(1, 0, 1);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(120)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchcancel'), { touches: [], changedTouches: [point(120)] }));
  doc.runTimers();
  assert.equal(doc.messages.some((message) => message.type === 'location'), false,
    'a delayed timer cannot persist a cancelled gesture location');
  doc.window.__reader.showPage(1, 0, 1, 1);
  doc.runTimers();
  assert.equal(doc.messages.some((message) => message.type === 'location'), true,
    'the commanded position resumes location reporting');
});

test('a pending location report does not report an uncommitted drag preview', () => {
  const doc = documentRuntime('paginated', 'instant', 'horizontal', true);
  doc.window.__reader.showPage(1, 0, 1);
  const start = { identifier: 1, clientX: 300, clientY: 200 };
  const moved = { ...start, clientX: 100 };
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [start], changedTouches: [] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [moved], changedTouches: [] }));
  doc.runTimers();
  assert.equal(doc.messages.some((message) => message.type === 'location'), false);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [moved] }));
  doc.frame(1000);
  doc.runTimers();
  assert.equal(doc.messages.filter((message) => message.type === 'location').length, 0,
    'gesture input does not report a committed location before the store command');
  doc.window.__reader.showPage(2, 1, 1);
  doc.frame(1000);
  doc.runTimers();
  doc.runTimers();
  assert.equal(doc.messages.filter((message) => message.type === 'location').length, 1);
});

test('a fresh navigation stays instant unless the animation key changes', () => {
  const doc = documentRuntime('paginated', 'slide');
  let transitions = 0;
  Object.assign(doc.document, {
    startViewTransition(callback: () => void) {
      transitions++;
      callback();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    },
  });
  doc.window.__reader.showPage(1, 0, 1, 4);
  assert.equal(transitions, 0, 'the first command after load is not animated');
  doc.window.__reader.showPage(3, 0, 1, 5);
  assert.equal(transitions, 0, 'a TOC jump with an unchanged animation key is instant');
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 3);
  doc.window.__reader.showPage(4, 1, 1, 6);
  assert.equal(transitions, 1, 'an explicit animated turn still transitions');
});
