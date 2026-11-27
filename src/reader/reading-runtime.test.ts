import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readingRuntime } from './reading-runtime';

// Run the reader script with just the DOM surface it uses for navigation.
// In particular, deliver scroll events even when the app sets scrollTop.
function continuousChapter({ startAt = 'start', limit = 1200 } = {}) {
  const scroller = { scrollTop: 0, scrollHeight: 700 + limit, clientHeight: 700 };
  const directions: number[] = [];
  const window = Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: false }),
    getSelection: () => null,
    ReactNativeWebView: {
      postMessage(message: string) {
        const event = JSON.parse(message);
        if (event.type === 'chapter') directions.push(event.direction);
      },
    },
  });
  const document = Object.assign(new EventTarget(), {
    documentElement: { dataset: { startAt } },
    scrollingElement: scroller,
    getElementById: () => ({}),
    images: [],
  });
  runInNewContext(readingRuntime({
    readingMode: 'continuous', pageDirection: 'vertical', pageTransition: 'instant',
  }), {
    document, window,
    setTimeout: () => {},
    clearTimeout: () => {},
    requestAnimationFrame: (callback: () => void) => callback(),
    cancelAnimationFrame: () => {},
  });

  function scrollTo(top: number) {
    scroller.scrollTop = top;
    window.dispatchEvent(new Event('scroll'));
  }

  function swipe(dx: number, dy: number, scrollTop = scroller.scrollTop) {
    const start = { identifier: 1, clientX: 180, clientY: 300 };
    const end = { identifier: 1, clientX: start.clientX + dx, clientY: start.clientY + dy };
    document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [start] }));
    if (scrollTop !== scroller.scrollTop) scrollTo(scrollTop);
    document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [end] }));
  }

  function reflow(nextLimit: number) {
    scroller.scrollHeight = scroller.clientHeight + nextLimit;
    window.dispatchEvent(new Event('resize'));
  }

  return { scroller, directions, scrollTo, swipe, reflow };
}

test('landing at the previous chapter’s end does not send a forward request', () => {
  const chapter = continuousChapter({ startAt: 'end' });
  assert.equal(chapter.scroller.scrollTop, 1200);
  chapter.scrollTo(1200); // The browser dispatches scroll after the initial landing.
  assert.deepEqual(chapter.directions, []);

  chapter.reflow(1320);
  assert.equal(chapter.scroller.scrollTop, 1320, 'stay at the end while layout settles');
  chapter.scrollTo(1320);
  assert.deepEqual(chapter.directions, []);

  chapter.swipe(0, 120, 1020);
  chapter.reflow(1380);
  assert.equal(chapter.scroller.scrollTop, 1020, 'do not repin after the reader scrolls inward');
  assert.deepEqual(chapter.directions, []);
});

test('reaching the bottom does not advance until a new outward swipe starts there', () => {
  const chapter = continuousChapter();
  chapter.scrollTo(1020);
  chapter.swipe(0, -120, 1200);
  assert.deepEqual(chapter.directions, []);
  chapter.swipe(0, -120);
  assert.deepEqual(chapter.directions, [1]);
});

test('the top only accepts an outward vertical swipe that started there', () => {
  const chapter = continuousChapter();
  chapter.scrollTo(150);
  chapter.swipe(0, 120, 0);
  chapter.swipe(120, 30);
  chapter.swipe(0, -120);
  assert.deepEqual(chapter.directions, []);
  chapter.swipe(0, 120);
  assert.deepEqual(chapter.directions, [-1]);
});

test('a chapter that fits the viewport can be left in either direction', () => {
  const next = continuousChapter({ limit: 0 });
  next.swipe(0, -120);
  assert.deepEqual(next.directions, [1]);
  const previous = continuousChapter({ limit: 0 });
  previous.swipe(0, 120);
  assert.deepEqual(previous.directions, [-1]);
});
