import assert from 'node:assert/strict';
import { test } from 'node:test';
import config from '@/theme/config.json';
import { pageThemes } from '@/theme/colors';
import { readerCss, textLayoutVars, type TextLayout } from '../theme-css';

const layout: TextLayout = {
  fontSize: config.reader.fontSize,
  lineHeight: config.reader.lineHeight,
  margin: config.reader.margin,
  pageVerticalMargin: config.reader.pageVerticalMargin,
  indentParagraphs: config.reader.indentParagraphs,
  justify: config.reader.justify,
  hyphenate: config.reader.hyphenate,
};

test('paginated vertical margin is a live CSS variable for both edges and images', () => {
  assert.equal(textLayoutVars({ ...layout, pageVerticalMargin: 48 })['--page-pad-y'], '48px');
  const theme = pageThemes['paper-light'];
  const css = readerCss(theme, {
    ...layout,
    theme: 'paper-light',
    font: 'lora',
    tintImages: false,
    readingMode: 'paginated',
    pageDirection: 'horizontal',
    pageTransition: 'instant',
  });
  assert.match(css, /html\[data-reading-mode="paginated"\] body\s*\{\s*padding-block: var\(--page-pad-y\)/);
  assert.match(css, /max-height: calc\(100vh - 2 \* var\(--page-pad-y\) - 4em\)/);
  assert.match(css, /html\[data-reading-mode="continuous"\] body\s*\{\s*padding-bottom: 0/);
  assert.match(css, /html body\s*\{[^}]*margin: 0;[^}]*width: 100%;/);
  assert.match(css, /column-width: var\(--page-width, 100vw\)/);
  assert.match(css, /\[data-chapter\] ~ \[data-chapter\]\s*\{\s*break-before: column/);
  assert.doesNotMatch(css, /\[data-reading-mode="continuous"\][^{]*\[data-chapter\][^{]*\{\s*break-before/);
  assert.doesNotMatch(css, /content-visibility\s*:\s*auto/, 'offscreen chapters must retain their real scroll geometry');
});

test('paragraph spacing leaves publisher horizontal margins intact', () => {
  const css = readerCss(pageThemes['paper-light'], {
    ...layout,
    theme: 'paper-light', font: 'lora', tintImages: false,
    readingMode: 'paginated', pageDirection: 'horizontal', pageTransition: 'instant',
  });
  assert.match(css, /margin-block: 0 [\d.]+em;/);
  assert.doesNotMatch(css, /margin: 0 0 [\d.]+em;/);
});
