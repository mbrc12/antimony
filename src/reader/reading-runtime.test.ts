import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readingRuntime } from './reading-runtime';

type Message = { type: string; pages?: number; progress?: { mode: string; fraction?: number } };

/** A minimal DOM for testing the document's stateless measurement and commands. */
function documentRuntime(mode: 'paginated' | 'continuous') {
  let width = 377.28125;
  let scrollWidth = 10941;
  let position = 0;
  const viewport = {
    get scrollWidth() { return scrollWidth; },
    getBoundingClientRect: () => ({ width, left: 0, top: 0, bottom: 700 }),
    get scrollLeft() { return position; },
    set scrollLeft(value: number) { position = Math.max(0, Math.min(value, scrollWidth - width)); },
  };
  const scroller = { scrollTop: 0, scrollHeight: 1900, clientHeight: 700 };
  const vars = new Map<string, string>();
  const messages: Message[] = [];
  const root = {
    dataset: { readingMode: mode, startAt: 'end' },
    style: { setProperty: (key: string, value: string) => vars.set(key, value) },
  };
  const window = Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: true }),
    getSelection: () => null,
    ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) },
  }) as unknown as EventTarget & { __reader: { showPage: (page: number) => void; setFlow: (value: object) => void } };
  const document = Object.assign(new EventTarget(), {
    documentElement: root,
    scrollingElement: scroller,
    getElementById: (id: string) => id === 'reader-scroll' ? viewport : {},
    images: [],
  });
  runInNewContext(readingRuntime({ readingMode: mode, pageDirection: 'horizontal', pageTransition: 'instant' }), {
    document, window, setTimeout: () => {}, clearTimeout: () => {},
    requestAnimationFrame: (callback: () => void) => callback(), cancelAnimationFrame: () => {},
  });
  return {
    window, document, messages, viewport, scroller, vars,
    resize(nextWidth: number, nextScrollWidth: number) {
      width = nextWidth;
      scrollWidth = nextScrollWidth;
      window.dispatchEvent(new Event('resize'));
    },
  };
}

test('the document measures fractional-width columns without choosing a page', () => {
  const doc = documentRuntime('paginated');
  assert.equal(doc.viewport.scrollLeft, 0, 'even end entry is chosen by React Native');
  assert.equal(doc.vars.get('--page-width'), '377.28125px');
  assert.equal(doc.messages.find((message) => message.type === 'layout')?.pages, 29);
  assert.equal(doc.messages.some((message) => message.type === 'progress'), false);
});

test('only explicit page commands move the paginated viewport', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(28);
  assert.ok(Math.abs(doc.viewport.scrollLeft - 27 * 377.28125) < 1);
  const position = doc.viewport.scrollLeft;
  doc.resize(377.28125, 10941);
  assert.equal(doc.viewport.scrollLeft, position, 'remeasure does not pick or change a page');
  const start = { identifier: 1, clientX: 100, clientY: 200 };
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [start] }));
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [{ ...start, clientX: 220 }] }));
  assert.equal(doc.viewport.scrollLeft, position, 'document touch listeners do not turn pages');
  assert.equal(doc.messages.some((message) => message.type === 'chapter'), false);
});

test('continuous scrolling only reports position and never requests a chapter', () => {
  const doc = documentRuntime('continuous');
  doc.scroller.scrollTop = 1200;
  doc.window.dispatchEvent(new Event('scroll'));
  assert.equal(doc.messages.filter((message) => message.type === 'progress').at(-1)?.progress?.fraction, 1);
  assert.equal(doc.messages.some((message) => message.type === 'chapter'), false);
});
