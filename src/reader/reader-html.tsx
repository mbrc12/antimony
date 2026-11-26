/**
 * ReaderHtml — the reading surface.
 *
 * A WebView that renders the chapter body (prepared by content.ts) inside a
 * paginated document. One column = one page. Talks to React Native through
 * a tiny bridge:
 *
 *   WebView → RN  postMessage({ type: 'ready' | 'toggle' | 'progress', ... })
 *   RN → WebView ReaderHtmlHandle methods → injected __reader.* calls
 *
 * Tap zones (placeholder): left third = previous page, right third = next,
 * center = toggle chrome overlays.
 */
import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import { type WebViewMessageEvent } from 'react-native-webview';
import { TypedWebView } from '@/components/typed-webview';
import type { PageTheme } from '@/theme/colors';
import { pageThemeVars } from './theme-css';

export type ReaderHtmlMessage =
  | { type: 'ready'; page: number; pages: number }
  | { type: 'toggle' }
  | { type: 'progress'; page: number; pages: number };

export interface ReaderHtmlHandle {
  nextPage(): void;
  prevPage(): void;
  setFontSize(px: number): void;
  /** live page-theme change (initial theme is baked into the css prop) */
  setPageTheme(theme: PageTheme): void;
}

interface ReaderHtmlProps {
  /** body html from reader/content.ts (book CSS stripped, imgs rewritten) */
  bodyHtml: string;
  /** the full reader stylesheet from reader/theme-css.ts */
  css: string;
  /** base URL for relative refs — the book's image cache directory */
  baseUrl: string;
  onMessage(message: ReaderHtmlMessage): void;
}

/** The in-page runtime. Kept tiny and readable — this is the pagination engine. */
const RUNTIME = `
window.__reader = {
  page: 1,
  pages: 1,
  post: function (m) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(m));
  },
  content: function () { return document.getElementById('reader-content'); },
  scroll: function () { return document.getElementById('reader-scroll'); },
  measure: function () {
    var c = this.content();
    this.pages = Math.max(1, Math.ceil(c.scrollWidth / window.innerWidth));
  },
  scrollTo: function (page) {
    this.page = Math.min(this.pages, Math.max(1, page));
    this.scroll().scrollLeft = (this.page - 1) * window.innerWidth;
    this.post({ type: 'progress', page: this.page, pages: this.pages });
  },
  go: function (delta) { this.measure(); this.scrollTo(this.page + delta); },
  next: function () { this.go(1); },
  prev: function () { this.go(-1); },
  tap: function (x) {
    var w = window.innerWidth;
    if (x < w * 0.3) this.prev();
    else if (x > w * 0.7) this.next();
    else this.post({ type: 'toggle' });
  },
  setFontSize: function (px) {
    document.documentElement.style.setProperty('--font-px', px + 'px');
    var self = this;
    setTimeout(function () { self.measure(); self.scrollTo(1); }, 100);
  },
  setTheme: function (vars) {
    for (var k in vars) document.documentElement.style.setProperty(k, vars[k]);
  },
  init: function () {
    this.measure();
    this.post({ type: 'ready', page: 1, pages: this.pages });
  },
  remeasure: function () {
    this.measure();
    if (this.page > this.pages) this.page = this.pages;
    this.post({ type: 'progress', page: this.page, pages: this.pages });
  }
};

document.addEventListener('click', function (e) {
  if (e.target.closest && e.target.closest('a')) e.preventDefault();  // no navigation
  window.__reader.tap(e.clientX);
});

// run now — this script sits at the end of <body>, the DOM is ready, and
// WKWebView often never fires window 'load' for injected documents
window.__reader.init();

// images decode after first layout and change the column count — re-measure
var remeasureTimer = null;
function scheduleRemeasure() {
  if (remeasureTimer) clearTimeout(remeasureTimer);
  remeasureTimer = setTimeout(function () { window.__reader.remeasure(); }, 250);
}
Array.prototype.forEach.call(document.images, function (img) {
  img.addEventListener('load', scheduleRemeasure);
  img.addEventListener('error', scheduleRemeasure);
});
`;

function buildDocument(bodyHtml: string, css: string): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"/>
<style>${css}</style>
</head>
<body>
<div id="reader-scroll"><div id="reader-content">${bodyHtml}</div></div>
<script>${RUNTIME}</script>
</body>
</html>`;
}

export const ReaderHtml = forwardRef<ReaderHtmlHandle, ReaderHtmlProps>(
  function ReaderHtml({ bodyHtml, css, baseUrl, onMessage }, ref) {
    const webRef = useRef<{ injectJavaScript: (js: string) => void } | null>(null);

    const source = useMemo(
      () => ({ html: buildDocument(bodyHtml, css), baseUrl }),
      [bodyHtml, css, baseUrl],
    );

    const call = (js: string): void => {
      webRef.current?.injectJavaScript(`if (window.__reader) { ${js} } true;`);
    };

    useImperativeHandle(ref, () => ({
      nextPage: () => call('window.__reader.next()'),
      prevPage: () => call('window.__reader.prev()'),
      setFontSize: (px: number) => call(`window.__reader.setFontSize(${JSON.stringify(px)})`),
      setPageTheme: (theme: PageTheme) =>
        call(
          `window.__reader.setTheme(${JSON.stringify(pageThemeVars(theme))})`,
        ),
    }));

    return (
      <TypedWebView
        ref={webRef}
        source={source}
        originWhitelist={['*']}
        javaScriptEnabled
        scrollEnabled={false}
        onMessage={(event: WebViewMessageEvent) => {
          try {
            onMessage(JSON.parse(event.nativeEvent.data) as ReaderHtmlMessage);
          } catch {
            // not ours — ignore
          }
        }}
      />
    );
  },
);
