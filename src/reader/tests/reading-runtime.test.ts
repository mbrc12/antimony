import assert from 'node:assert/strict';
import { test } from 'node:test';
import { documentRuntime } from './document-runtime-fixture';

test('image loading ends only on that image load/error or explicit unavailable notification', async () => {
  const doc = documentRuntime('paginated');
  await doc.window.__reader.setImages([{ path: 'images/test.svg', dataUrl: 'data:image/svg+xml;base64,AA==' }]);
  assert.equal(doc.image.getAttribute('data-image-loading'), 'true', 'batch/decode acknowledgement does not control the marker');
  doc.image.dispatchEvent(new Event('load'));
  assert.equal(doc.image.getAttribute('data-image-loading'), null);

  doc.imageAttributes.set('data-image-loading', 'true');
  doc.image.dispatchEvent(new Event('error'));
  assert.equal(doc.image.getAttribute('data-image-loading'), null);

  doc.imageAttributes.set('data-image-loading', 'true');
  doc.window.__reader.markImagesUnavailable(['images/test.svg']);
  assert.equal(doc.image.getAttribute('data-image-loading'), null);
});

test('startup waits for web fonts before announcing ready or measuring pages', () => {
  let releaseFonts!: () => void;
  const doc = documentRuntime(
    'paginated',
    'slide',
    'horizontal',
    false,
    (callback) => {
      releaseFonts = callback;
    },
    false,
  );
  assert.equal(
    doc.messages.some((message) => message.type === 'ready' || message.type === 'pages'),
    false,
  );
  releaseFonts();
  assert.equal(
    doc.messages.some((message) => message.type === 'ready'),
    true,
  );
  assert.equal(
    doc.messages.some((message) => message.type === 'pages'),
    false,
  );
  doc.window.__reader.prepareLayout({
    layoutRevision: 0,
    navigationRevision: 9,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  releaseFonts();
  assert.equal(doc.messages.find((message) => message.type === 'pages')?.navigationRevision, 9);
  assert.equal(
    doc.messages.some((message) => message.type === 'fontReady'),
    true,
  );
});

test('paginated preparation can select a distant chapter window and retains hidden digest lengths', () => {
  const doc = documentRuntime('paginated');
  const prepareLayout = doc.window.__reader.prepareLayout as unknown as (command: {
    layoutRevision: number; navigationRevision: number;
    flow: { readingMode: 'paginated' | 'continuous'; pageDirection: 'horizontal'; pageTransition: 'instant' };
    vars: Record<string, string>; font: { faces: string; stack: string }; windowChapter?: number;
  }) => void;
  prepareLayout({
    layoutRevision: 1, navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'instant' },
    vars: {}, font: { faces: '', stack: 'serif' }, windowChapter: 2,
  });
  const measured = doc.messages.findLast((message) => message.type === 'pages');
  assert.ok(measured?.type === 'pages');
  assert.ok((measured as unknown as { chapterLengths: number[] }).chapterLengths[0] > 0,
    'hidden chapter text remains part of the digest map');
});

test('crossing a chapter settles first, rebases synchronously, then posts the pageWindow map', () => {
  const doc = documentRuntime('paginated', 'slide');
  const prepareLayout = doc.window.__reader.prepareLayout as unknown as (command: {
    layoutRevision: number; navigationRevision: number;
    flow: { readingMode: 'paginated'; pageDirection: 'horizontal'; pageTransition: 'slide' };
    vars: Record<string, string>; font: { faces: string; stack: string }; windowChapter?: number;
  }) => void;
  prepareLayout({
    layoutRevision: 0, navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {}, font: { faces: '', stack: 'serif' }, windowChapter: 0,
  });
  doc.window.__reader.showPage(2, 0);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(10);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }));
  doc.frame(1000);
  const turn = doc.messages.findIndex((message) => message.type === 'pageTurn' && message.phase === 'settled');
  const windowMessage = doc.messages.findIndex((message) => message.type === 'pageWindow');
  assert.ok(turn >= 0);
  assert.ok(windowMessage > turn, 'pageWindow follows the settled turn');
  const rebased = doc.messages[windowMessage];
  assert.equal(rebased?.type, 'pageWindow');
  assert.ok((rebased?.page ?? 0) > 0);
  assert.ok((rebased?.pages ?? 0) > 0);
  assert.ok(Array.isArray(rebased?.chapters));
  assert.equal(doc.viewport.scrollLeft, ((rebased?.page ?? 1) - 1) * 377.28125);
});

test('boundary swipe waits for chapter image error then resumes and rebases after settlement', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.windowImageAttributes.set('data-image-loading', 'true');
  const prepareLayout = doc.window.__reader.prepareLayout as unknown as (command: {
    layoutRevision: number; navigationRevision: number;
    flow: { readingMode: 'paginated'; pageDirection: 'horizontal'; pageTransition: 'slide' };
    vars: Record<string, string>; font: { faces: string; stack: string }; windowChapter?: number;
  }) => void;
  prepareLayout({ layoutRevision: 0, navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {}, font: { faces: '', stack: 'serif' }, windowChapter: 0 });
  doc.window.__reader.showPage(2, 0);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(10);
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), {
    touches: [point(80)], preventDefault() {},
  }));
  assert.equal(doc.viewport.scrollLeft, 377.28125, 'drag motion cannot enter an unready destination');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }));
  assert.equal(doc.viewport.scrollLeft, 377.28125, 'the unready destination leaves the current page in place');
  assert.equal(doc.messages.some((message) => message.type === 'pageTurn' && message.phase === 'settled'), false);
  doc.windowImage.dispatchEvent(new Event('error'));
  doc.frame(16);
  const geometry = doc.messages.findLast((message) => message.type === 'geometryChanged');
  assert.ok(geometry, 'visible image settlement requests a fresh map');
  assert.equal(doc.messages.some((message) => message.type === 'pageTurn' && message.phase === 'start'), false,
    'a stale page number is not resumed before remeasurement');
  // Native has reduced layout-invalidated to navigation 1, while the browser is still at 0.
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 1 });
  prepareLayout({ layoutRevision: 1, navigationRevision: 1,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {}, font: { faces: '', stack: 'serif' }, windowChapter: 0 });
  doc.window.__reader.showPage(2, 0, 1, 1);
  assert.equal(doc.messages.some((message) => message.type === 'pageTurn' && message.phase === 'start'), true,
    'the preserved direction resumes after the new page placement');
  doc.frame(1000);
  const settled = doc.messages.findLast((message) => message.type === 'pageTurn' && message.phase === 'settled');
  assert.ok(settled);
  assert.equal(settled.page, 3, 'the stored direction resolves from the reflowed current page');
  assert.equal(doc.windowImage.getAttribute('data-image-loading'), null);
});

test('slow dragged release below the turn threshold slides back before reporting its location', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(1, 0);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.setTime(200);
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), {
    touches: [point(275)], preventDefault() {},
  }));
  assert.ok(doc.viewport.scrollLeft > 0);
  const priorLocations = doc.messages.filter((message) => message.type === 'location').length;
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(275)] }));
  assert.ok(doc.viewport.scrollLeft > 0, 'the drag animates back instead of stopping between pages');
  assert.equal(doc.messages.filter((message) => message.type === 'location').length, priorLocations,
    'the location is not reported before the snap finishes');
  doc.frame(240);
  assert.ok(doc.viewport.scrollLeft > 0 && doc.viewport.scrollLeft < 25);
  doc.frame(1000);
  assert.equal(doc.viewport.scrollLeft, 0);
  assert.equal(doc.messages.some((message) => message.type === 'pageTurn'), false);
  assert.ok(doc.messages.some((message) => message.type === 'location'));
});

test('instant explicit showPage recenters an already-measured chapter before the next swipe', () => {
  const doc = documentRuntime('paginated', 'slide');
  const prepareLayout = doc.window.__reader.prepareLayout as unknown as (command: {
    layoutRevision: number; navigationRevision: number;
    flow: { readingMode: 'paginated'; pageDirection: 'horizontal'; pageTransition: 'slide' };
    vars: Record<string, string>; font: { faces: string; stack: string }; windowChapter?: number;
  }) => void;
  prepareLayout({ layoutRevision: 0, navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {}, font: { faces: '', stack: 'serif' }, windowChapter: 0 });
  const original = doc.messages.findLast((message) => message.type === 'pages');
  assert.ok(original?.type === 'pages');
  assert.ok(original.chapters);
  const chapterOnePages = original.chapters.flatMap((chapter, index) => chapter === 1 ? [index + 1] : []);
  const targetPage = Math.max(...chapterOnePages);
  assert.ok(targetPage > 0);
  doc.window.__reader.showPage(targetPage, 0, 1, 1);
  const appliedIndex = doc.messages.findLastIndex((message) => message.type === 'pageApplied');
  const windowIndex = doc.messages.findLastIndex((message) => message.type === 'pageWindow');
  assert.ok(windowIndex > appliedIndex, 'pageApplied is delivered before the rebased measurement');
  const windowMessage = doc.messages[windowIndex];
  assert.equal(windowMessage?.type, 'pageWindow');
  assert.ok((windowMessage?.chapterFirstPage?.[2] ?? 0) > 0, 'the next chapter is now measured and visible');
  assert.equal(doc.viewport.scrollLeft, ((windowMessage?.page ?? 1) - 1) * 377.28125);

  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(10);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }));
  assert.ok(doc.messages.some((message) => message.type === 'pageTurn' && message.phase === 'start'),
    'the next swipe is not stuck at the old window edge');
});

test('newer explicit navigation cancels a captured pending boundary direction', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.windowImageAttributes.set('data-image-loading', 'true');
  const prepareLayout = doc.window.__reader.prepareLayout as unknown as (command: {
    layoutRevision: number; navigationRevision: number;
    flow: { readingMode: 'paginated'; pageDirection: 'horizontal'; pageTransition: 'slide' };
    vars: Record<string, string>; font: { faces: string; stack: string }; windowChapter?: number;
  }) => void;
  prepareLayout({ layoutRevision: 0, navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {}, font: { faces: '', stack: 'serif' }, windowChapter: 0 });
  doc.window.__reader.showPage(2, 0);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(10);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }));
  doc.windowImage.dispatchEvent(new Event('error'));
  doc.frame(16);
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 1 });
  doc.window.__reader.syncNavigation(2);
  prepareLayout({ layoutRevision: 2, navigationRevision: 2,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {}, font: { faces: '', stack: 'serif' }, windowChapter: 0 });
  doc.window.__reader.showPage(2, 0, 1, 2);
  doc.frame(1000);
  assert.equal(doc.messages.some((message) => message.type === 'pageTurn' && message.phase === 'start'), false);
});

test('stale capture revisions are rejected after browser navigation advances', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.prepareLayout({ layoutRevision: 2, navigationRevision: 2,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'instant' },
    vars: {}, font: { faces: '', stack: 'serif' } });
  const before = doc.messages.filter((message) => message.type === 'layoutCapture').length;
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 1 });
  assert.equal(doc.messages.filter((message) => message.type === 'layoutCapture').length, before);
});

test('marking a pending chapter image unavailable resumes its queued boundary turn', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.windowImageAttributes.set('data-image-loading', 'true');
  doc.window.__reader.prepareLayout({ layoutRevision: 0, navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {}, font: { faces: '', stack: 'serif' } });
  doc.window.__reader.showPage(2, 0);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(10);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }));
  doc.window.__reader.markImagesUnavailable(['images/window.svg']);
  assert.equal(doc.messages.filter((message) => message.type === 'pageTurn' && message.phase === 'start').length, 1);
  doc.frame(1000);
  assert.equal(doc.messages.filter((message) => message.type === 'pageTurn' && message.phase === 'settled').length, 1);
});

test('finishMotion cancels an unstarted queued boundary turn', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.windowImageAttributes.set('data-image-loading', 'true');
  doc.window.__reader.prepareLayout({ layoutRevision: 0, navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {}, font: { faces: '', stack: 'serif' } });
  doc.window.__reader.showPage(2, 0);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(10);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }));
  doc.window.__reader.finishMotion({ requestId: 99 });
  doc.windowImage.dispatchEvent(new Event('load'));
  doc.frame(1000);
  assert.equal(doc.messages.some((message) => message.type === 'pageTurn' && message.phase === 'start'), false);
  assert.equal(doc.messages.some((message) => message.type === 'pageWindow'), false);
  assert.ok(doc.messages.some((message) => message.type === 'motionFinished' && message.requestId === 99));
});

test('image mutation of a visible chapter is deferred until the active slide ends', async () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.prepareLayout({ layoutRevision: 0, navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {}, font: { faces: '', stack: 'serif' } });
  doc.window.__reader.showPage(2, 0);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  const applied = doc.window.__reader.setImages([{ path: 'images/window.svg', dataUrl: 'data:image/svg+xml;base64,AA==' }]);
  assert.equal(doc.windowImage.getAttribute('src'), null);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }));
  doc.frame(1000);
  await applied;
  assert.equal(doc.windowImage.getAttribute('src'), 'data:image/svg+xml;base64,AA==');
});

test('continuous preparation displays only the target chapter', () => {
  const doc = documentRuntime('paginated');
  const prepareLayout = doc.window.__reader.prepareLayout as unknown as (command: {
    layoutRevision: number; navigationRevision: number;
    flow: { readingMode: 'paginated' | 'continuous'; pageDirection: 'horizontal'; pageTransition: 'instant' };
    vars: Record<string, string>; font: { faces: string; stack: string }; windowChapter?: number;
  }) => void;
  const prepare = (mode: 'paginated' | 'continuous', revision: number, windowChapter?: number) =>
    prepareLayout({
      layoutRevision: revision, navigationRevision: 0,
      flow: { readingMode: mode, pageDirection: 'horizontal', pageTransition: 'instant' },
      vars: {}, font: { faces: '', stack: 'serif' }, windowChapter,
    });
  prepare('paginated', 1, 2);
  prepare('continuous', 2, 1);
  assert.deepEqual(doc.sections.map((section) => section.hidden), [true, false, true]);
  assert.ok(doc.messages.some((message) => message.type === 'continuousLayout'));
});

test('continuous preparation waits for target chapter images before measuring', () => {
  const doc = documentRuntime('continuous');
  doc.windowImageAttributes.set('data-image-loading', 'true');
  const before = doc.messages.filter((message) => message.type === 'continuousLayout').length;
  doc.window.__reader.prepareLayout({
    layoutRevision: 1, navigationRevision: 1, windowChapter: 1,
    flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'instant' },
    vars: {}, font: { faces: '', stack: 'serif' },
  });
  assert.equal(doc.messages.filter((message) => message.type === 'continuousLayout').length, before);
  assert.deepEqual(doc.sections.map((section) => section.hidden), [false, true, true]);
  doc.windowImage.dispatchEvent(new Event('load'));
  assert.equal(doc.messages.filter((message) => message.type === 'continuousLayout').length, before + 1);
  assert.deepEqual(doc.sections.map((section) => section.hidden), [true, false, true]);
});

test('unavailable target images release a waiting continuous chapter', () => {
  const doc = documentRuntime('continuous');
  doc.windowImageAttributes.set('data-image-loading', 'true');
  const before = doc.messages.filter((message) => message.type === 'continuousLayout').length;
  doc.window.__reader.prepareLayout({
    layoutRevision: 1, navigationRevision: 1, windowChapter: 1,
    flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'instant' },
    vars: {}, font: { faces: '', stack: 'serif' },
  });
  doc.window.__reader.markImagesUnavailable(['images/window.svg']);
  assert.equal(doc.messages.filter((message) => message.type === 'continuousLayout').length, before + 1);
  assert.deepEqual(doc.sections.map((section) => section.hidden), [true, false, true]);
});

test('a newer chapter target supersedes a preparation waiting for images', () => {
  const doc = documentRuntime('continuous');
  doc.windowImageAttributes.set('data-image-loading', 'true');
  const flow = { readingMode: 'continuous' as const, pageDirection: 'horizontal' as const, pageTransition: 'instant' as const };
  doc.window.__reader.prepareLayout({ layoutRevision: 1, navigationRevision: 1, windowChapter: 1,
    flow, vars: {}, font: { faces: '', stack: 'serif' } });
  doc.window.__reader.prepareLayout({ layoutRevision: 2, navigationRevision: 2, windowChapter: 2,
    flow, vars: {}, font: { faces: '', stack: 'serif' } });
  assert.deepEqual(doc.sections.map((section) => section.hidden), [true, true, false]);
  doc.windowImage.dispatchEvent(new Event('load'));
  assert.deepEqual(doc.sections.map((section) => section.hidden), [true, true, false]);
  assert.equal(doc.messages.findLast((message) => message.type === 'continuousLayout')?.navigationRevision, 2);
});

test('atomic preparation applies font, flow, variables, and a fresh geometry revision together', () => {
  const doc = documentRuntime('paginated');
  const before = doc.messages.filter((message) => message.type === 'pages').length;
  doc.window.__reader.prepareLayout({
    layoutRevision: 4,
    navigationRevision: 2,
    flow: { readingMode: 'continuous', pageDirection: 'vertical', pageTransition: 'fade' },
    vars: { '--font-size': '20px' },
    font: { faces: '@font-face {}', stack: 'Reader-Other, serif' },
  });
  assert.ok(doc.messages.filter((message) => message.type === 'continuousLayout').length > 0);
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, before);
  assert.equal(doc.vars.get('--font-family'), 'Reader-Other, serif');
  assert.equal(doc.vars.get('--font-size'), '20px');
  assert.equal(
    doc.messages.filter((message) => message.type === 'continuousLayout').at(-1)?.layoutRevision,
    4,
  );
});

test('atomic preparation waits for selected font before measuring the supplied layout', () => {
  const callbacks: (() => void)[] = [];
  const doc = documentRuntime('paginated', 'slide', 'horizontal', false, (callback) =>
    callbacks.push(callback),
  );
  const before = doc.messages.filter((message) => message.type === 'pages').length;
  doc.window.__reader.prepareLayout({
    layoutRevision: 4,
    navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: { '--font-size': '20px' },
    font: { faces: '@font-face {}', stack: 'Reader-Other, serif' },
  });
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, before);
  callbacks.at(-1)?.();
  assert.equal(doc.messages.filter((message) => message.type === 'pages').at(-1)?.layoutRevision, 4);
});

test('atomic preparation supersedes an earlier font callback and measures only the latest size', () => {
  const callbacks: (() => void)[] = [];
  const doc = documentRuntime(
    'paginated',
    'slide',
    'horizontal',
    false,
    (callback) => callbacks.push(callback),
    false,
  );
  const api = doc.window.__reader;
  api.prepareLayout({
    layoutRevision: 0,
    navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  callbacks.shift()?.(); // installation's initial ready callback
  doc.messages.length = 0;
  api.prepareLayout({
    layoutRevision: 1,
    navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '@font-face { }', stack: 'First, serif' },
  });
  api.prepareLayout({
    layoutRevision: 2,
    navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: { '--font-size': '20px' },
    font: { faces: '@font-face { }', stack: 'Second, serif' },
  });
  callbacks[1]();
  assert.equal(
    doc.messages.some((message) => message.type === 'pages'),
    false,
    'the superseded readiness callback cannot measure',
  );
  callbacks[2]();
  assert.equal(doc.messages.filter((message) => message.type === 'pages').at(-1)?.layoutRevision, 2);
  assert.equal(doc.vars.get('--font-size'), '20px');
  assert.equal(doc.vars.get('--font-family'), 'Second, serif');
});

test('capture emits the current text midpoint before applying new layout variables', () => {
  const doc = documentRuntime('continuous', 'slide', 'horizontal', false, undefined, false);
  doc.window.__reader.prepareLayout({
    layoutRevision: 0,
    navigationRevision: 0,
    flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  doc.messages.length = 0;
  doc.window.__reader.capturePosition({ layoutRevision: 3, navigationRevision: 0 });
  const capture = doc.messages.find((message) => message.type === 'layoutCapture');
  assert.equal(doc.vars.has('--font-size'), false, 'capture does not apply layout variables');
  doc.window.__reader.prepareLayout({
    layoutRevision: 3,
    navigationRevision: 0,
    flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: { '--font-size': '24px' },
    font: { faces: '', stack: 'serif' },
  });
  assert.ok(capture);
  assert.equal(
    capture?.location,
    null,
    'capture does not invent a text offset when caret geometry is unavailable',
  );
  assert.equal(doc.vars.get('--font-size'), '24px');
  assert.ok(
    doc.messages.indexOf(capture!) <
      doc.messages.findIndex((message) => message.type === 'pages' || message.type === 'continuousLayout'),
  );
});

test('capture settles an active swipe to its committed page before sampling', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(2, 0);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(
    Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }),
  );
  doc.setTime(200);
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  const capture = doc.messages.filter((message) => message.type === 'layoutCapture').at(-1);
  assert.ok(capture, 'capture is emitted while handling the active gesture');
  assert.equal(
    doc.viewport.scrollLeft,
    377.28125,
    'cancelled local drag returns to its committed page before capture',
  );
});

test('capture always completes with a null location when current geometry is unavailable', () => {
  const doc = documentRuntime('paginated', 'slide', 'horizontal', false, undefined, false);
  doc.window.__reader.capturePosition({ layoutRevision: 8, navigationRevision: 12 });
  const capture = doc.messages.filter((message) => message.type === 'layoutCapture').at(-1);
  assert.equal(capture?.type, 'layoutCapture');
  assert.equal(capture?.layoutRevision, 8);
  assert.equal(capture?.navigationRevision, 12);
  assert.equal(capture?.location, null);
});

test('geometry signals during preparation defer until fonts are ready without preparation-only events', () => {
  const callbacks: (() => void)[] = [];
  const doc = documentRuntime(
    'paginated',
    'slide',
    'horizontal',
    false,
    (callback) => callbacks.push(callback),
    false,
  );
  doc.window.__reader.prepareLayout({
    layoutRevision: 0,
    navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  callbacks[1]?.(); // initial preparation; callbacks[0] is install readiness
  doc.window.__reader.showPage(1, 0);
  const initial = doc.messages.filter((message) => message.type === 'geometryChanged').length;
  doc.window.__reader.prepareLayout({
    layoutRevision: 1,
    navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  doc.image.dispatchEvent(new Event('load'));
  doc.frame(16);
  assert.equal(doc.messages.filter((message) => message.type === 'geometryChanged').length, initial);
  callbacks[2]?.();
  doc.frame(32);
  assert.equal(doc.messages.filter((message) => message.type === 'geometryChanged').length, initial + 1);
});

test('atomic preparation ignores readiness after navigation has advanced', () => {
  let ready!: () => void;
  const doc = documentRuntime(
    'paginated',
    'slide',
    'horizontal',
    false,
    (callback) => {
      ready = callback;
    },
    false,
  );
  const api = doc.window.__reader;
  api.prepareLayout({
    layoutRevision: 0,
    navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  ready();
  doc.messages.length = 0;
  api.prepareLayout({
    layoutRevision: 1,
    navigationRevision: 2,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  api.syncNavigation(3);
  ready();
  assert.equal(
    doc.messages.some((message) => message.type === 'pages'),
    false,
  );
});

test('image load during atomic preparation cannot trigger intermediate geometry', () => {
  let ready!: () => void;
  const doc = documentRuntime(
    'paginated',
    'slide',
    'horizontal',
    false,
    (callback) => {
      ready = callback;
    },
    false,
  );
  doc.window.__reader.prepareLayout({
    layoutRevision: 0,
    navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  ready();
  const before = doc.messages.filter((message) => message.type === 'pages').length;
  doc.window.__reader.prepareLayout({
    layoutRevision: 1,
    navigationRevision: 0,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: { '--font-size': '20px' },
    font: { faces: '', stack: 'serif' },
  });
  doc.image.dispatchEvent(new Event('load'));
  doc.frame(16);
  assert.equal(doc.messages.filter((message) => message.type === 'pages').length, before);
  ready();
  assert.equal(doc.messages.filter((message) => message.type === 'pages').at(-1)?.layoutRevision, 1);
});

test('flow remeasurement carries the store layout revision', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.prepareLayout({
    layoutRevision: 9,
    navigationRevision: 2,
    flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  assert.equal(
    doc.messages.filter((message) => message.type === 'continuousLayout').at(-1)?.layoutRevision,
    9,
  );
});

test('continuous layout emits absolute chapter starts, chapter-scoped anchors, and digest lengths together', () => {
  const doc = documentRuntime('continuous', 'slide', 'horizontal', false, undefined, false);
  doc.setPaddingTop(12);
  doc.setMeasuredElements(
    2,
    [],
    [
      {
        nodeType: 1,
        tagName: 'A',
        childNodes: [],
        getAttribute: (name: string) => (name === 'id' ? 'section' : name === 'name' ? 'legacy-name' : null),
        getClientRects: () => [{ left: 0, right: 0, width: 0, top: 1225, bottom: 1225, height: 0 }],
      },
    ],
  );
  doc.window.__reader.prepareLayout({
    layoutRevision: 0,
    navigationRevision: 4,
    windowChapter: 2,
    flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'slide' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  const layout = doc.messages.find((message) => message.type === 'continuousLayout');
  assert.equal(layout?.layoutRevision, 0);
  assert.deepEqual(layout?.measurement?.chapterStarts, [null, null, 1088]);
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
  assert.deepEqual(map?.measuredPages?.[1]?.textRanges, [
    { chapterIndex: 0, startOffset: 39, endOffset: 79 },
  ]);
  assert.deepEqual(map?.measuredPages?.[3]?.textRanges, [], 'image-only page has no text range');
  assert.ok(doc.rangeQueries < 40, `long text uses sublinear range queries, got ${doc.rangeQueries}`);
  assert.equal(map?.chapterFirstPage?.[0], 1, 'the first chapter begins on the first rendered page');
  assert.equal(
    doc.messages.some((message) => message.type === 'progress'),
    false,
  );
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
  assert.deepEqual([...new Set(occurrences.map((item) => JSON.stringify(item.identity)))].sort(), [
    '{\"kind\":\"ordinal\",\"ordinal\":0}',
    '{\"kind\":\"ordinal\",\"ordinal\":1}',
  ]);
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
  doc.setMeasuredElements(2, [
    {
      id: 'fragmented',
      getBoundingClientRect: () => ({
        left: 1131,
        right: 1200,
        width: 69,
        top: 10,
        bottom: 810,
        height: 800,
      }),
      getClientRects: () => fragments,
    },
  ]);
  doc.window.__reader.measure();
  const occurrences =
    doc.messages
      .filter((message) => message.type === 'pages')
      .at(-1)
      ?.measuredPages?.flatMap((page) => page.imageOccurrences) ?? [];
  const intervals = [
    ...new Map(
      occurrences.map(({ startFraction, endFraction }) => [
        `${startFraction}:${endFraction}`,
        [startFraction, endFraction],
      ]),
    ).values(),
  ];
  assert.deepEqual(intervals, [
    [0, 0.125],
    [0.125, 0.5],
    [0.5, 0.875],
    [0.875, 1],
  ]);
});

test('anchors keep chapter scope and use individual fragmented rect pages', () => {
  const doc = documentRuntime('paginated');
  const target = (chapter: number) => ({
    getAttribute: (name: string) => (name === 'id' ? 'duplicate' : null),
    getClientRects: () => [
      {
        left: chapter === 0 ? 0 : 754,
        right: chapter === 0 ? 20 : 774,
        width: 20,
        top: 0,
        bottom: 20,
        height: 20,
      },
      { left: 1508, right: 1528, width: 20, top: 0, bottom: 20, height: 20 },
    ],
    getBoundingClientRect: () => ({ left: 0, right: 20, width: 20, top: 0, bottom: 20, height: 20 }),
  });
  doc.setMeasuredElements(0, [], [target(0)]);
  doc.setMeasuredElements(1, [], [target(1)]);
  doc.window.__reader.measure();
  const anchors = doc.messages.filter((message) => message.type === 'pages').at(-1)?.anchors ?? [];
  assert.deepEqual(
    anchors.filter((anchor) => anchor.name === 'duplicate'),
    [
      { chapterIndex: 0, name: 'duplicate', page: 1 },
      { chapterIndex: 1, name: 'duplicate', page: 2 },
    ],
  );
});

// Images are delivered by chapter; the runtime does not scan their viewport positions.

test('continuous scroll acknowledgments report actual progress for changed and unchanged positions', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300);

  doc.window.__reader.showScroll(600, 0, 20);
  assert.equal(doc.scroller.scrollTop, 600);
  assert.deepEqual(doc.messages.filter((message) => message.type === 'scrollApplied').at(-1)?.progress, {
    mode: 'continuous',
    fraction: 0.5,
  });

  doc.window.__reader.showScroll(600, 0, 21);
  assert.equal(doc.scroller.scrollTop, 600, 'the second request leaves scrollTop unchanged');
  assert.deepEqual(doc.messages.filter((message) => message.type === 'scrollApplied').at(-1)?.progress, {
    mode: 'continuous',
    fraction: 0.5,
  });
});

test('continuous scroll acknowledgments report full progress when the scroll limit is zero', () => {
  const doc = documentRuntime('continuous');
  doc.scroller.scrollHeight = 300;
  doc.scroller.clientHeight = 300;
  doc.window.__reader.showScroll(0, 0, 22);
  assert.equal(doc.scroller.scrollTop, 0);
  assert.deepEqual(doc.messages.filter((message) => message.type === 'scrollApplied').at(-1)?.progress, {
    mode: 'continuous',
    fraction: 1,
  });
});

test('continuous showScroll marks the initial destination applied for geometry notifications', () => {
  const doc = documentRuntime('continuous');
  doc.window.__reader.showScroll(0, 0);
  const initial = doc.messages.filter((message) => message.type === 'geometryChanged').length;
  doc.resize(378, 10942);
  doc.image.dispatchEvent(new Event('load'));
  doc.frame(16);
  const events = doc.messages.filter((message) => message.type === 'geometryChanged');
  assert.equal(events.length, initial + 1);
  assert.equal(events.at(-1)?.layoutRevision, 0);
  assert.equal(events.at(-1)?.navigationRevision, 0);
});

test('deferred paginated geometry notification precedes the first page acknowledgment', () => {
  const doc = documentRuntime('paginated');
  doc.resize(390, 11000);
  doc.frame(16);
  doc.window.__reader.showPage(1, 0);
  const geometryIndex = doc.messages.findIndex((message) => message.type === 'geometryChanged');
  const appliedIndex = doc.messages.findIndex((message) => message.type === 'pageApplied');
  assert.ok(
    geometryIndex >= 0 && geometryIndex < appliedIndex,
    'host sees invalidated geometry before consuming the page acknowledgment',
  );
  const geometry = doc.messages[geometryIndex];
  assert.equal(geometry?.layoutRevision, 0);
  assert.equal(geometry?.navigationRevision, 0);
});

test('placement acknowledgment explicitly reports null when the runtime has no measured location', () => {
  const doc = documentRuntime('paginated', 'slide', 'horizontal', false, undefined, false);
  doc.window.__reader.showPage(1, 0);
  assert.equal(doc.messages.find((message) => message.type === 'pageApplied')?.observation, null);
});

test('page acknowledgment immediately carries image identity and midpoint fraction', () => {
  const doc = documentRuntime('paginated');
  const image = {
    id: 'cover',
    getBoundingClientRect: () => ({ left: 140, right: 240, width: 100, top: 300, bottom: 400, height: 100 }),
    getClientRects: () => [{ left: 140, right: 240, width: 100, top: 300, bottom: 400, height: 100 }],
  };
  doc.setMeasuredElements(0, [image]);
  doc.window.__reader.showPage(1, 0);
  const ack = doc.messages.find((message) => message.type === 'pageApplied');
  assert.deepEqual(ack?.observation?.location, {
    kind: 'image',
    chapterIndex: 0,
    image: { kind: 'id', id: 'cover' },
    imagePosition: 0.5,
  });
  assert.equal(ack?.observation?.fraction, 0);
});

test('requestObservation synchronously samples continuous viewport without waiting for scroll debounce', () => {
  const doc = documentRuntime('continuous');
  doc.setCaret(doc.textNodes.first, 12);
  doc.setEndCaret(doc.textNodes.second, 18);
  doc.setSectionBounds(1, { left: 754, right: 1131, width: 377, top: 600, bottom: 700, height: 100 });
  doc.setTextGeometry((node) => [textBox(0, node === doc.textNodes.first ? 340 : 620)]);
  doc.window.__reader.showScroll(0);
  doc.messages.length = 0;
  doc.window.__reader.requestObservation({ requestId: 41 });
  const requested = doc.messages.at(-1);
  assert.equal(requested?.type, 'observationRequested');
  assert.equal(requested?.requestId, 41);
  assert.deepEqual(requested?.observation?.location, { kind: 'text', chapterIndex: 0, charOffset: 12 });
  assert.deepEqual(requested?.observation?.viewportEnd, { kind: 'text', chapterIndex: 1, charOffset: 18 });
  assert.equal(
    doc.messages.some((message) => message.type === 'location'),
    false,
    'request does not wait for or trigger the debounced scroll message',
  );
});

test('requestObservation returns null during a local drag', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(1, 0);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.setTime(200);
  doc.document.dispatchEvent(
    Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }),
  );
  doc.window.__reader.requestObservation({ requestId: 42 });
  const requested = doc.messages.filter((message) => message.type === 'observationRequested').at(-1);
  assert.equal(requested?.requestId, 42);
  assert.equal(requested?.observation, null);
});

test('scroll acknowledgment carries synchronous midpoint and independent viewport-end observation', () => {
  const doc = documentRuntime('continuous');
  doc.setCaret(doc.textNodes.first, 10);
  doc.setEndCaret(doc.textNodes.second, 15);
  doc.setSectionBounds(1, { left: 754, right: 1131, width: 377, top: 600, bottom: 700, height: 100 });
  doc.setTextGeometry((node) => [textBox(0, node === doc.textNodes.first ? 340 : 620)]);
  doc.window.__reader.showScroll(0, 0, 7);
  const ack = doc.messages.find((message) => message.type === 'scrollApplied');
  assert.ok(ack?.observation, 'the command acknowledgment has an observation without waiting for a frame');
  assert.deepEqual(ack?.observation?.location, { kind: 'text', chapterIndex: 0, charOffset: 10 });
  assert.deepEqual(ack?.observation?.viewportEnd, { kind: 'text', chapterIndex: 1, charOffset: 15 });
  assert.equal(ack?.observation?.visibleEndChapter, 1);
  assert.equal(ack?.observation?.visibleEnd, 15);
  assert.ok(doc.messages.indexOf(ack!) < doc.messages.length, 'acknowledgment is posted synchronously');
});

test('deferred continuous geometry notification precedes scroll acknowledgment', () => {
  const doc = documentRuntime('continuous');
  doc.resize(390, 11000);
  doc.frame(16);
  doc.window.__reader.showScroll(10, 0, 4);
  const geometryIndex = doc.messages.findIndex((message) => message.type === 'geometryChanged');
  const appliedIndex = doc.messages.findIndex((message) => message.type === 'scrollApplied');
  assert.ok(geometryIndex >= 0 && geometryIndex < appliedIndex);
  assert.equal(doc.messages[geometryIndex]?.navigationRevision, 0);
});

test('geometry signals after initial measurement but before placement flush once after placement', () => {
  const doc = documentRuntime('paginated');
  const before = doc.messages.filter((message) => message.type === 'geometryChanged').length;
  doc.resize(390, 11000);
  doc.image.dispatchEvent(new Event('load'));
  doc.frame(16);
  assert.equal(doc.messages.filter((message) => message.type === 'geometryChanged').length, before);
  doc.window.__reader.showPage(1, 0);
  doc.frame(32);
  assert.equal(doc.messages.filter((message) => message.type === 'geometryChanged').length, before + 1);
});

test('capture after paginated resize uses the last verified committed logical location', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(3, 0);
  doc.window.__reader.capturePosition({ layoutRevision: 0, navigationRevision: 0 });
  const stable = doc.messages.filter((message) => message.type === 'layoutCapture').at(-1)?.location;
  doc.resize(500, 10941);
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  const afterResize = doc.messages.filter((message) => message.type === 'layoutCapture').at(-1)?.location;
  assert.deepEqual(afterResize, stable, 'new width must not reinterpret the old page map');
});

test('resize interrupts drag settlement with a pending semantic page but no stale commit', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(1, 0);
  const appliedBefore = doc.messages.filter((message) => message.type === 'pageApplied').length;
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.setTime(200);
  doc.document.dispatchEvent(
    Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }),
  );
  doc.document.dispatchEvent(
    Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }),
  );
  doc.resize(500, 10941);
  doc.frame(220);
  const changed = doc.messages.filter((message) => message.type === 'geometryChanged').at(-1);
  assert.equal(changed?.pendingDragPage, 2, 'the old-layout target is preserved for host semantic remapping');
  assert.equal(
    doc.messages.some((message) => message.type === 'pageTurn' && message.phase === 'settled'),
    false,
  );
  assert.equal(
    doc.messages.filter((message) => message.type === 'pageApplied').length,
    appliedBefore,
    'no stale page is committed to current/prior host state',
  );
});

test('resize blocks a new local swipe and preserves the prior capture checkpoint', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(3, 0);
  doc.window.__reader.capturePosition({ layoutRevision: 0, navigationRevision: 0 });
  const checkpoint = doc.messages.filter((message) => message.type === 'layoutCapture').at(-1)?.location;
  doc.resize(500, 10941);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(
    Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }),
  );
  doc.document.dispatchEvent(
    Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }),
  );
  assert.equal(
    doc.messages.some((message) => message.type === 'pageTurn'),
    false,
    'stale page geometry cannot commit a local turn',
  );
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  assert.deepEqual(
    doc.messages.filter((message) => message.type === 'layoutCapture').at(-1)?.location,
    checkpoint,
  );
});

test('resize checkpoint preserves image identity and vertical fraction', () => {
  const doc = documentRuntime('paginated');
  const image = {
    id: 'cover',
    getBoundingClientRect: () => ({ left: 140, right: 240, width: 100, top: 300, bottom: 400, height: 100 }),
    getClientRects: () => [{ left: 140, right: 240, width: 100, top: 300, bottom: 400, height: 100 }],
  };
  doc.setMeasuredElements(0, [image]);
  doc.window.__reader.showPage(1, 0);
  doc.window.__reader.capturePosition({ layoutRevision: 0, navigationRevision: 0 });
  const stable = doc.messages.filter((message) => message.type === 'layoutCapture').at(-1)?.location;
  assert.deepEqual(stable, {
    kind: 'image',
    chapterIndex: 0,
    image: { kind: 'id', id: 'cover' },
    imagePosition: 0.5,
  });
  doc.resize(500, 10941);
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  assert.deepEqual(
    doc.messages.filter((message) => message.type === 'layoutCapture').at(-1)?.location,
    stable,
  );
});

test('image and resize signals coalesce into one identified geometry event', () => {
  const doc = documentRuntime('paginated');
  doc.window.__reader.showPage(1, 0);
  const initial = doc.messages.filter((message) => message.type === 'geometryChanged').length;
  doc.resize(378, 10942);
  doc.resize(379, 10943);
  doc.image.dispatchEvent(new Event('load'));
  doc.image.dispatchEvent(new Event('error'));
  doc.frame(16);
  const events = doc.messages.filter((message) => message.type === 'geometryChanged');
  assert.equal(events.length, initial + 1);
  assert.equal(events.at(-1)?.layoutRevision, 0);
  assert.equal(events.at(-1)?.navigationRevision, 0);
});

test('image load bursts are deferred throughout a gesture and coalesced afterward', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(1, 0);
  const initialEvents = doc.messages.filter((message) => message.type === 'geometryChanged').length;
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.image.dispatchEvent(new Event('load')); // queues a geometry notification immediately before the gesture
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(
    Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }),
  );
  doc.image.dispatchEvent(new Event('load'));
  doc.image.dispatchEvent(new Event('load'));
  doc.frame(16);
  assert.equal(
    doc.messages.filter((message) => message.type === 'geometryChanged').length,
    initialEvents,
    'image signals do not report geometry during finger tracking',
  );
  doc.document.dispatchEvent(
    Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(80)] }),
  );
  doc.frame(40);
  doc.image.dispatchEvent(new Event('load'));
  doc.image.dispatchEvent(new Event('load'));
  doc.frame(1000);
  assert.equal(
    doc.messages.filter((message) => message.type === 'geometryChanged').length,
    initialEvents + 1,
    'deferred notifications emit once motion settles, before its acknowledgment',
  );
  doc.frame(1016);
  assert.equal(
    doc.messages.filter((message) => message.type === 'geometryChanged').length,
    initialEvents + 1,
    'all image loads during one gesture produce only one event',
  );
});

test('document coordinates include the current horizontal scroll offset', () => {
  const doc = documentRuntime('paginated');
  doc.setScrollLeft(377.28125);
  doc.setGeometry(
    (index) => Math.floor(index / 40),
    [
      {
        left: 0,
        right: 754,
        width: 754,
        top: 0,
        bottom: 700,
        height: 700,
      },
    ],
  );
  doc.messages.length = 0;
  doc.window.__reader.measure();
  const map = doc.messages.find((message) => message.type === 'pages');
  assert.equal(map?.chapters?.[1], 0);
  assert.equal(map?.offsets?.[1], 0, 'the first visible character maps at local chapter offset zero');
  assert.equal(
    map?.offsets?.[2],
    39,
    'the next page maps to the character at its own start, excluding the soft hyphen',
  );
});

test('textless pages inherit neighboring text offsets and stay monotonic across reflow', () => {
  const doc = documentRuntime('paginated');
  const pageWidth = 377.28125;
  doc.setGeometry(
    (index) => (index < 40 ? 0 : 4),
    [
      {
        left: 0,
        right: pageWidth * 6,
        width: pageWidth * 6,
        top: 0,
        bottom: 700,
        height: 700,
      },
    ],
  );
  doc.setLaterPages(6, 7);
  doc.window.__reader.measure();
  let map = doc.messages.filter((message) => message.type === 'pages').at(-1);
  assert.deepEqual(map?.offsets?.slice(0, 6), [0, 0, 0, 0, 39, 39]);
  assert.ok(
    map?.offsets?.slice(0, 6).every((offset, index, offsets) => index === 0 || offset >= offsets[index - 1]),
  );

  // A reflow moves the second text run, but image pages retain a useful
  // chapter-local neighbor offset rather than resetting to zero.
  doc.setGeometry(
    (index) => (index < 20 ? 0 : 3),
    [
      {
        left: 0,
        right: pageWidth * 6,
        width: pageWidth * 6,
        top: 0,
        bottom: 700,
        height: 700,
      },
    ],
  );
  doc.window.__reader.measure();
  map = doc.messages.filter((message) => message.type === 'pages').at(-1);
  assert.deepEqual(map?.offsets?.slice(0, 6), [0, 0, 0, 20, 20, 20]);
  assert.ok(
    map?.offsets?.slice(0, 6).every((offset, index, offsets) => index === 0 || offset >= offsets[index - 1]),
  );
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
  doc.setMeasuredElements(
    1,
    [],
    [
      {
        getAttribute: (name: string) => (name === 'id' ? 'duplicate' : null),
        getClientRects: () => [{ left: 800, right: 820, width: 20, top: 0, bottom: 20, height: 20 }],
      },
    ],
  );
  doc.setScrollLeft(2 * 377.28125);
  doc.window.__reader.measure();
  const pages = doc.messages.filter((item) => item.type === 'pages').at(-1);
  assert.ok(
    pages?.anchors?.some(
      (anchor) => anchor.chapterIndex === 1 && anchor.name === 'duplicate' && anchor.page === 5,
    ),
  );
  assert.equal(
    'resolveAnchor' in doc.window.__reader,
    false,
    'the runtime exposes no on-demand anchor resolver; the measured snapshot is authoritative',
  );
  assert.equal(
    doc.messages.some((item) => item.type === 'anchorPage'),
    false,
  );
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
  assert.equal(
    doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.top,
    710,
    'the text range center is placed at y=150 without subtracting body padding',
  );
  doc.window.__reader.resolveOffset(0, 1, 0, 'top');
  assert.equal(
    doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.top,
    788,
    'explicit TOC/chapter targets preserve top alignment',
  );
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
  assert.equal(
    doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.top,
    top,
    'the second restore emits the same scroll command rather than oscillating',
  );

  doc.setPaddingTop(24);
  doc.setTextRect(154, 28); // The DOM target moves with the changed page padding.
  resolve();
  top = doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)!.top!;
  assert.equal(top, 2211);
  doc.setTextRect(154 - (top - 2193), 28);
  doc.scroller.scrollTop = top;
  resolve();
  assert.equal(
    doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.top,
    top,
    'changing body padding shifts the target once, then remains stable',
  );
});

test('zero offset in an image-only chapter resolves to its section start', () => {
  const doc = documentRuntime('continuous');
  assert.equal(doc.window.__reader.resolveOffset(0, 2), true);
  const message = doc.messages.find((item) => item.type === 'offsetScroll');
  assert.equal(message?.top, 1100);
  assert.equal(message?.chapter, 2);
});

test('continuous anchor scroll centers its measured target and clamps to scroll bounds', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300);
  doc.window.__reader.showScroll(800, 0, 1, 'center');
  assert.equal(doc.scroller.scrollTop, 650, 'the target is centered in the 300px viewport');
  doc.window.__reader.showScroll(20, 0, 2, 'center');
  assert.equal(doc.scroller.scrollTop, 0, 'centering near the start respects the lower bound');
  doc.window.__reader.showScroll(1800, 0, 3, 'center');
  assert.equal(doc.scroller.scrollTop, 1200, 'centering near the end respects the upper bound');
});

test('continuous offsets beyond chapter text still resolve', () => {
  const doc = documentRuntime('continuous');
  assert.equal(doc.window.__reader.resolveOffset(9999, 1), true);
  assert.equal(doc.messages.filter((item) => item.type === 'offsetScroll').at(-1)?.chapter, 1);
  const before = doc.messages.filter((item) => item.type === 'offsetScroll').length;
  assert.equal(doc.window.__reader.resolveOffset(9999, 2), false);
  assert.equal(
    doc.messages.filter((item) => item.type === 'offsetScroll').length,
    before,
    'an image-only chapter has no text geometry to restore',
  );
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
  assert.equal(location, undefined, 'no midpoint image or text means no logical location');
});

test('visible midpoint sampling stays fixed as the auto-height reader rect scrolls', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300, -1800);
  const image = {
    nodeType: 1,
    tagName: 'IMG',
    childNodes: [],
    id: 'scrolled-image',
    parentNode: null as unknown,
    getBoundingClientRect: () => ({ left: 100, right: 250, width: 150, top: 100, bottom: 200, height: 100 }),
    getClientRects: () => [{ left: 100, right: 250, width: 150, top: 100, bottom: 200, height: 100 }],
  };
  doc.setMeasuredElements(0, [image]);
  doc.window.__reader.showScroll(0);
  assert.deepEqual(
    doc.messages.filter((message) => message.type === 'location').at(-1)?.location,
    {
      kind: 'image',
      chapterIndex: 0,
      image: { kind: 'id', id: 'scrolled-image' },
      imagePosition: 0.5,
    },
    'sampling uses the fixed screen midpoint even when the whole-book rect starts far above it',
  );
});

test('continuous saved text location uses the viewport midpoint while progress end can cross chapters', () => {
  const doc = documentRuntime('continuous');
  doc.setCaret(doc.textNodes.first, 11);
  doc.setEndCaret(doc.textNodes.second, 7);
  doc.setSectionBounds(1, { left: 754, right: 1131, width: 377, top: 600, bottom: 700, height: 100 });
  doc.setTextGeometry((node) => [textBox(0, node === doc.textNodes.first ? 340 : 620)]);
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
    kind: 'image',
    chapterIndex: 0,
    image: { kind: 'id', id: 'midpoint-image' },
    imagePosition: 0.5,
  });
});

test('visible end during an image uses the preceding chapter text insertion offset', () => {
  const doc = documentRuntime('continuous');
  const image = {
    nodeType: 1,
    tagName: 'IMG',
    childNodes: [],
    id: 'visible-figure',
    parentNode: null as unknown,
    getBoundingClientRect: () => ({ left: 100, right: 250, width: 150, top: 250, bottom: 800, height: 550 }),
    getClientRects: () => [{ left: 100, right: 250, width: 150, top: 250, bottom: 800, height: 550 }],
  };
  doc.setMeasuredElements(0, [image]);
  doc.appendImageToChapter(0, image);
  doc.window.__reader.showScroll(0);
  const report = doc.messages.filter((message) => message.type === 'location').at(-1);
  assert.equal(report?.location?.kind, 'image', 'logical image progress remains image-based');
  assert.equal(report?.visibleEndChapter, 0);
  assert.equal(
    report?.visibleEnd,
    81,
    'visible text progress reaches the digest insertion point after the preceding paragraph',
  );
  assert.deepEqual(
    report?.viewportEnd,
    {
      kind: 'image',
      chapterIndex: 0,
      image: { kind: 'id', id: 'visible-figure' },
      imagePosition: 0.8163636363636364,
    },
    'the logical viewport endpoint preserves the image occurrence and vertical position',
  );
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
  assert.equal(
    doc.window.__reader.resolveImage(
      {
        kind: 'image',
        chapterIndex: 2,
        image: { kind: 'id', id: 'figure' },
        imagePosition: 0.25,
      },
      0,
    ),
    true,
  );
  const message = doc.messages.filter((item) => item.type === 'imageScroll').at(-1);
  assert.equal(
    message?.top,
    750,
    'the saved point is centered in the visible 300px frame, not the 4000px scroll container',
  );
  assert.equal(message?.navigationRevision, 0);
});

test('continuous fragmented image restore uses cumulative fragment-height fraction', () => {
  const doc = documentRuntime('continuous');
  const fragments = [
    { left: 20, right: 180, width: 160, top: 800, bottom: 900, height: 100 },
    { left: 20, right: 180, width: 160, top: 1200, bottom: 1500, height: 300 },
  ];
  const image = {
    id: 'fragmented-restore',
    parentNode: null as unknown,
    getBoundingClientRect: () => ({ left: 20, right: 180, width: 160, top: 800, bottom: 1500, height: 700 }),
    getClientRects: () => fragments,
  };
  doc.setVisibleDimensions(4000, 300);
  doc.setPaddingTop(12);
  doc.setMeasuredElements(2, [image]);
  doc.window.__reader.resolveImage(
    {
      kind: 'image',
      chapterIndex: 2,
      image: { kind: 'id', id: 'fragmented-restore' },
      imagePosition: 0.75,
    },
    0,
  );
  assert.equal(
    doc.messages.filter((item) => item.type === 'imageScroll').at(-1)?.top,
    1250,
    '75% maps 200px into the second fragment, then centers at visible viewport y=150',
  );
});

test('image midpoint restore round-trips at a 300px viewport without padding drift', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300, 12);
  doc.setPaddingTop(12);
  doc.scroller.scrollTop = 1880;
  let imageTop = 449;
  const image = {
    id: 'round-trip',
    parentNode: null as unknown,
    getBoundingClientRect: () => ({
      left: 20,
      right: 180,
      width: 160,
      top: imageTop,
      bottom: imageTop + 400,
      height: 400,
    }),
    getClientRects: () => [
      { left: 20, right: 180, width: 160, top: imageTop, bottom: imageTop + 400, height: 400 },
    ],
  };
  doc.setMeasuredElements(2, [image]);
  const location = {
    kind: 'image' as const,
    chapterIndex: 2,
    image: { kind: 'id' as const, id: 'round-trip' },
    imagePosition: 0.25,
  };
  const resolve = () => doc.window.__reader.resolveImage(location, 0);
  resolve();
  let top = doc.messages.filter((item) => item.type === 'imageScroll').at(-1)!.top!;
  assert.equal(top, 2279);
  imageTop -= top - doc.scroller.scrollTop;
  doc.scroller.scrollTop = top;
  resolve();
  assert.equal(
    doc.messages.filter((item) => item.type === 'imageScroll').at(-1)?.top,
    top,
    'the saved image point remains centered after reopening',
  );

  imageTop += 12; // Body padding changes, moving the image in document flow.
  doc.setPaddingTop(24);
  resolve();
  top = doc.messages.filter((item) => item.type === 'imageScroll').at(-1)!.top!;
  assert.equal(top, 2291);
  imageTop -= top - doc.scroller.scrollTop;
  doc.scroller.scrollTop = top;
  resolve();
  assert.equal(
    doc.messages.filter((item) => item.type === 'imageScroll').at(-1)?.top,
    top,
    'the padding shift is applied once, with no accumulating -12px error',
  );
});

test('continuous image restore reports failure without fabricating chapter geometry', () => {
  const doc = documentRuntime('continuous');
  assert.equal(
    doc.window.__reader.resolveImage(
      {
        kind: 'image',
        chapterIndex: 2,
        image: { kind: 'id', id: 'removed-image' },
        imagePosition: 0.5,
      },
      0,
    ),
    false,
  );
  assert.equal(
    doc.messages.some((item) => item.type === 'imageScroll'),
    false,
  );
});

test('continuous image-only section does not borrow an offscreen caret from another chapter', () => {
  const doc = documentRuntime('continuous');
  doc.setTextRect(-90);
  doc.setSectionBounds(0, { left: 0, right: 754, width: 754, top: -900, bottom: -100, height: 800 });
  doc.setSectionBounds(1, { left: 754, right: 1131, width: 377, top: -90, bottom: 0, height: 90 });
  doc.setSectionBounds(2, { left: 1131, right: 1508, width: 377, top: 20, bottom: 650, height: 630 });
  doc.setCaret(doc.textNodes.second, 5);
  doc.window.__reader.showScroll(0);
  const location = doc.messages.filter((message) => message.type === 'location').at(-1);
  assert.equal(location, undefined, 'a caret from another chapter cannot identify the visible midpoint');
});

test('explicit page commands clamp to the visible page and measuring does not select a page', () => {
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
  assert.equal(
    doc.messages.some((message) => message.type === 'pageTurn'),
    false,
  );
});

test('flow and page commands accept the same revision and reject lower revisions', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.prepareLayout({
    layoutRevision: 0,
    navigationRevision: 12,
    flow: { readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'instant' },
    vars: {},
    font: { faces: '', stack: 'serif' },
  });
  doc.window.__reader.showPage(4, -1, 1, 12);
  assert.equal(
    Math.round(doc.viewport.scrollLeft / 377.28125) + 1,
    4,
    'a page command at the flow revision remains valid',
  );
  doc.window.__reader.showPage(2, 99, -1, 11);
  assert.equal(
    Math.round(doc.viewport.scrollLeft / 377.28125) + 1,
    4,
    'a stale lower-revision command cannot replace the current page',
  );
});

test('paginated anchor resolution is left to the measured Zustand snapshot', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(5, 0);
  const point = (x: number) => ({ identifier: 1, clientX: x, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.document.dispatchEvent(
    Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(80)] }),
  );
  assert.equal('resolveAnchor' in doc.window.__reader, false);
  assert.equal(
    doc.viewport.scrollLeft,
    4 * 377.28125,
    'the WebView does not apply a preview while resolving an anchor',
  );
  doc.window.__reader.showPage(5, 0, 1, 1);
  assert.equal(doc.viewport.scrollLeft, 4 * 377.28125);
});

test('touch during a native fade preserves its destination and acknowledgments do not truncate it', () => {
  const doc = documentRuntime('paginated', 'fade', 'horizontal', true);
  doc.window.__reader.showPage(1, 0);
  doc.window.__reader.showPage(3, 1, 1);
  doc.window.__reader.showPage(3, 1, 1); // same-target native acknowledgment
  assert.equal(doc.viewport.scrollLeft, 0);
  doc.document.dispatchEvent(
    Object.assign(new Event('touchstart'), {
      touches: [{ identifier: 1, clientX: 300, clientY: 200 }],
    }),
  );
  assert.equal(
    Math.round(doc.viewport.scrollLeft / 377.28125) + 1,
    5,
    'touch completes the active native fade and applies the rebased window page',
  );
  doc.runTimers();
  assert.equal(
    Math.round(doc.viewport.scrollLeft / 377.28125) + 1,
    5,
    'the cancelled timer cannot overwrite the rebased destination',
  );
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
  const doc = documentRuntime('paginated', 'fade');
  const jobs: Array<{ callback: () => void; skipped: number }> = [];
  Object.assign(doc.document, {
    startViewTransition(callback: () => void) {
      const job = { callback, skipped: 0 };
      jobs.push(job);
      return {
        ready: Promise.resolve(),
        finished: new Promise<void>(() => {}),
        skipTransition() {
          job.skipped++;
        },
      };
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
  const doc = documentRuntime('paginated', 'fade');
  const jobs: Array<{ callback: () => void; resolve: () => void; skipped: number }> = [];
  Object.assign(doc.document, {
    startViewTransition(callback: () => void) {
      let resolve!: () => void;
      const finished = new Promise<void>((done) => {
        resolve = done;
      });
      const job = { callback, resolve, skipped: 0 };
      jobs.push(job);
      return {
        ready: Promise.resolve(),
        finished,
        skipTransition() {
          job.skipped++;
        },
      };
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

test('opening reader UI completes an active swipe before acknowledging the request', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.window.__reader.showPage(1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(10);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }));
  doc.frame(50);
  doc.window.__reader.finishMotion({ requestId: 41 });
  const relevant = doc.messages.filter((event) => event.type === 'pageTurn' || event.type === 'motionFinished');
  assert.deepEqual(relevant.map((event) => event.type === 'pageTurn' ? event.phase : event.type),
    ['start', 'settled', 'motionFinished']);
  assert.equal(relevant.at(-1)?.requestId, 41);
  assert.equal(doc.viewport.scrollLeft, 377.28125);
  doc.frame(1000);
  assert.equal(doc.messages.filter((event) => event.type === 'pageTurn' && event.phase === 'settled').length, 1);
});

test('opening reader UI resolves a partial drag back to its origin immediately', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.window.__reader.showPage(1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.setTime(200);
  doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(240)], preventDefault() {} }));
  doc.window.__reader.finishMotion({ requestId: 42 });
  assert.equal(doc.viewport.scrollLeft, 0);
  assert.equal(doc.messages.at(-1)?.type, 'motionFinished');
  assert.equal(doc.messages.at(-1)?.requestId, 42);
  assert.equal(doc.messages.some((message) => message.type === 'pageTurn' && message.phase === 'start'), false);
  assert.equal(doc.messages.some((message) => message.type === 'pageWindow'), false);
});

test('resize interrupts a committed swipe and reports its target for semantic reflow', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(1, 0);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(10);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }));
  doc.frame(40);
  assert.ok(doc.viewport.scrollLeft > 0 && doc.viewport.scrollLeft < 377.28125);
  doc.resize(390, 11000);
  doc.frame(56);
  const geometry = doc.messages.findLast((message) => message.type === 'geometryChanged');
  assert.equal(geometry?.pendingDragPage, 2);
  const stoppedAt = doc.viewport.scrollLeft;
  doc.frame(1000);
  assert.equal(doc.viewport.scrollLeft, stoppedAt, 'old-width animation is cancelled immediately');
  assert.equal(doc.messages.some((message) => message.type === 'pageTurn' && message.phase === 'settled'), false);
});

test('resize cancels an uncommitted drag without reporting a pending target', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(1, 0);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.setTime(200);
  doc.document.dispatchEvent(Object.assign(new Event('touchmove', { cancelable: true }), {
    touches: [point(180)], preventDefault() {},
  }));
  assert.ok(doc.viewport.scrollLeft > 0);
  doc.resize(390, 11000);
  doc.frame(216);
  const geometry = doc.messages.findLast((message) => message.type === 'geometryChanged');
  assert.equal(geometry?.pendingDragPage, undefined);
  assert.equal(doc.viewport.scrollLeft, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }));
  doc.frame(1000);
  assert.equal(doc.messages.some((message) => message.type === 'pageTurn' && message.phase === 'start'), false);
});

test('a second swipe settles the interrupted target before starting from it', () => {
  const doc = documentRuntime('paginated', 'slide');
  const touch = (type: string, clientX: number) => {
    const point = { identifier: 1, clientX, clientY: 200 };
    doc.document.dispatchEvent(
      Object.assign(new Event(type), {
        touches: type === 'touchend' ? [] : [point],
        changedTouches: [point],
      }),
    );
  };
  doc.window.__reader.showPage(1, 0);
  touch('touchstart', 300);
  doc.frame(10);
  touch('touchend', 100);
  doc.frame(50);
  touch('touchstart', 300);
  assert.equal(doc.viewport.scrollLeft, 377.28125);
  doc.frame(60);
  touch('touchend', 100);
  assert.deepEqual(
    doc.messages
      .filter((event) => event.type === 'pageTurn')
      .map(({ phase, page, turnId }) => [phase, page, turnId]),
    [
      ['start', 2, 1],
      ['settled', 2, 1],
      ['start', 3, 2],
    ],
  );
  doc.frame(1000);
  const rebased = doc.messages.findLast((event) => event.type === 'pageWindow');
  assert.ok(rebased?.type === 'pageWindow');
  assert.equal(doc.viewport.scrollLeft, (rebased.page! - 1) * 377.28125);
  assert.equal(doc.messages.filter((event) => event.type === 'pageTurn').at(-1)?.phase, 'settled');
});

test('local gesture messages carry document, layout, and navigation identity', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(1, 0, 1, 3);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(10);
  doc.document.dispatchEvent(
    Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }),
  );
  const event = doc.messages.findLast((item) => item.type === 'pageTurn');
  assert.equal(event?.navigationRevision, 3);
  assert.equal(event?.layoutRevision, 0);
});

test('an explicit page target waits for a new layout after resize', () => {
  const doc = documentRuntime('paginated', 'instant');
  doc.window.__reader.showPage(1, 0, 1, 0);
  const before = doc.messages.filter((event) => event.type === 'pageApplied').length;
  doc.resize(500, 8000);
  doc.window.__reader.showPage(5, 0, 1, 1);
  assert.equal(doc.messages.filter((event) => event.type === 'pageApplied').length, before);
  doc.frame(16);
  const changed = doc.messages.findLast((event) => event.type === 'geometryChanged');
  assert.equal(changed?.navigationRevision, 1);
});

test('a swipe uses full scroll-based slide motion even when View Transitions exist', async () => {
  const doc = documentRuntime('paginated', 'slide');
  let transitionCalls = 0;
  Object.assign(doc.document, {
    startViewTransition() {
      transitionCalls++;
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    },
  });
  doc.window.__reader.showPage(1, 0, 1, 0);
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(30);
  doc.document.dispatchEvent(
    Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }),
  );
  assert.equal(transitionCalls, 0, 'slide must not invoke the snapshot transition API');
  assert.equal(doc.viewport.scrollLeft, 0, 'the swipe starts settling from the original page');
  doc.frame(40);
  assert.ok(doc.viewport.scrollLeft > 0 && doc.viewport.scrollLeft < 377.28125);
  doc.frame(1000);
  const turns = doc.messages.filter((event) => event.type === 'pageTurn');
  assert.deepEqual(turns.map((event) => event.phase), ['start', 'settled']);
  assert.equal(doc.viewport.scrollLeft, 377.28125);
  assert.ok(turns.at(-1)?.observation, 'settled turn carries its synchronous viewport observation');
});

test('a drag follows the finger and reports only the settled page', () => {
  const doc = documentRuntime('paginated', 'slide');
  const point = (clientX: number) => ({ identifier: 1, clientX, clientY: 200 });
  doc.window.__reader.showPage(1, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.frame(140);
  doc.document.dispatchEvent(
    Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(100)] }),
  );
  assert.equal(doc.viewport.scrollLeft, 200);
  doc.document.dispatchEvent(
    Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(100)] }),
  );
  assert.equal(doc.viewport.scrollLeft, 200, 'release does not snap to the destination');
  assert.equal(
    doc.messages.some((event) => event.type === 'pageTurn'),
    false,
  );
  doc.frame(180);
  assert.ok(
    doc.viewport.scrollLeft > 200 && doc.viewport.scrollLeft < 377.28125,
    'settling continues forward from the exact finger position',
  );
  doc.frame(1000);
  assert.deepEqual(
    doc.messages.filter((event) => event.type === 'pageTurn').map(({ phase, page }) => [phase, page]),
    [['settled', 2]],
  );
});

test('native page commands run the full slide without a drag gesture', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(1, 0, 1, 0);
  doc.window.__reader.showPage(2, 1, 1, 1);
  assert.equal(doc.viewport.scrollLeft, 0, 'the old page remains visible at animation start');
  doc.frame(40);
  assert.ok(
    doc.viewport.scrollLeft > 0 && doc.viewport.scrollLeft < 377.28125,
    'the slide progresses before reaching the destination without gesture input',
  );
  doc.frame(1000);
  assert.equal(doc.viewport.scrollLeft, 377.28125);
  assert.equal(doc.messages.filter((message) => message.type === 'pageApplied').at(-1)?.page, 2);
});

test('multitouch completes an in-flight fallback slide at its commanded destination', () => {
  const doc = documentRuntime('paginated', 'slide');
  doc.window.__reader.showPage(1, 0, 1, 0);
  doc.window.__reader.showPage(2, 1, 1, 1);
  doc.frame(40);
  assert.ok(
    doc.viewport.scrollLeft > 0 && doc.viewport.scrollLeft < 377.28125,
    'fallback animation is in flight',
  );
  doc.document.dispatchEvent(
    Object.assign(new Event('touchstart'), {
      touches: [
        { identifier: 1, clientX: 100, clientY: 200 },
        { identifier: 2, clientX: 110, clientY: 200 },
      ],
    }),
  );
  assert.equal(
    doc.viewport.scrollLeft,
    377.28125,
    'multitouch interruption completes the already commanded destination',
  );
  assert.equal(
    doc.messages.filter((message) => message.type === 'pageApplied').at(-1)?.page,
    2,
    'the completed destination is acknowledged to native state',
  );
});

test('continuous boundary gesture requests the neighboring chapter only after resistance', () => {
  const doc = documentRuntime('continuous');
  const point = (clientY: number) => ({ identifier: 1, clientX: 100, clientY });
  doc.window.__reader.showScroll(1200, 0);
  doc.setTime(0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  for (let step = 1; step <= 14; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(300 - step * 3)] }));
  }
  assert.equal(doc.boundaryIndicator.hidden, true, 'the first 140ms has no indicator');
  assert.equal(doc.messages.some((message) => message.type === 'chapterBoundary'), false);
  for (let step = 15; step <= 16; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(300 - step * 3)] }));
  }
  assert.equal(doc.boundaryIndicator.hidden, false, 'the indicator appears after the 150ms delay');
  assert.ok(Number(doc.boundaryArc.style.strokeDashoffset) > 0.9 && Number(doc.boundaryArc.style.strokeDashoffset) < 1,
    'the arc starts near zero and advances only after reveal');
  for (let step = 17; step <= 40; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(300 - step * 3)] }));
  }
  assert.equal(doc.messages.some((message) => message.type === 'chapterBoundary'), false,
    'a full charge does not post the boundary before release');
  assert.equal(doc.boundaryIndicator.hidden, false, 'the full circle remains visible through the held gesture');
  assert.equal(doc.boundaryArc.style.strokeDashoffset, '0', 'the arc fills after the reveal delay plus 250ms');
  const release = Object.assign(new Event('touchend', { cancelable: true }), { touches: [], changedTouches: [point(180)] });
  doc.document.dispatchEvent(release);
  assert.equal(doc.messages.findLast((message) => message.type === 'chapterBoundary')?.direction, 1);
  assert.equal(Object.hasOwn(doc.root.dataset, 'boundaryTouchLocked'), false);
  const beforeScroll = doc.scroller.scrollTop;
  doc.scroller.scrollTop = beforeScroll + 40;
  doc.window.dispatchEvent(new Event('scroll'));
  assert.equal(doc.scroller.scrollTop, beforeScroll + 40, 'the newly placed chapter uses ordinary native scrolling');
});

test('releasing before the delayed boundary charge completes does not navigate', () => {
  const doc = documentRuntime('continuous');
  const point = (clientY: number) => ({ identifier: 1, clientX: 100, clientY });
  doc.window.__reader.showScroll(1200, 0);
  doc.setTime(0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  for (let step = 1; step <= 14; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(300 - step * 3)] }));
  }
  assert.equal(doc.boundaryIndicator.hidden, true, 'no ring appears before 150ms of dragging');
  doc.setTime(160);
  doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(252)] }));
  assert.equal(doc.boundaryIndicator.hidden, false);
  assert.ok(Number(doc.boundaryArc.style.strokeDashoffset) > 0.9, 'the arc has only just begun');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(252)] }));
  assert.equal(doc.messages.some((message) => message.type === 'chapterBoundary'), false);
});

test('a full boundary charge posts only on touchend and never locks native scrolling', () => {
  const doc = documentRuntime('continuous');
  const point = (clientY: number) => ({ identifier: 1, clientX: 100, clientY });
  doc.window.__reader.showScroll(1200, 0);
  doc.setTime(0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  for (let step = 1; step <= 14; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(300 - step * 3)] }));
  }
  assert.equal(doc.boundaryIndicator.hidden, true, 'the ring remains hidden before the reveal threshold');
  for (let step = 15; step <= 40; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(300 - step * 3)] }));
  }
  assert.equal(doc.boundaryIndicator.hidden, false, 'the ring appears after the delay');
  assert.equal(doc.messages.some((message) => message.type === 'chapterBoundary'), false,
    'full charge is held until release');
  assert.equal(doc.boundaryArc.style.strokeDashoffset, '0');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(180)] }));
  assert.equal(doc.messages.findLast((message) => message.type === 'chapterBoundary')?.direction, 1);
  assert.equal(Object.hasOwn(doc.root.dataset, 'boundaryTouchLocked'), false);
  const ordinaryMove = Object.assign(new Event('touchmove', { cancelable: true }), { touches: [point(220)] });
  doc.document.dispatchEvent(ordinaryMove);
  assert.equal(ordinaryMove.defaultPrevented, false, 'native scrolling remains available');
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  const click = Object.assign(new Event('click', { cancelable: true }), { clientX: 100, clientY: 180 });
  doc.document.dispatchEvent(click);
  assert.equal(click.defaultPrevented, true);
});

test('a long hold after boundary completion still suppresses its release click', () => {
  const doc = documentRuntime('continuous');
  const point = (clientY: number) => ({ identifier: 1, clientX: 100, clientY });
  doc.window.__reader.showScroll(1200, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  for (let step = 1; step <= 40; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(300 - step * 3)] }));
  }
  doc.setTime(4_000);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(180)] }));
  const click = Object.assign(new Event('click', { cancelable: true }), { clientX: 100, clientY: 180 });
  doc.document.dispatchEvent(click);
  assert.equal(click.defaultPrevented, true);
});

test('continuous boundary indicator also charges toward the previous chapter', () => {
  const doc = documentRuntime('continuous');
  doc.window.__reader.prepareLayout({ layoutRevision: 1, navigationRevision: 1, windowChapter: 1,
    flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'instant' },
    vars: {}, font: { faces: '', stack: 'serif' } });
  doc.window.__reader.showScroll(0, 1);
  const point = (clientY: number) => ({ identifier: 1, clientX: 100, clientY });
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(200)] }));
  for (let step = 1; step <= 14; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(200 + step * 3)] }));
  }
  assert.equal(doc.boundaryIndicator.hidden, true, 'reverse gesture also stays hidden before reveal');
  for (let step = 15; step <= 40; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(200 + step * 3)] }));
  }
  assert.equal(doc.messages.some((message) => message.type === 'chapterBoundary'), false,
    'reverse full charge also waits for release');
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(320)] }));
  assert.equal(doc.messages.findLast((message) => message.type === 'chapterBoundary')?.direction, -1);
});

test('canceling a fully charged boundary gesture does not navigate', () => {
  const doc = documentRuntime('continuous');
  const point = (clientY: number) => ({ identifier: 1, clientX: 100, clientY });
  doc.window.__reader.showScroll(1200, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  for (let step = 1; step <= 40; step++) {
    doc.setTime(step * 10);
    doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(300 - step * 3)] }));
  }
  doc.document.dispatchEvent(new Event('touchcancel'));
  assert.equal(doc.messages.some((message) => message.type === 'chapterBoundary'), false);
  assert.equal(doc.boundaryIndicator.hidden, true);
});

test('reversing a visible boundary gesture cancels it immediately, even after full charge', () => {
  for (const direction of ['next', 'previous'] as const) {
    for (const steps of [20, 40]) {
      const doc = documentRuntime('continuous');
      if (direction === 'previous') {
        doc.window.__reader.prepareLayout({ layoutRevision: 1, navigationRevision: 1, windowChapter: 1,
          flow: { readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'instant' },
          vars: {}, font: { faces: '', stack: 'serif' } });
      }
      doc.window.__reader.showScroll(direction === 'next' ? 1200 : 0, direction === 'next' ? 0 : 1);
      const sign = direction === 'next' ? -1 : 1;
      const point = (clientY: number) => ({ identifier: 1, clientX: 100, clientY });
      doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
      for (let step = 1; step <= steps; step++) {
        doc.setTime(step * 10);
        doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(300 + sign * step * 3)] }));
      }
      assert.equal(doc.boundaryIndicator.hidden, false);
      const reversedY = 300 + sign * (steps * 3 - 1);
      doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(reversedY)] }));
      assert.equal(doc.boundaryIndicator.hidden, true, 'reversal immediately hides both ring and blur');
      doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(reversedY)] }));
      assert.equal(doc.messages.some((message) => message.type === 'chapterBoundary'), false);
    }
  }
});

test('continuous programmatic placement cancels an unfinished boundary gesture', () => {
  const doc = documentRuntime('continuous');
  const point = (clientY: number) => ({ identifier: 1, clientX: 100, clientY });
  doc.window.__reader.showScroll(1200, 0);
  doc.document.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [point(300)] }));
  doc.setTime(100);
  doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(276)] }));
  doc.setTime(160);
  doc.document.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [point(270)] }));
  assert.equal(doc.boundaryIndicator.hidden, false);
  doc.window.__reader.showScroll(0, 0);
  assert.equal(doc.boundaryIndicator.hidden, true);
  doc.document.dispatchEvent(Object.assign(new Event('touchend'), { touches: [], changedTouches: [point(276)] }));
  assert.equal(doc.messages.some((message) => message.type === 'chapterBoundary'), false);
});

test('continuous scrolling does not publish chapter transitions or per-frame progress', () => {
  const doc = documentRuntime('continuous');
  doc.scroller.scrollTop = 1200;
  const previousProgress = doc.messages.filter((message) => message.type === 'progress').length;
  doc.window.dispatchEvent(new Event('scroll'));
  assert.equal(doc.messages.filter((message) => message.type === 'progress').length, previousProgress);
  assert.equal(doc.messages.some((message) => message.type === 'chapterBoundary'), false);
});

test('a fresh navigation stays instant unless the animation key changes', () => {
  const doc = documentRuntime('paginated', 'fade');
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
  const windowMessage = doc.messages.findLast((message) => message.type === 'pageWindow');
  assert.ok(windowMessage?.type === 'pageWindow');
  assert.equal(Math.round(doc.viewport.scrollLeft / 377.28125) + 1, windowMessage.page,
    'the instant semantic jump is recentered in the chapter window');
  doc.window.__reader.showPage(4, 1, 1, 6);
  assert.equal(transitions, 1, 'an explicit animated turn still transitions');
});

const textBox = (left: number, top: number, width = 100, height = 20) => ({
  left,
  right: left + width,
  top,
  bottom: top + height,
  width,
  height,
});

test('continuous capture ranks visible line geometry, probes side text, and ignores offscreen carets', () => {
  const doc = documentRuntime('continuous');
  doc.setTextGeometry((node) => [node === doc.textNodes.first ? textBox(10, 338, 60) : textBox(200, 200)]);
  doc.document.caretRangeFromPoint = (x) => ({
    startContainer: x < 80 ? doc.textNodes.first : doc.textNodes.second,
    startOffset: x < 80 ? 14 : 6,
  });
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  assert.deepEqual(
    doc.messages.at(-1)?.location,
    { kind: 'text', chapterIndex: 0, charOffset: 14 },
    'the closest line wins even though the first midpoint probe hits another visible line',
  );

  doc.setTextGeometry((node) => [node === doc.textNodes.first ? textBox(-200, 340) : textBox(0, -50)]);
  doc.window.__reader.capturePosition({ layoutRevision: 2, navigationRevision: 0 });
  assert.equal(
    doc.messages.at(-1)?.location,
    null,
    'neither horizontally nor vertically offscreen text is usable',
  );
});

test('continuous midpoint sampling does not measure text in offscreen chapter sections', () => {
  const doc = documentRuntime('continuous');
  doc.setSectionBounds(1, { left: 754, right: 1131, width: 377, top: 900, bottom: 1200, height: 300 });
  doc.setCaret(doc.textNodes.first, 10);
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  assert.ok(doc.measuredTextNodes.length > 0, 'visible chapter text was sampled');
  assert.equal(
    doc.measuredTextNodes.includes(doc.textNodes.second),
    false,
    'offscreen chapter text was not measured',
  );
});

test('continuous capture finds text beyond the old narrow midpoint search band', () => {
  const doc = documentRuntime('continuous');
  doc.setTextGeometry((node) => [textBox(0, node === doc.textNodes.first ? 80 : 680)]);
  doc.document.caretRangeFromPoint = (_x, y) =>
    y < 120 ? { startContainer: doc.textNodes.first, startOffset: 9 } : null;
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  assert.deepEqual(doc.messages.at(-1)?.location, { kind: 'text', chapterIndex: 0, charOffset: 9 });
});

test('continuous geometry fallback is used only when both caret APIs are absent', () => {
  const doc = documentRuntime('continuous');
  doc.textNodes.first.nodeValue = 'abcdef';
  doc.setTextGeometry((node, start, end) =>
    node === doc.textNodes.first
      ? Array.from({ length: Math.max(1, end - start) }, (_, index) =>
          textBox(130 + (start + index) * 20, 340, 20),
        )
      : [textBox(0, -100)],
  );
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  assert.equal(doc.messages.at(-1)?.location, null, 'a null caret result does not enable geometry fallback');
  doc.disableCaretApi();
  doc.window.__reader.capturePosition({ layoutRevision: 2, navigationRevision: 0 });
  assert.deepEqual(doc.messages.at(-1)?.location, { kind: 'text', chapterIndex: 0, charOffset: 2 });
});

test('continuous text capture and centered restore round-trip soft hyphens and whitespace', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300);
  doc.textNodes.first.nodeValue = '  ab\u00adcd  ';
  doc.scroller.scrollTop = 400;
  doc.setCaret(doc.textNodes.first, 6);
  let restoredDomOffset = -1;
  doc.setTextGeometry((node, start) => {
    if (node !== doc.textNodes.first) return [textBox(0, -100)];
    restoredDomOffset = start;
    return [textBox(20, 540 - doc.scroller.scrollTop)];
  });
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  const location = doc.messages.at(-1)?.location;
  assert.deepEqual(location, { kind: 'text', chapterIndex: 0, charOffset: 5 });
  assert.equal(doc.window.__reader.resolveOffset(location!.charOffset!, 0, 0, 'center'), true);
  assert.equal(restoredDomOffset, 6, 'digest offsets skip the soft hyphen but preserve leading spaces');
  const top = doc.messages.filter((message) => message.type === 'offsetScroll').at(-1)!.top!;
  doc.window.__reader.showScroll(top, 0, 1);
  doc.window.__reader.capturePosition({ layoutRevision: 2, navigationRevision: 0 });
  assert.deepEqual(doc.messages.at(-1)?.location, location);
  assert.equal(doc.scroller.scrollTop, 400, 'restoring the centered text does not drift');
});

test('centered text zero restores the first text, not opening artwork or whitespace-only nodes', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300);
  const whitespace = { ...doc.textNodes.first, nodeValue: ' \n\t ' };
  const paragraph = doc.textNodes.first.parentNode as { childNodes: unknown[] };
  paragraph.childNodes.unshift(whitespace);
  doc.setTextGeometry((node) => [textBox(0, node === whitespace ? 10 : 850)]);
  assert.equal(doc.window.__reader.resolveOffset(0, 0, 0, 'center'), true);
  assert.equal(doc.messages.at(-1)?.top, 710, 'text zero means the first nonempty text range');
  assert.equal(doc.window.__reader.resolveOffset(0, 0, 0, 'top'), true);
  assert.equal(doc.messages.at(-1)?.top, 0, 'semantic chapter-start still includes opening artwork');
});

test('continuous failed resolutions identify the current command and ignore stale command ids', () => {
  const doc = documentRuntime('continuous');
  Object.assign(doc.root.dataset, { pending: 'true' });
  assert.equal(doc.window.__reader.resolveOffset(10, 99, 7, 'center'), false);
  assert.equal(
    (doc.root.dataset as Record<string, unknown>).pending,
    undefined,
    'failed initial target reveals the document shell',
  );
  assert.equal(
    doc.messages.some((message) => message.type === 'offsetScroll' || message.type === 'pageApplied'),
    false,
    'failure does not report a successful placement',
  );
  assert.deepEqual(doc.messages.filter((message) => message.type === 'resolutionFailed').at(-1), {
    type: 'resolutionFailed',
    commandRevision: 7,
    progress: { mode: 'continuous', fraction: 0 },
    navigationRevision: 7,
    layoutRevision: 0,
    documentId: 'test-document',
  });
  doc.setTextGeometry((node) => [node === doc.textNodes.first ? textBox(0, 340) : textBox(0, -100)]);
  doc.setCaret(doc.textNodes.first, 5);
  doc.window.__reader.requestObservation({ requestId: 1 });
  assert.equal(
    doc.messages.at(-1)?.observation?.location.kind,
    'text',
    'the visible document remains sampleable after a failed initial target',
  );
  const failures = doc.messages.filter((message) => message.type === 'resolutionFailed').length;
  assert.equal(
    doc.window.__reader.resolveImage(
      {
        kind: 'image',
        chapterIndex: 99,
        image: { kind: 'id', id: 'missing' },
        imagePosition: 0.5,
      },
      6,
    ),
    false,
  );
  assert.equal(
    doc.messages.filter((message) => message.type === 'resolutionFailed').length,
    failures,
    'a stale command cannot fail the active transaction',
  );
});

test('unavailable text and image geometry never fabricate a section restore and placement still acknowledges', () => {
  const doc = documentRuntime('continuous');
  doc.setTextGeometry(() => []);
  assert.equal(doc.window.__reader.resolveOffset(10, 0, 0, 'center'), false);
  assert.equal(doc.window.__reader.resolveOffset(0, 2, 0, 'center'), false);
  assert.equal(
    doc.messages.some((message) => message.type === 'offsetScroll'),
    false,
  );
  doc.setMeasuredElements(2, [
    { id: 'unmeasured', getBoundingClientRect: () => textBox(0, 0, 0, 0), getClientRects: () => [] },
  ]);
  assert.equal(
    doc.window.__reader.resolveImage(
      { kind: 'image', chapterIndex: 2, image: { kind: 'id', id: 'unmeasured' }, imagePosition: 0.5 },
      0,
    ),
    false,
  );
  assert.equal(
    doc.messages.some((message) => message.type === 'imageScroll'),
    false,
  );
  doc.window.__reader.showScroll(9999, 0, 12);
  const ack = doc.messages.find((message) => message.type === 'scrollApplied');
  assert.equal(ack?.commandRevision, 12);
  assert.equal(ack?.observation, null);
  assert.deepEqual(ack?.progress, { mode: 'continuous', fraction: 1 });
  assert.equal(doc.scroller.scrollTop, 1200);
  doc.window.__reader.showScroll(-100, 0, 13);
  assert.equal(doc.scroller.scrollTop, 0);
  assert.deepEqual(
    doc.messages.filter((message) => message.type === 'scrollApplied').at(-1)?.progress,
    { mode: 'continuous', fraction: 0 },
  );
});

test('continuous image capture and restore preserve the measured midpoint fraction', () => {
  const doc = documentRuntime('continuous');
  doc.setVisibleDimensions(4000, 300);
  doc.scroller.scrollTop = 300;
  const image = {
    id: 'capture-roundtrip',
    getBoundingClientRect: () => textBox(100, 350 - doc.scroller.scrollTop, 150, 400),
    getClientRects: () => [image.getBoundingClientRect()],
  };
  doc.setMeasuredElements(2, [image]);
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  const location = doc.messages.at(-1)?.location;
  assert.deepEqual(location, {
    kind: 'image',
    chapterIndex: 2,
    image: { kind: 'id', id: 'capture-roundtrip' },
    imagePosition: 0.25,
  });
  assert.equal(
    doc.window.__reader.resolveImage(
      {
        kind: 'image',
        chapterIndex: 2,
        image: { kind: 'id', id: 'capture-roundtrip' },
        imagePosition: location!.imagePosition!,
      },
      0,
    ),
    true,
  );
  const top = doc.messages.filter((message) => message.type === 'imageScroll').at(-1)!.top!;
  doc.window.__reader.showScroll(top, 0, 1);
  doc.window.__reader.capturePosition({ layoutRevision: 2, navigationRevision: 0 });
  assert.deepEqual(doc.messages.at(-1)?.location, location);
  assert.equal(doc.scroller.scrollTop, 300);
});

test('continuous whitespace-only caret hits are not text samples', () => {
  const doc = documentRuntime('continuous');
  doc.textNodes.first.nodeValue = ' \n\u00ad\t ';
  doc.setCaret(doc.textNodes.first, 1);
  doc.setTextGeometry((node) => [textBox(0, node === doc.textNodes.first ? 340 : -100)]);
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  assert.equal(doc.messages.at(-1)?.location, null);
});

test('adjacent text-node boundary restores to the next node, not the previous node end', () => {
  const doc = documentRuntime('continuous');
  const first = { nodeType: 3, nodeValue: 'first', parentNode: null as unknown };
  const second = { nodeType: 3, nodeValue: 'second', parentNode: null as unknown };
  const paragraph = doc.textNodes.first.parentNode as { childNodes: unknown[] };
  paragraph.childNodes.splice(0, paragraph.childNodes.length, first, second);
  first.parentNode = paragraph;
  second.parentNode = paragraph;
  doc.setCaret(second, 0);
  const restored: { node: unknown; start: number }[] = [];
  doc.setTextGeometry((node, start) => {
    restored.push({ node, start });
    const base = node === second ? 340 : 120;
    return [textBox(0, base + start - doc.scroller.scrollTop)];
  });
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  const location = doc.messages.at(-1)?.location;
  assert.deepEqual(location, { kind: 'text', chapterIndex: 0, charOffset: 5 });
  restored.length = 0;
  assert.equal(doc.window.__reader.resolveOffset(location!.charOffset!, 0, 0, 'center'), true);
  assert.ok(
    restored.some((entry) => entry.node === second && entry.start === 0),
    'boundary selects next text node start',
  );
  assert.equal(
    restored.some((entry) => entry.node === first && entry.start === 4),
    false,
    'boundary does not clamp to prior node end',
  );
  const top = doc.messages.filter((message) => message.type === 'offsetScroll').at(-1)!.top!;
  doc.window.__reader.showScroll(top, 0, 1);
  doc.window.__reader.capturePosition({ layoutRevision: 2, navigationRevision: 0 });
  assert.deepEqual(
    doc.messages.at(-1)?.location,
    location,
    'restoring the boundary recaptures the same digest offset',
  );
});

test('capture at trailing soft hyphen restores the preceding printable character', () => {
  const doc = documentRuntime('continuous');
  doc.textNodes.first.nodeValue = 'ab\u00ad';
  doc.setCaret(doc.textNodes.first, 3);
  let restoreStart = -1;
  doc.setTextGeometry((node, start) => {
    if (node === doc.textNodes.first) restoreStart = start;
    return [textBox(0, 340)];
  });
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  const location = doc.messages.at(-1)?.location;
  assert.deepEqual(location, { kind: 'text', chapterIndex: 0, charOffset: 2 });
  assert.equal(doc.window.__reader.resolveOffset(location!.charOffset!, 0, 0, 'center'), true);
  assert.equal(restoreStart, 1, 'the invisible trailing soft hyphen is skipped backward to b');
});

test('centered restore skips an invisible soft hyphen at a digest boundary', () => {
  const doc = documentRuntime('continuous');
  doc.textNodes.first.nodeValue = 'ab\u00adcd';
  doc.setTextGeometry((node, start, end) =>
    node === doc.textNodes.first && start === 2 && end === 3 ? [] : [textBox(0, 340)],
  );
  assert.equal(doc.window.__reader.resolveOffset(2, 0, 0, 'center'), true);
  assert.equal(doc.messages.at(-1)?.top, 0, 'the next printable character is centered');
});

test('an available standards caret API returning null does not fall back to legacy or DOM geometry', () => {
  const doc = documentRuntime('continuous');
  doc.setCaret(doc.textNodes.first, 10);
  Object.assign(doc.document, { caretPositionFromPoint: () => null });
  doc.window.__reader.capturePosition({ layoutRevision: 1, navigationRevision: 0 });
  assert.equal(doc.messages.at(-1)?.location, null);
});

test('missing target text geometry does not silently resolve to a later text node', () => {
  const doc = documentRuntime('continuous');
  const later = { ...doc.textNodes.first, nodeValue: 'later text' };
  const paragraph = doc.textNodes.first.parentNode as { childNodes: unknown[] };
  paragraph.childNodes.push(later);
  doc.setTextGeometry((node) => (node === doc.textNodes.first ? [] : [textBox(0, 340)]));
  assert.equal(doc.window.__reader.resolveOffset(10, 0, 0, 'center'), false);
  assert.equal(
    doc.messages.some((message) => message.type === 'offsetScroll'),
    false,
  );
});
