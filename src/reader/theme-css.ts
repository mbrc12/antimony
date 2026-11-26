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
  const { fontSize, lineHeight, margin, indentParagraphs, justify, hyphenate } = layout;
  return {
    '--font-px': `${fontSize}px`,
    '--line-height': String(lineHeight),
    '--page-pad-x': `${margin}px`,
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
  }
  /* Shrink the pagination viewport so every column has the same gutters. */
  body {
    box-sizing: border-box;
    padding-block: ${config.reader.pagePaddingTop}px ${config.reader.pagePaddingBottom}px;
  }
  #reader-scroll {
    height: 100%;
    overflow: hidden;
  }
  #reader-content {
    height: 100%;
    column-width: 100vw;
    column-gap: 0;
    column-fill: auto;
    color: var(--ink);
    font-family: var(--font-family);
    font-size: var(--font-px);
    line-height: var(--line-height);
  }
  #reader-content > * {
    padding-left: var(--page-pad-x);
    padding-right: var(--page-pad-x);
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
  html[data-reading-mode="continuous"] #reader-content {
    column-width: auto;
  }

  /* ── placeholder element styles — every value user-directed ── */
  #reader-content p {
    margin: 0 0 ${config.reader.paragraphGapEm}em;
    text-align: var(--text-align);
    -webkit-hyphens: var(--hyphens);
    hyphens: var(--hyphens);
  }
  #reader-content p:not([epub\\:type]):not(hgroup *, figure *, [epub\\:type~="z3998:poem"] *) {
    margin-block-end: var(--paragraph-gap);
    text-indent: var(--paragraph-indent);
  }
  #reader-content h1, #reader-content h2, #reader-content h3 {
    margin: 1.4em 0 0.7em;
    line-height: 1.25;
  }
  #reader-content h2 { font-size: 1.3em; }
  #reader-content blockquote {
    margin: 1em 0;
    padding-left: 1em;
  }
  #reader-content img, #reader-content figure img {
    display: block;
    width: auto;
    height: auto;
    max-width: 100%;
    max-height: calc(100vh - ${config.reader.pagePaddingTop + config.reader.pagePaddingBottom}px - 4em);
    object-fit: contain;
    break-inside: avoid;
    margin: 1em auto;
  }
  #reader-content figure { margin: 1em 0; break-inside: avoid; }
  #reader-content figure img { margin-block: 0; }
  #reader-content a {
    color: var(--link);
    -webkit-tap-highlight-color: var(--pressed);
  }
  #reader-content hr { border: none; border-top: 1px solid var(--ink-dimmed); margin: 1.5em 0; }
  #reader-content em { font-style: italic; }
  #reader-content ::selection { background: var(--selection); }
  html[data-tint-images="true"] #reader-content :is(img, svg) {
    filter: url(#reader-image-tint);
  }
`;
}
