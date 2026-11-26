import config from '@/theme/config.json';
import type { ReadingFlow } from './preferences';
import { readingRuntime } from './reading-runtime';

export function buildReaderDocument(
  body: string,
  css: string,
  flow: ReadingFlow,
  language?: string,
  hyphenate?: boolean,
): string {
  const lang = language && /^[a-zA-Z0-9-]+$/.test(language) ? language : 'und';
  return `<!DOCTYPE html>
<html lang="${lang}" data-hyphenate="${hyphenate !== false}" data-reading-mode="${flow.readingMode}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"/>
<style>
html { -webkit-locale: '${lang}'; }
${css}
/* Snapshot only the book page, with the paper color in both frames. */
:root { view-transition-name: none; }
html[data-reading-mode="paginated"] #reader-scroll {
  view-transition-name: reader-page;
  background: var(--page-bg);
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
