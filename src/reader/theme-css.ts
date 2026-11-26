/**
 * Reader CSS — pure TS.
 *
 * PageTheme + typography → the single <style> the reader WebView gets.
 * Colors come from src/theme/colors.ts (the one color config); every
 * non-color value here is a PLACEHOLDER for the user to direct.
 */

import type { PageTheme } from '@/theme/colors';

/** PageTheme → CSS custom properties (also used for live theme changes). */
export function pageThemeVars(t: PageTheme): Record<string, string> {
  return {
    '--page-bg': t.background,
    '--ink': t.ink,
    '--ink-dimmed': t.inkDimmed,
    '--accent': t.accent,
    '--link': t.link,
    '--selection': t.selection,
  };
}

/** Placeholder typography values — user-directed later. */
export interface ReaderTypography {
  fontPx: number;
  lineHeight: number;
}

export const DEFAULT_TYPOGRAPHY: ReaderTypography = { fontPx: 17, lineHeight: 1.6 };

/**
 * The complete reader stylesheet.
 *
 * Layout model: #reader-content is a horizontal multi-column strip whose
 * column width is exactly the viewport, so one page = one column and page
 * math stays exact. #reader-scroll hides the strip and slides per page.
 * Horizontal page margins are per-column padding on every direct child,
 * which keeps text off the screen edges without breaking the math.
 */
export function readerCss(t: PageTheme, ty: ReaderTypography = DEFAULT_TYPOGRAPHY): string {
  const vars = Object.entries(pageThemeVars(t))
    .map(([k, v]) => `${k}: ${v};`)
    .join('\n  ');

  return `
  :root {
    ${vars}
    --font-px: ${ty.fontPx}px;
    --line-height: ${ty.lineHeight};
    --page-pad-x: 18px;          /* placeholder horizontal page margin */
    --page-pad-y: 24px;          /* placeholder vertical page margin   */
    --font-family: 'Iowan Old Style', 'Palatino', Georgia, serif;  /* placeholder */
  }

  html, body {
    margin: 0;
    height: 100%;
    overflow: hidden;
    background: var(--page-bg);
  }
  #reader-scroll {
    height: 100%;
    overflow-x: hidden;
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

  /* ── placeholder element styles — every value user-directed ── */
  #reader-content p { margin: 0 0 0.9em; }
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
    max-width: 100%;
    margin: 1em auto;
  }
  #reader-content figure { margin: 1em 0; break-inside: avoid; }
  #reader-content a { color: var(--link); }
  #reader-content hr { border: none; border-top: 1px solid var(--ink-dimmed); margin: 1.5em 0; }
  #reader-content em { font-style: italic; }
  #reader-content ::selection { background: var(--selection); }
  /* illustrations marked black-on-transparent follow the page ink */
  #reader-content img.tintable { filter: none; }
`;
}
