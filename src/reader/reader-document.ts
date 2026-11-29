import config from '@/theme/config.json';
import type { ReadingFlow } from './preferences';
import { browserRuntime, readerRuntimeOptions, type BrowserModule } from './reading-runtime';

// Metro compiles browser-only TypeScript to a dependency graph of source strings.
const { browserModule } = require('./web-runtime/runtime') as { browserModule: BrowserModule };
const readingRuntime = browserRuntime(browserModule);

export function buildReaderDocument(
  body: string,
  css: string,
  flow: ReadingFlow,
  language?: string,
  hyphenate?: boolean,
  documentId = '',
  initialFont?: { stack: string; faces: string },
): string {
  const lang = language && /^[a-zA-Z0-9-]+$/.test(language) ? language : 'und';
  return `<!DOCTYPE html>
<html lang="${lang}" data-pending data-hyphenate="${hyphenate !== false}" data-reading-mode="${flow.readingMode}" data-page-transition="${flow.pageTransition}">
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
/* Each transition matches its own child animations. A shorter group than the
   child would remove the snapshot halfway and flash the live page. */
html[data-page-transition="fade"]::view-transition-group(reader-page) {
  animation-duration: ${config.pagination.crossfadeMs}ms;
  animation-timing-function: ease-in-out;
}
html[data-page-transition="slide"]::view-transition-group(reader-page) {
  animation-duration: ${config.pagination.slideMs}ms;
  animation-timing-function: cubic-bezier(0.22, 0.61, 0.36, 1);
}
::view-transition-old(reader-page),
::view-transition-new(reader-page) {
  background: var(--page-bg);
}
/* Slide: the old page travels out over the new one, which stays put. */
@keyframes page-slide-forward {
  from { transform: translateX(0); }
  to { transform: translateX(-100%); }
}
@keyframes page-slide-backward {
  from { transform: translateX(0); }
  to { transform: translateX(100%); }
}
html[data-page-transition="slide"]::view-transition-old(reader-page) {
  z-index: 2;
  animation: page-slide-forward ${config.pagination.slideMs}ms cubic-bezier(0.22, 0.61, 0.36, 1);
  box-shadow: 0 0 12px rgb(0 0 0 / 0.18);
}
html[data-page-transition="slide"][data-turn-direction="backward"]::view-transition-old(reader-page) {
  animation-name: page-slide-backward;
}
html[data-page-transition="slide"]::view-transition-new(reader-page) {
  animation: none;
}
/* Fast fade: the old page stays opaque underneath while the new one dissolves
   in above it. Fading both at once shows the paper through the middle. */
html[data-page-transition="fade"]::view-transition-old(reader-page) {
  animation: none;
}
@keyframes page-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
html[data-page-transition="fade"]::view-transition-new(reader-page) {
  animation: page-fade-in ${config.pagination.crossfadeMs}ms cubic-bezier(0.8, 0, 0.2, 1) both;
}
</style>
<style id="reader-font">${initialFont?.faces ?? ''}</style>
<style>:root { --font-family: ${initialFont?.stack ?? 'serif'}; }</style>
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
<script>${readingRuntime(readerRuntimeOptions(flow.pageDirection, documentId))}</script>
</body>
</html>`;
}
