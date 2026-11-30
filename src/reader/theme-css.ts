/**
 * Reader CSS — pure TS.
 *
 * PageTheme + typography → the single <style> the reader WebView gets.
 * Colors come from src/theme/colors.ts (the one color config); every
 * non-color value here is a PLACEHOLDER for the user to direct.
 */

import { readerAccent, type PageTheme } from '@/theme/colors';
import config from '@/theme/config.json';
import type { ReaderPreferences, ReadingFlow } from './preferences';

/** PageTheme → CSS custom properties (also used for live theme changes). */
export function pageThemeVars(t: PageTheme): Record<string, string> {
  return {
    '--page-bg': t.background,
    '--ink': t.ink,
    '--ink-dimmed': t.inkDimmed,
    '--accent': readerAccent,
    '--link': t.link,
    '--selection': t.selection,
    '--pressed': t.pressed,
  };
}

export type TextLayout = Omit<ReaderPreferences, 'theme' | 'font' | 'tintImages' | keyof ReadingFlow>;

export function textLayoutVars(layout: TextLayout) {
  const { fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate } = layout;
  return {
    '--font-px': `${fontSize}px`,
    '--line-height': String(lineHeight),
    '--page-pad-x': `${margin}px`,
    '--page-pad-y': `${pageVerticalMargin}px`,
    '--paragraph-indent': indentParagraphs ? `${config.reader.paragraphIndentEm}em` : '0',
    '--paragraph-gap': indentParagraphs ? '0' : `${config.reader.paragraphGapEm}em`,
    '--text-align': justify ? 'justify' : 'start',
    '--hyphens': hyphenate ? 'auto' : 'none',
  };
}

/**
 * The complete reader stylesheet.
 *
 * Layout model: #reader-content is a horizontal multi-column strip whose
 * column width is exactly the viewport, so one page = one column and page
 * math stays exact. #reader-scroll hides the strip and slides per page.
 * Horizontal page margins are per-column padding on every direct child,
 * which keeps text off the screen edges without breaking the math.
 */
export function readerCss(theme: PageTheme, preferences: ReaderPreferences): string {
  const vars = Object.entries({ ...pageThemeVars(theme), ...textLayoutVars(preferences) })
    .map(([k, v]) => `${k}: ${v};`)
    .join('\n  ');

  return `
  :root {
    ${vars}
    --font-family: serif; /* replaced when the selected face loads */
  }

  html, body {
    margin: 0;
    height: 100%;
    overflow: hidden;
    background: var(--page-bg);
    -webkit-tap-highlight-color: transparent;
    /* Theme switches ease instead of flashing one frame. */
    transition: background-color 180ms ease;
  }

  /* Theme changes suppress the color fades while the wipe snapshot runs;
     the wipe itself lives in the document styles next to the page-turn
     snapshot rules. Engines without view transitions (and Reduce Motion)
     keep these color fades. */
  html.theme-wipe, html.theme-wipe body, html.theme-wipe #reader-content { transition: none; }
  /* The reader owns the viewport; book body margins must not add page gutters. */
  html body {
    box-sizing: border-box;
    margin: 0;
    width: 100%;
    padding-inline: 0;
    padding-block: ${config.reader.pagePaddingTop}px ${config.reader.pagePaddingBottom}px;
  }
  html[data-reading-mode="paginated"] body {
    padding-block: var(--page-pad-y);
  }
  #reader-scroll {
    height: 100%;
    overflow: hidden;
  }
  #reader-content {
    height: 100%;
    column-width: var(--page-width, 100vw);
    column-gap: 0;
    column-fill: auto;
    color: var(--ink);
    font-family: var(--font-family);
    font-size: var(--font-px);
    line-height: var(--line-height);
    /* Alignment and hyphenation ride inheritance: a book rule on any
       element (centered heading, poem, epigraph) always beats them, with
       no per-vocabulary exclusion list. */
    text-align: var(--text-align);
    -webkit-hyphens: var(--hyphens);
    hyphens: var(--hyphens);
    transition: color 180ms ease;
  }
  #reader-content > * {
    padding-left: var(--page-pad-x);
    padding-right: var(--page-pad-x);
  }
  /* Keep chapter margins inside their own formatting context. Otherwise the
     first visible chapter can start lower than it does after a window shift. */
  html[data-reading-mode="paginated"] #reader-content > [data-chapter] {
    display: flow-root;
  }
  /* Every chapter starts a fresh page. */
  html[data-reading-mode="paginated"] #reader-content > [data-window-visible] ~ [data-window-visible] {
    break-before: column;
  }
  #reader-content > [data-chapter][hidden] {
    display: none !important;
  }

  html[data-reading-mode="paginated"] #reader-scroll {
    touch-action: none;
  }
  html[data-reading-mode="continuous"] {
    overflow-x: hidden;
    overflow-y: auto;
  }
  html[data-reading-mode="continuous"] body,
  html[data-reading-mode="continuous"] #reader-scroll,
  html[data-reading-mode="continuous"] #reader-content {
    height: auto;
    overflow: visible;
  }
  html[data-reading-mode="continuous"] body {
    padding-bottom: 50vw;
  }
  #reader-boundary-progress {
    position: fixed;
    left: 0;
    top: 0;
    width: 100vw;
    height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    z-index: 5;
    color: var(--ink);
  }
  #reader-boundary-progress[hidden] { display: none; }
  #reader-boundary-progress .boundary-backdrop {
    position: absolute;
    inset: 0;
    -webkit-backdrop-filter: blur(8px);
    backdrop-filter: blur(8px);
  }
  #reader-boundary-progress svg { position: relative; display: block; }
  #reader-boundary-progress circle {
    fill: none;
    stroke: currentColor;
    stroke-width: 8px;
  }
  #reader-boundary-progress .boundary-track { opacity: 0.2; }
  #reader-boundary-progress .boundary-arc {
    stroke-dasharray: 1;
    stroke-dashoffset: 1;
    transform: rotate(-90deg);
    transform-origin: center;
  }
  html[data-reading-mode="continuous"] #reader-content {
    column-width: auto;
  }
  /* ── placeholder element styles — every value user-directed ── */
  #reader-content p:not(hgroup *, [epub\\:type~="z3998:poem"] *, [epub\\:type~="z3998:song"] *, [epub\\:type~="z3998:verse"] *) {
    margin-block: 0 ${config.reader.paragraphGapEm}em;
  }
  #reader-content p:not([epub\\:type]):not(hgroup *, header *, figure *, [epub\\:type~="z3998:poem"] *):not(hgroup + p, h1 + p, h2 + p, h3 + p, h4 + p, h5 + p, h6 + p, header + p, hr + p) {
    margin-block-end: var(--paragraph-gap);
    text-indent: var(--paragraph-indent);
  }
  /* Headings inside an hgroup are the book's centered title block: the
     book's spacing and sizing apply there, ours applies to standalone
     headings only. */
  #reader-content :is(h1, h2, h3):not(hgroup *) {
    margin: 1.4em 0 0.7em;
    line-height: 1.25;
  }
  #reader-content h2:not(hgroup *) { font-size: 1.3em; }
  /* Element-level defaults: a book's own blockquote and figure insets win. */
  blockquote { margin: 1em 0; padding-left: 1em; }
  #reader-content img, #reader-content figure img {
    display: block;
    width: auto;
    height: auto;
    max-height: calc(100vh - ${config.reader.pagePaddingTop + config.reader.pagePaddingBottom}px - 4em);
    object-fit: contain;
    break-inside: avoid;
    margin: 1em auto;
  }
  html[data-reading-mode="paginated"] #reader-content img {
    max-height: calc(100vh - 2 * var(--page-pad-y) - 4em);
  }
  /* Paint a rotating arc in the existing image box: no wrapper and no
     additional layout geometry. The static fallback remains visible where
     custom-property animation is unavailable. */
  @property --reader-image-angle {
    syntax: '<angle>';
    inherits: false;
    initial-value: 0deg;
  }
  #reader-content img[data-image-loading="true"] {
    background-image: conic-gradient(from var(--reader-image-angle, 0deg), transparent 0deg 285deg, var(--ink) 285deg 360deg);
    background-position: center;
    background-repeat: no-repeat;
    background-size: 1.25em 1.25em;
    -webkit-mask-image: radial-gradient(transparent 50%, #000 52% 68%, transparent 70%);
    mask-image: radial-gradient(transparent 50%, #000 52% 68%, transparent 70%);
    -webkit-mask-size: 1.25em 1.25em;
    mask-size: 1.25em 1.25em;
    -webkit-mask-position: center;
    mask-position: center;
    -webkit-mask-repeat: no-repeat;
    mask-repeat: no-repeat;
    animation: reader-image-spinner 900ms linear infinite;
  }
  @keyframes reader-image-spinner {
    to { --reader-image-angle: 359deg; }
  }
  @media (prefers-reduced-motion: reduce) {
    #reader-content img[data-image-loading="true"] { animation: none; }
  }
  #reader-content figure { break-inside: avoid; }
  #reader-content figure img { margin-block: 0; }
  /* Default width cap only. Kept element-level so a book's own figure
     rules (half-page plates, full-width scans) override it. */
  img { max-width: 100%; }
  figure { margin: 1em 0; }
  #reader-content a {
    color: var(--link);
    -webkit-tap-highlight-color: var(--pressed);
  }
  #reader-content hr { border: none; border-top: 1px solid var(--ink-dimmed); }
  /* Element-level so a book's centered scene breaks (margin: auto) win. */
  hr { margin: 1.5em 0; }
  #reader-content ::selection { background: var(--selection); }
  /* Image filters are reader-owned. Books invert images under a
     prefers-color-scheme media query, which follows the system setting
     rather than the selected page theme; neutralize it so the Tint images
     switch is the only inversion mechanism. */
  #reader-content :is(img, svg) {
    filter: none;
    background: none;
  }
  html[data-tint-images="true"] #reader-content :is(img, svg) {
    filter: url(#reader-image-tint);
  }
  html[data-tint-images="true"] #reader-content img[data-image-loading="true"] {
    filter: none;
  }
`;
}
