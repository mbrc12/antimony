import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readingRuntime } from './reader-browser-test';
import { readerCss } from '../src/reader/theme-css';
import { pageThemes } from '../src/theme/colors';
import type { ReaderPreferences } from '../src/reader/preferences';

if (process.platform !== 'darwin') throw new Error('The real-WebKit reader check requires macOS WKWebView.');

const chapters = Array.from({ length: 4 }, (_, chapter) => {
  const paragraphs = Array.from({ length: 90 }, (_, n) => `<p>Chapter ${chapter} sentence ${n}. A deliberately long line of readable text fills the visible page column.</p>`).join('');
  const image = chapter === 3
    ? '<img data-src="delayed.svg" data-image-loading="true" width="80" height="80">'
    : '';
  return `<section data-chapter="${chapter}"><h1>Chapter ${chapter}</h1>${paragraphs}${image}</section>`;
}).join('');
const runtime = readingRuntime({ readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'instant' }, 'webkit-chapter-window');
const preferences = {
  fontSize: 20, lineHeight: 1.45, margin: 24, pageVerticalMargin: 20,
  indentParagraphs: false, justify: false, hyphenate: false,
} as ReaderPreferences;
const css = readerCss(Object.values(pageThemes)[0], preferences);
const html = `<!doctype html><html data-pending data-reading-mode="paginated" data-page-transition="instant"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style><style id="reader-font"></style></head><body><div id="reader-scroll"><div id="reader-content">${chapters}</div></div><div id="reader-boundary-progress" hidden aria-hidden="true"><div class="boundary-backdrop"></div><svg viewBox="0 0 64 64" width="64" height="64"><circle class="boundary-track" cx="32" cy="32" r="28"/><circle class="boundary-arc" cx="32" cy="32" r="28" pathLength="1"/></svg></div><script>
window.visibleLines = function(chapter) {
  const section = document.querySelector('[data-chapter="' + chapter + '"]');
  if (!section) return [];
  const viewport = document.querySelector('#reader-scroll').getBoundingClientRect();
  const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
  const range = document.createRange(), lines = new Map();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    range.selectNodeContents(node);
    if (![...range.getClientRects()].some(rect => rect.right > viewport.left && rect.left < viewport.right && rect.bottom > viewport.top && rect.top < viewport.bottom)) continue;
    for (let index = 0; index < node.length; index++) {
      range.setStart(node, index); range.setEnd(node, index + 1);
      const rect = range.getBoundingClientRect();
      if (!rect.width || rect.left < viewport.left - 0.5 || rect.right > viewport.right + 0.5 || rect.bottom <= viewport.top || rect.top >= viewport.bottom) continue;
      const y = Math.round(rect.top);
      lines.set(y, (lines.get(y) || '') + node.data[index]);
    }
  }
  return [...lines.entries()].sort((a,b) => a[0] - b[0]).map(([,line]) => line.replace(/\\s+/g, ' ').trim()).filter(Boolean);
};
window.chapterStats = function(chapter) {
  const section = document.querySelector('[data-chapter="' + chapter + '"]');
  const viewport = document.querySelector('#reader-scroll');
  const fragments = section ? [...section.getClientRects()].map(rect => ({left:rect.left, right:rect.right, top:rect.top, height:rect.height})) : [];
  return {scrollLeft:viewport.scrollLeft, scrollWidth:viewport.scrollWidth, width:viewport.clientWidth, fragments};
};
window.ReactNativeWebView={messages:[],postMessage(value){
  const message=JSON.parse(value);
  if(message.type==='pageTurn' && message.phase==='settled') {
    window.settledLeft=document.querySelector('[data-chapter="2"]').getBoundingClientRect().left;
    window.beforeLines=window.visibleLines(window.captureChapter);
    window.beforeStats=window.chapterStats(window.captureChapter);
  }
  if(message.type==='pageWindow') {
    window.afterLines=window.visibleLines(window.captureChapter);
    window.afterStats=window.chapterStats(window.captureChapter);
  }
  this.messages.push(message);
}};
</script><script>${runtime}</script></body></html>`;

const directory = await mkdtemp(join(tmpdir(), 'antimony-reader-window-webkit-'));
try {
  const fixturePath = join(directory, 'reader.html');
  await writeFile(fixturePath, html);
  const harnessPath = fileURLToPath(new URL('./reader-window-webkit-harness.swift', import.meta.url));
  for (const height of [300, 700]) {
    const result = spawnSync('swift', [harnessPath, fixturePath, String(height)], { encoding: 'utf8', timeout: 30_000, maxBuffer: 2 * 1024 * 1024 });
    if (result.error) throw new Error(`${result.error.message}\n${result.stderr}`);
    assert.equal(result.status, 0, `WKWebView harness exited ${result.status}:\n${result.stderr}`);
    const report = JSON.parse(result.stdout) as any;
    assert.equal(report.error, undefined, `WKWebView fixture error at ${height}px: ${report.error}`);
    assert.deepEqual(report.initial.visible, [0, 1, 2]);
    assert.equal(report.initial.hidden3, true);
    assert.deepEqual(report.forward.visible, [1, 2, 3]);
    assert.equal(report.forward.waited, true, 'the turn waits for the unready chapter image');
    assert.ok(report.forward.pageWindowAfterSettled, 'pageWindow must follow settled pageTurn');
    assert.equal(report.forward.sameSectionPosition, true, 'chapter 2 section remains in place after rebase');
    assert.ok(report.forward.beforeLines.length > 0);
    assert.deepEqual(report.forward.afterLines, report.forward.beforeLines, 'visible forward-page lines remain unchanged');
    assert.ok(report.forward.pageWindow.pages > 0);
    assert.deepEqual(report.backward.visible, [0, 1, 2]);
    assert.equal(report.backward.pageWindowAfterSettled, true, 'backward rebase follows the settled turn');
    assert.equal(report.backward.pageWindow.page, report.backward.pageWindow.chapters.lastIndexOf(1) + 1,
      'backward turn lands on the final page of the previous chapter');
    assert.ok(report.backward.beforeLines.length > 0);
    assert.deepEqual(report.backward.afterLines, report.backward.beforeLines,
      `visible backward-page lines remain unchanged: ${JSON.stringify({ before: report.backward.beforeStats, after: report.backward.afterStats })}`);
    assert.deepEqual(report.toc.visible, [0, 1, 2], 'a jump into a neighbor selects its surrounding window');
    assert.equal(report.toc.rebased, true, 'the instant jump publishes the new page window');
    assert.deepEqual(report.remote.visible, [2, 3], 'remote TOC-style prepare selects a distant chapter and its neighbor');
    assert.deepEqual(report.continuous.visible, [2], 'continuous mode lays out only its selected chapter');
    assert.equal(report.continuous.chargedBeforeReversal, true, 'the boundary gesture is visible before reversal');
    assert.equal(report.continuous.hiddenAfterReversal, true, 'reversal immediately hides the ring and blur');
    assert.equal(report.continuous.navigatedAfterReversal, false, 'release after reversal does not navigate');
    assert.ok(Math.abs(report.continuous.gap - 377 / 2) < 1, 'trailing gap is half the viewport width');
    assert.equal(report.continuous.progress.beforeReveal.hidden, true, 'first 145ms shows no ring');
    assert.equal(report.continuous.progress.beforeReveal.overlayDisplay, 'none', 'first 145ms has no visible page blur');
    assert.equal(report.continuous.progress.hidden, false, 'the overlay appears after the 150ms delay');
    assert.ok(Math.abs(Number(report.continuous.progress.dashOffset) - (1 - (160 - 150) / 250)) < 0.015,
      `the arc advances from zero over the remaining 250ms: ${JSON.stringify(report.continuous.progress)}`);
    assert.deepEqual(report.continuous.progress.backdrop, {
      left: 0, top: 0, width: report.continuous.progress.viewport.width, height: report.continuous.progress.viewport.height,
    }, 'the blur covers the viewport');
    assert.equal(report.continuous.progress.rect.width, 64);
    assert.equal(report.continuous.progress.rect.height, 64);
    assert.ok(Math.abs(report.continuous.progress.rect.left + 32 - report.continuous.progress.viewport.width / 2) < 1,
      `indicator horizontal placement: ${JSON.stringify(report.continuous.progress)}`);
    assert.ok(Math.abs(report.continuous.progress.rect.top + 32 - report.continuous.progress.viewport.height / 2) < 1,
      `indicator vertical placement: ${JSON.stringify(report.continuous.progress)}`);
    assert.equal(report.continuous.completedBeforeRelease, false, 'full charge does not post before touch release');
    assert.equal(report.continuous.fullProgress.hidden, false, 'the filled circle remains visible until release');
    assert.equal(parseFloat(report.continuous.fullProgress.dashOffset), 0, '250ms of visible progress fills the circle');
    assert.equal(report.continuous.boundary?.direction, 1, 'release requests the next chapter');
    assert.equal(report.continuous.placedTop, 100, 'the host can place the new chapter');
    assert.equal(report.continuous.normalOverflow, 'auto', 'the new chapter uses ordinary native scrolling');
    assert.equal(report.continuous.ordinaryScrollTop, 120, 'native scrolling changes the chapter position normally');
    console.log(`WKWebView chapter windows passed at 377 × ${height} CSS pixels`);
  }
} finally { await rm(directory, { recursive: true, force: true }); }
