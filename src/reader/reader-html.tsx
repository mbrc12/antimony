/**
 * ReaderHtml — the reading surface.
 *
 * A WebView that renders the chapter body (prepared by content.ts) inside a
 * paginated document. One column = one page. Talks to React Native through
 * a tiny bridge:
 *
 *   WebView → RN  postMessage({ type: 'ready' | 'toggle' | 'progress', ... })
 *   RN → WebView injects theme, font and text layout changes
 *
 * Tap zones (placeholder): left third = previous page, right third = next,
 * center = toggle chrome overlays.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { TypedWebView, type WebViewRefShape } from '@/components/typed-webview';
import { pageThemes } from '@/theme/colors';
import { webFont } from './fonts';
import { defaultReaderPreferences, type ReaderPreferences } from './preferences';
import { pageThemeVars, readerCss, textLayoutVars } from './theme-css';

export type ReaderHtmlMessage =
  | { type: 'ready'; page: number; pages: number }
  | { type: 'toggle' }
  | { type: 'progress'; page: number; pages: number };

interface ReaderHtmlProps {
  bodyHtml: string;
  baseUrl: string;
  language: string | undefined;
  preferences: ReaderPreferences;
  onMessage(message: ReaderHtmlMessage): void;
}

const INITIAL_CSS = readerCss(pageThemes[defaultReaderPreferences.theme], defaultReaderPreferences);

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
  setVars: function (vars) {
    for (var k in vars) document.documentElement.style.setProperty(k, vars[k]);
  },
  setLayout: function (vars) {
    this.setVars(vars);
    scheduleRemeasure();
  },
  setFont: function (font) {
    document.getElementById('reader-font').textContent = font.faces;
    this.setVars({ '--font-family': font.stack });
    var content = this.content();
    // Force layout to request the font before waiting for the new metrics.
    content.getBoundingClientRect();
    scheduleRemeasure();
    document.fonts.ready.then(scheduleRemeasure);
  },
  init: function () {
    this.measure();
    this.post({ type: 'ready', page: 1, pages: this.pages });
  },
  remeasure: function () {
    this.measure();
    this.scrollTo(this.page);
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
  remeasureTimer = setTimeout(function () { window.__reader.remeasure(); }, 40);
}
window.addEventListener('resize', scheduleRemeasure);
Array.prototype.forEach.call(document.images, function (img) {
  img.addEventListener('load', scheduleRemeasure);
  img.addEventListener('error', scheduleRemeasure);
});
`;

function buildDocument(bodyHtml: string, language?: string): string {
  const lang = language && /^[a-zA-Z0-9-]+$/.test(language) ? language : 'und';
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"/>
<style>${INITIAL_CSS}</style>
<style id="reader-font"></style>
</head>
<body>
<div id="reader-scroll"><div id="reader-content">${bodyHtml}</div></div>
<script>${RUNTIME}</script>
</body>
</html>`;
}

export function ReaderHtml({ bodyHtml, baseUrl, language, preferences, onMessage }: ReaderHtmlProps) {
  const webRef = useRef<WebViewRefShape>(null);
  const [documentVersion, setDocumentVersion] = useState(0);
  const { theme, font, fontSize, lineHeight, margin, indentParagraphs, justify, hyphenate } = preferences;
  const source = useMemo(
    () => ({ html: buildDocument(bodyHtml, language), baseUrl }),
    [bodyHtml, language, baseUrl],
  );

  useEffect(() => {
    if (documentVersion) send('setVars', pageThemeVars(pageThemes[theme]));
  }, [documentVersion, theme]);

  useEffect(() => {
    if (documentVersion) {
      send('setLayout', textLayoutVars({ fontSize, lineHeight, margin, indentParagraphs, justify, hyphenate }));
    }
  }, [documentVersion, fontSize, lineHeight, margin, indentParagraphs, justify, hyphenate]);

  useEffect(() => {
    if (!documentVersion) return;
    let cancelled = false;

    webFont(font).then((face) => {
      if (!cancelled) send('setFont', face);
    }).catch((error) => {
      if (!cancelled) console.warn('Could not load reader font:', error);
    });

    return () => { cancelled = true; };
  }, [documentVersion, font]);

  function send(method: 'setVars' | 'setLayout' | 'setFont', payload: object) {
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.' + method + '(' + JSON.stringify(payload) + '); true;',
    );
  }

  return (
    <TypedWebView
      ref={webRef}
      source={source}
      originWhitelist={['*']}
      javaScriptEnabled
      scrollEnabled={false}
      style={{ backgroundColor: pageThemes[theme].background }}
      onMessage={(event) => {
        let message: ReaderHtmlMessage;
        try {
          message = JSON.parse(event.nativeEvent.data);
        } catch {
          return;
        }
        if (message?.type === 'ready') setDocumentVersion((version) => version + 1);
        onMessage(message);
      }}
    />
  );
}
