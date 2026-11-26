import config from '@/theme/config.json';
import type { ReadingFlow } from './preferences';
import { readingRuntime } from './reading-runtime';

export function buildReaderDocument(
  body: string,
  css: string,
  flow: ReadingFlow,
  language?: string,
  hyphenate?: boolean,
  startAt: 'start' | 'end' = 'start',
  anchor?: string,
): string {
  const lang = language && /^[a-zA-Z0-9-]+$/.test(language) ? language : 'und';
  return `<!DOCTYPE html>
<html lang="${lang}" data-pending data-anchor="${anchor && /^[A-Za-z0-9_.:-]+$/.test(anchor) ? anchor : ''}" data-start-at="${startAt}" data-hyphenate="${hyphenate !== false}" data-reading-mode="${flow.readingMode}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"/>
<style>
html { -webkit-locale: '${lang}'; }
/* Hidden until the reader's font and layout are applied, so the text never
   reflows in front of the reader. */
html[data-pending] #reader-scroll, html[data-pending] body { visibility: hidden; }
${css}
/* Snapshot only the book page, with the paper color in both frames. */
:root { view-transition-name: none; }
html[data-reading-mode="paginated"] #reader-scroll {
  view-transition-name: reader-page;
  background: var(--page-bg);
}
/* Theme wipes capture the reader area as its own group and reveal the new
   colors with a top-to-bottom sweep. Engines without view transitions (and
   Reduce Motion) keep the simple color fade. */
html.theme-wipe #reader-scroll { view-transition-name: theme-page; }
::view-transition-old(theme-page) { animation: none; }
::view-transition-new(theme-page) {
  animation: theme-wipe ${config.readerControls.themeWipeMs}ms ease-in-out;
}
@keyframes theme-wipe {
  from { clip-path: inset(0 0 100% 0); }
  to { clip-path: inset(0 0 0 0); }
}
::view-transition-group(reader-page) {
  animation-duration: ${config.pagination.crossfadeMs}ms;
  animation-timing-function: ease-in-out;
}
</style>
<style id="reader-font"></style>
</head>
<body>
<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" style="position:absolute">
  <defs>
    <filter id="reader-image-tint" color-interpolation-filters="sRGB">
      <feColorMatrix id="reader-image-tint-matrix" type="matrix"/>
    </filter>
  </defs>
</svg>
<div id="reader-scroll"><div id="reader-content">${body}</div></div>
<script>${readingRuntime(flow)}</script>
</body>
</html>`;
}
