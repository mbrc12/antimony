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
  assert.match(css, /html\[data-reading-mode="continuous"\] body\s*\{\s*padding-bottom: 50vw/);
  assert.match(css, /#reader-boundary-progress\s*\{[^}]*position: fixed;[^}]*width: 100vw;[^}]*height: 100vh;[^}]*align-items: center;[^}]*justify-content: center/);
  assert.match(css, /#reader-boundary-progress \.boundary-backdrop\s*\{[^}]*position: absolute;[^}]*inset: 0;[^}]*-webkit-backdrop-filter: blur\(8px\);[^}]*backdrop-filter: blur\(8px\)/);
  assert.match(css, /#reader-boundary-progress circle\s*\{[^}]*fill: none/);
  assert.match(css, /#reader-boundary-progress circle\s*\{[^}]*stroke-width: 8px/);
  assert.match(css, /html body\s*\{[^}]*margin: 0;[^}]*width: 100%;/);
  assert.match(css, /column-width: var\(--page-width, 100vw\)/);
  assert.match(css, /\[data-window-visible\] ~ \[data-window-visible\]\s*\{\s*break-before: column/);
  assert.match(css, /\[data-chapter\]\[hidden\]\s*\{\s*display: none/);
  assert.doesNotMatch(css, /\[data-reading-mode="continuous"\][^{]*\[data-chapter\][^{]*\{\s*break-before/);
  assert.doesNotMatch(css, /content-visibility\s*:\s*auto/, 'offscreen chapters must retain their real scroll geometry');
  assert.match(css, /@property --reader-image-angle/);
  assert.match(css, /img\[data-image-loading="true"\][^{]*\{[^}]*conic-gradient\(from var\(--reader-image-angle, 0deg\)[^;]*var\(--ink\)/);
  assert.match(css, /@keyframes reader-image-spinner\s*\{\s*to\s*\{\s*--reader-image-angle: 359deg/);
  const indicatorMaskRule = css.match(/#reader-content img\[data-image-loading="true"\]\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(indicatorMaskRule, /-webkit-mask-size: 1\.25em 1\.25em/);
  assert.match(indicatorMaskRule, /(?<!-webkit-)mask-size: 1\.25em 1\.25em/);
  assert.match(indicatorMaskRule, /-webkit-mask-position: center/);
  assert.match(indicatorMaskRule, /(?<!-webkit-)mask-position: center/);
  assert.match(indicatorMaskRule, /-webkit-mask-repeat: no-repeat/);
  assert.match(indicatorMaskRule, /(?<!-webkit-)mask-repeat: no-repeat/);
  assert.match(css, /html\[data-tint-images="true"\] #reader-content img\[data-image-loading="true"\]\s*\{\s*filter: none/);
  assert.doesNotMatch(css, /@keyframes reader-image-spinner[^}]*background-size/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*\{[^}]*animation: none/);
  const indicatorRule = css.match(/#reader-content img\[data-image-loading="true"\]\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.doesNotMatch(indicatorRule, /(?:^|;)\s*(?:position|width|height|margin|padding)\s*:/, 'spinner must not change image geometry');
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
