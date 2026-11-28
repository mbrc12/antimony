import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readingRuntime } from '../reading-runtime';
import { initialPagingState, reducePagingState } from '../paging-state';

type Message = { type: string; href?: string; navigationRevision?: number; pages?: number; page?: number; top?: number; chapters?: number[]; offsets?: number[]; chapterFirstPage?: number[]; textPages?: boolean[]; chapter?: number; charOffset?: number; visibleEnd?: number; progress?: { mode: string; fraction?: number } };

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
  let position = 0;
  let caretNode: unknown = null;
  let caretOffset = 0;
  const viewport = {
    get scrollWidth() { return scrollWidth; },
    getBoundingClientRect: () => ({ width, left: 0, top: 0, bottom: 700 }),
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
  }) as unknown as EventTarget & { __reader: { showPage: (page: number, animKey?: number, direction?: number, revision?: number) => void; showScroll: (top: number) => void; setFlow: (value: object, revision?: number) => void; start: (revision: number) => void; syncNavigation: (revision: number) => void; setFont: (font: { faces: string; stack: string }) => void; measure: () => void; resolveAnchor: (anchor: string, chapter: number) => boolean; resolveOffset: (offset: number, chapter: number) => boolean } };
  // Text positions are modeled per character so tests can cover a node that
  // spans pages, as browser Range geometry does in the actual reader.
  let characterPage = (index: number) => Math.floor(index / 40);
  let laterChapterPage = 2;
  let imageChapterPage = 3;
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
    getClientRects: () => chapterRects,
    getBoundingClientRect: () => sectionBounds[0],
    parentNode: null as unknown,
  };
  const section2 = {
    nodeType: 1,
    tagName: 'SECTION',
    dataset: { chapter: '1' },
    childNodes: [paragraph2] as unknown[],
    getClientRects: () => [{ left: laterChapterPage * width, right: (laterChapterPage + 1) * width, width, top: 0, bottom: 700, height: 700 }],
    getBoundingClientRect: () => sectionBounds[1],
    parentNode: null as unknown,
  };
  const imageSection = {
    nodeType: 1,
    tagName: 'SECTION',
    dataset: { chapter: '2' },
    childNodes: [],
    getClientRects: () => [{ left: imageChapterPage * width, right: (imageChapterPage + 1) * width, width, top: 0, bottom: 700, height: 700 }],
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
    querySelectorAll: () => [section, section2, imageSection],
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
    caretRangeFromPoint: () => caretNode ? { startContainer: caretNode, startOffset: caretOffset } : null,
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
        getBoundingClientRect: () => ({ left: 0, top: startNode === text2 ? 850 : 20, right: 100, bottom: 870, width: 100, height: 20 }),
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
    innerWidth: 377, innerHeight: 700,
    getComputedStyle: () => ({ paddingTop: '0px' }),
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
    window, document, messages, viewport, scroller, vars, opacityChanges, contentStyle, image,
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
    textNodes: { first: text, second: text2 },
    setSectionBounds(chapter: number, bounds: typeof sectionBounds[number]) { sectionBounds[chapter] = bounds; },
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
  assert.ok(doc.rangeQueries < 40, `long text uses sublinear range queries, got ${doc.rangeQueries}`);
  assert.equal(map?.chapterFirstPage?.[0], 1, 'the first chapter begins on the first rendered page');
  assert.equal(doc.messages.some((message) => message.type === 'progress'), false);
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
  doc.frame(1000); // Complete the slide snap; deferred measurement is queued now.
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, initialMaps);
  doc.frame(1016);
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, initialMaps + 1,
    'all image loads during one gesture cause one post-settlement measurement');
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

test('anchor pages use document coordinates while horizontally scrolled', () => {
  const doc = documentRuntime('paginated');
  doc.setScrollLeft(2 * 377.28125);
  assert.equal(doc.window.__reader.resolveAnchor('duplicate', 1), true);
  const message = doc.messages.filter((item) => item.type === 'anchorPage').at(-1);
  assert.equal(message?.page, 5, 'the duplicate anchor in chapter 1 is used with document coordinates');
  assert.equal(message?.chapter, 1);
});

test('offset resolution is scoped to the requested chapter', () => {
  const doc = documentRuntime('continuous');
  assert.equal(doc.window.__reader.resolveOffset(0, 1), true);
  const message = doc.messages.find((item) => item.type === 'offsetScroll');
  assert.equal(message?.top, 800, 'zero offset lands at the chapter start before its first text');
  assert.equal(message?.chapter, 1);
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

test('successive drags settle to the final absolute page and synchronize native paging state', () => {
  const doc = documentRuntime('paginated');
  const width = 377.28125;
  const touch = (type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', x: number) => {
    const point = { identifier: 1, clientX: x, clientY: 200 };
    const event = Object.assign(new Event(type, { cancelable: true }), {
      touches: type === 'touchend' || type === 'touchcancel' ? [] : [point],
      changedTouches: type === 'touchend' || type === 'touchcancel' ? [point] : [],
    });
    doc.document.dispatchEvent(event);
  };

  doc.window.__reader.showPage(1);
  touch('touchstart', 300);
  touch('touchmove', 80);
  touch('touchend', 80);
  doc.frame(40); // First page snap is in flight, but not complete.
  assert.ok(doc.viewport.scrollLeft > 0 && doc.viewport.scrollLeft < width);

  // A new touch cancels the first snap. Its logical origin remains page 2,
  // despite the viewport still being between pages 1 and 2.
  touch('touchstart', 300);
  touch('touchmove', 80);
  const positionDuringDrag = doc.viewport.scrollLeft;
  doc.window.__reader.showPage(1); // stale native render queued before settlement
  assert.equal(doc.viewport.scrollLeft, positionDuringDrag, 'a stale native command cannot interrupt an active drag');
  touch('touchend', 80);
  doc.frame(1000);

  const settlement = doc.messages.filter((message) => message.type === 'pageSettled').at(-1);
  assert.equal(settlement?.page, 3);
  assert.equal(Math.round(doc.viewport.scrollLeft / width) + 1, 3);
  let native = initialPagingState;
  native = reducePagingState(native, { type: 'layout', pages: 29 });
  native = reducePagingState(native, { type: 'interaction' });
  native = reducePagingState(native, { type: 'resolvedPage', page: settlement!.page! });
  assert.equal(native.page, 3, 'React Native converges to the final document page');
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').length, 1,
    'the interrupted animation does not publish a stale page');
});

test('a small or cancelled follow-up gesture publishes the interrupted snap page', () => {
  const doc = documentRuntime('paginated');
  const touch = (type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', x: number) => {
    const point = { identifier: 1, clientX: x, clientY: 200 };
    doc.document.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      touches: type === 'touchend' || type === 'touchcancel' ? [] : [point],
      changedTouches: type === 'touchend' || type === 'touchcancel' ? [point] : [],
    }));
  };
  doc.window.__reader.showPage(1, 0, 1);
  touch('touchstart', 300);
  touch('touchmove', 80);
  touch('touchend', 80);
  doc.frame(40);

  touch('touchstart', 300);
  touch('touchcancel', 300);
  doc.frame(1000);

  const settlement = doc.messages.filter((message) => message.type === 'pageSettled').at(-1);
  assert.equal(settlement?.page, 2, 'the no-turn gesture still confirms the interrupted snap target');
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 2);
});

test('explicit native navigation supersedes an in-flight drag settlement', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(1, 0, 1);
  const touch = (type: 'touchstart' | 'touchmove' | 'touchend', x: number) => {
    const point = { identifier: 1, clientX: x, clientY: 200 };
    doc.document.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      touches: type === 'touchend' ? [] : [point],
      changedTouches: type === 'touchend' ? [point] : [],
    }));
  };
  touch('touchstart', 300);
  touch('touchmove', 80);
  touch('touchend', 80);
  doc.frame(40);
  doc.window.__reader.showPage(8, 1, 1);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 8,
    'a bumped native turn key marks an explicit command, not a stale acknowledgment');
  doc.frame(1000);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 8,
    'the cancelled snap cannot overwrite the explicit destination');
  assert.equal(doc.messages.some((message) => message.type === 'pageSettled'), false,
    'the superseded gesture does not publish a stale page');
});

test('drag progress previews follow page boundaries without repeated bridge messages', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(1, 0, 1);
  const touch = (type: 'touchstart' | 'touchmove' | 'touchend', x: number) => {
    const point = { identifier: 1, clientX: x, clientY: 200 };
    doc.document.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      touches: type === 'touchend' ? [] : [point],
      changedTouches: type === 'touchend' ? [point] : [],
    }));
  };

  touch('touchstart', 300);
  touch('touchmove', 80);
  touch('touchmove', 70);
  const previews = () => doc.messages.filter((message) => message.type === 'pagePreview');
  assert.deepEqual(previews().map((message) => message.page), [2], 'crossing into page 2 previews it once');
  assert.equal(doc.messages.some((message) => message.type === 'pageSettled'), false,
    'a preview does not commit the native page');
  touch('touchend', 70);
  assert.deepEqual(previews().map((message) => message.page), [2], 'the snap target does not repeat the same preview');
  doc.frame(1000);
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, 2);

  const cancelled = documentRuntime('paginated');
  cancelled.window.__reader.showPage(1, 0, 1);
  const cancelTouch = (type: 'touchstart' | 'touchmove' | 'touchcancel', x: number) => {
    const point = { identifier: 1, clientX: x, clientY: 200 };
    cancelled.document.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      touches: type === 'touchcancel' ? [] : [point],
      changedTouches: type === 'touchcancel' ? [point] : [],
    }));
  };
  cancelTouch('touchstart', 300);
  cancelTouch('touchmove', 80);
  cancelTouch('touchcancel', 80);
  assert.deepEqual(cancelled.messages.filter((message) => message.type === 'pagePreview').map((message) => message.page), [2, 1],
    'cancelling restores the original page progress preview');
  cancelled.frame(1000);
  assert.equal(cancelled.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, 1);
});

test('instant gesture release commits the target page without sliding', () => {
  const doc = documentRuntime('paginated', 'instant');
  doc.window.__reader.showPage(1);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  assert.equal(doc.viewport.scrollLeft, 0, 'instant mode does not move the page strip under the finger');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 2);
  assert.equal(doc.messages.filter((message) => message.type === 'pagePreview').at(-1)?.page, 2,
    'the destination is previewed on release even though progress stays still during the drag');
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, 2);
});

test('instant native navigation can supersede an active gesture with animKey -1', () => {
  const doc = documentRuntime('paginated', 'instant');
  doc.window.__reader.showPage(1, -1);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.window.__reader.showPage(1, -1);
  assert.equal(doc.viewport.scrollLeft, 0, 'a stale same-page acknowledgment does not cancel the gesture');
  doc.window.__reader.showPage(5, -1);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 5,
    'a changed native destination wins even though instant mode uses animKey -1');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 5);
});

test('fast-fade gesture without snapshots turns instantly without dimming', () => {
  const doc = documentRuntime('paginated', 'fade');
  doc.window.__reader.showPage(1);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  assert.equal(doc.viewport.scrollLeft, 0, 'fade mode does not move the page strip under the finger');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 2);
  assert.ok(doc.opacityChanges.every((value) => Number(value) === 1), 'the fallback never blanks or dims the page');
  assert.equal(doc.messages.filter((message) => message.type === 'pagePreview').at(-1)?.page, 2);
});

test('fast-fade swipe uses a snapshot without blanking content', async () => {
  const doc = documentRuntime('paginated', 'fade');
  let callback!: () => void;
  let resolve!: () => void;
  Object.assign(doc.document, {
    startViewTransition(update: () => void) {
      callback = update;
      return { ready: Promise.resolve(), finished: new Promise<void>((done) => { resolve = done; }) };
    },
  });
  doc.window.__reader.showPage(1);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  assert.equal(doc.viewport.scrollLeft, 0);
  callback();
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 2);
  assert.ok(doc.opacityChanges.every((value) => Number(value) === 1));
  doc.window.__reader.showPage(2);
  assert.equal(doc.messages.some((message) => message.type === 'pageSettled'), false, 'acknowledgment preserves the active transition');
  resolve();
  await new Promise((done) => setTimeout(done, 0));
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, 2);
});

test('fade and instant cancellation leave the page in place and restore origin progress', () => {
  for (const mode of ['instant', 'fade'] as const) {
    const doc = documentRuntime('paginated', mode);
    doc.window.__reader.showPage(1);
    const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
    doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
    doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
    assert.equal(doc.viewport.scrollLeft, 0, mode + ' keeps the page fixed before release');
    doc.document.dispatchEvent(Object.assign(new Event('touchcancel'), { touches: [], changedTouches: [point(80)] }));
    assert.equal(doc.viewport.scrollLeft, 0);
    assert.equal(doc.messages.some((message) => message.type === 'pagePreview'), false,
      'a cancelled non-slide gesture never previews a displaced page');
    assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, 1);
  }
});

test('cancelling a follow-up drag restores its interrupted snap target, not the older origin', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  doc.frame(40); // page 2 snap is in flight
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), {
    touches: [point(80), { ...point(90), identifier: 2 }],
  })); // multitouch abandonment uses the shared cancel-to-origin path
  doc.frame(1000);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 2);
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, 2);
});

test('a rapid follow-up slide starts from the completed snap in either direction', () => {
  for (const scenario of [
    { start: 1, firstEnd: 80, secondEnd: 520, expected: 1 },
    { start: 5, firstEnd: 520, secondEnd: 80, expected: 5 },
  ]) {
    const doc = documentRuntime('paginated', 'slide');
    const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
    doc.window.__reader.showPage(scenario.start, 0);
    const swipe = (from: number, to: number) => {
      doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(from)] }));
      doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(to)] }));
      doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(to)] }));
    };
    swipe(300, scenario.firstEnd);
    const firstTarget = scenario.start === 1 ? 2 : 4;
    doc.frame(40);
    assert.ok(doc.viewport.scrollLeft !== (firstTarget - 1) * 377.28125,
      'first snap is still in flight before the follow-up gesture');
    doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
    assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, firstTarget,
      'the second touchstart immediately completes the first snap before movement');
    doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(scenario.secondEnd)] }));
    doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(scenario.secondEnd)] }));
    assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, scenario.expected,
      'the second gesture starts from the first snap target and commits its own target');
    doc.frame(1000);
    assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, scenario.expected,
      'the invalidated first animation cannot overwrite the second target');
    assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, scenario.expected,
      'native navigation receives settlement for the second target');
  }
});

test('same-revision acknowledgment preserves a middle-page no-turn snap', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.setFlow({ readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' }, 7);
  doc.window.__reader.showPage(5, -1, 1, 7);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(260)] }));
  doc.frame(200); // let the short movement's velocity expire
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(260)] }));
  doc.frame(40);
  const inFlight = doc.viewport.scrollLeft;
  assert.ok(inFlight > (5 - 1) * 377.28125, 'the no-turn snap is moving back toward page five');
  doc.window.__reader.showPage(5, -1, 1, 7);
  assert.equal(doc.viewport.scrollLeft, inFlight,
    'an acknowledgment of the same page does not cancel its no-turn snap');
  doc.frame(1000);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 5);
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

test('cancelling a long drag from a middle page restores that same page', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(5, 0);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchcancel'), { touches: [], changedTouches: [point(80)] }));
  doc.frame(1000);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 5);
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, 5);
});

test('flow changes cancel an in-flight snap and normalize to the committed page', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(1, 0);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  doc.frame(40);
  assert.ok(doc.viewport.scrollLeft > 0);
  doc.window.__reader.setFlow({ readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'instant' });
  assert.equal(doc.viewport.scrollLeft, 0);
  doc.frame(1000);
  assert.equal(doc.viewport.scrollLeft, 0, 'the invalidated frame cannot move the page afterward');
});

test('multitouch and cross-axis abandonment restore the gesture origin', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (x: number, y = 200) => ({ identifier: 1, clientX: x, clientY: y });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(100)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(100), { ...point(110), identifier: 2 }] }));
  doc.frame(1000);
  assert.equal(doc.viewport.scrollLeft, 0);
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, 1);

  const verticalIntent = documentRuntime('paginated', 'slide', 'vertical');
  verticalIntent.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(200, 300)] }));
  verticalIntent.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(200, 80)] }));
  assert.ok(verticalIntent.viewport.scrollLeft > 0, 'the configured page axis is vertical');
  verticalIntent.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(200, 80)] }));
  verticalIntent.frame(1000);
  assert.equal(Math.round(verticalIntent.viewport.scrollLeft / 377.28125) + 1, 2);
});

test('paginated offset lookup does not override native page navigation', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  doc.frame(40);
  const inFlight = doc.viewport.scrollLeft;
  assert.ok(inFlight > 0 && inFlight < 377.28125);
  assert.equal(doc.window.__reader.resolveOffset(39, 0), true);
  assert.equal(doc.viewport.scrollLeft, inFlight,
    'resolving the offset already targeted by the gesture must not rewind or cancel its motion');
  doc.frame(1000);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 2);
});

test('anchor resolution cancels active gesture ownership', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(5, 0);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  doc.window.__reader.resolveAnchor('duplicate', 1);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 5,
    'anchor lookup starts from a normalized native page, not a partial drag');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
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

test('momentum-accepted short flick suppresses the synthetic click', () => {
  const doc = documentRuntime('paginated', 'instant');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, -1);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(270)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(270)] }));
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, 2,
    'velocity accepts a turn despite travel shorter than the distance threshold');
  doc.clickLink(270, 200);
  assert.equal(doc.messages.some((message) => message.type === 'link'), false);
});

test('a hold after a movement expires velocity before release', () => {
  const doc = documentRuntime('paginated', 'instant');
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.window.__reader.showPage(1, -1);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(270)] }));
  doc.frame(250); // No recent movement sample: the old flick velocity is stale.
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(270)] }));
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').at(-1)?.page, 1);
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

test('slide gesture never starts a snapshot transition and settles once by interpolation', () => {
  const doc = documentRuntime('paginated', 'slide');
  let transitionCount = 0;
  Object.assign(doc.document, {
    startViewTransition(callback: () => void) {
      transitionCount++;
      callback();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    },
  });
  doc.window.__reader.showPage(1);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }));
  assert.equal(doc.viewport.scrollLeft, 220, 'slide mode follows the finger and previews live progress');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  assert.equal(transitionCount, 0, 'gesture settlement must not layer a snapshot animation over the drag');
  assert.equal(doc.viewport.scrollLeft, 220, 'settlement starts at the finger release position');
  doc.frame(40);
  assert.ok(doc.viewport.scrollLeft > 220 && doc.viewport.scrollLeft < 377.28125,
    'the page advances through one smooth scroll interpolation');
  doc.frame(1000);
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, 2);
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').length, 1);
  doc.frame(2000);
  assert.equal(doc.messages.filter((message) => message.type === 'pageSettled').length, 1);
});

test('continuous scrolling only reports position and never requests a chapter', () => {
  const doc = documentRuntime('continuous');
  doc.scroller.scrollTop = 1200;
  doc.window.dispatchEvent(new Event('scroll'));
  assert.equal(doc.messages.filter((message) => message.type === 'progress').at(-1)?.progress?.fraction, 1);
  assert.equal(doc.messages.some((message) => message.type === 'chapter'), false);
});

test('a pending location report does not report an uncommitted drag preview', () => {
  const doc = documentRuntime('paginated', 'slide', 'horizontal', true);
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
