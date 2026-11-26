import { useEffect, useMemo, useRef, useState } from 'react';
import { TypedWebView, type WebViewRefShape } from '@/components/typed-webview';
import { pageThemes } from '@/theme/colors';
import { webFont } from './fonts';
import { imageTintMatrix } from './image-tint';
import { defaultReaderPreferences, type ReaderPreferences, type ReadingFlow } from './preferences';
import { buildReaderDocument } from './reader-document';
import type { ReadingProgress } from './reading-runtime';
import { pageThemeVars, readerCss, textLayoutVars } from './theme-css';

export type ReaderHtmlMessage =
  | { type: 'ready' }
  | { type: 'toggle' }
  | { type: 'progress'; progress: ReadingProgress }
  /** page turn past a chapter edge, or continuous scroll off the end */
  | { type: 'chapter'; direction: 1 | -1 };

interface ReaderHtmlProps {
  bodyHtml: string;
  language: string | undefined;
  /** Start on the first page, or the last page when arriving backwards. */
  startAt?: 'start' | 'end';
  preferences: ReaderPreferences;
  onMessage(message: ReaderHtmlMessage): void;
}

const INITIAL_FLOW: ReadingFlow = {
  readingMode: defaultReaderPreferences.readingMode,
  pageDirection: defaultReaderPreferences.pageDirection,
  pageTransition: defaultReaderPreferences.pageTransition,
};

export function ReaderHtml({ bodyHtml, language, startAt = 'start', preferences, onMessage }: ReaderHtmlProps) {
  const webRef = useRef<WebViewRefShape>(null);
  const [documentVersion, setDocumentVersion] = useState(0);
  const { theme, font, fontSize, lineHeight, margin, indentParagraphs, justify, hyphenate } = preferences;
  const { readingMode, pageDirection, pageTransition } = preferences;
  const source = useMemo(
    () => ({
      // Hyphenation is baked into bodyHtml and gated by the runtime, so the
      // initial document captures the current toggle once; later changes go
      // through setLayout instead of rebuilding the WebView.
      html: buildReaderDocument(
        bodyHtml,
        readerCss(pageThemes[defaultReaderPreferences.theme], {
          ...defaultReaderPreferences,
          hyphenate: preferences.hyphenate,
        }),
        INITIAL_FLOW,
        language,
        preferences.hyphenate,
        startAt,
      ),
    }),
    // Deliberate: preferences.hyphenate is read once per document build.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bodyHtml, language, startAt],
  );

  useEffect(() => {
    if (documentVersion) send('setFlow', { readingMode, pageDirection, pageTransition });
  }, [documentVersion, readingMode, pageDirection, pageTransition]);

  useEffect(() => {
    if (!documentVersion) return;
    const palette = pageThemes[theme];
    send('setAppearance', {
      vars: pageThemeVars(palette),
      tintMatrix: preferences.tintImages ? imageTintMatrix(palette) : null,
    });
  }, [documentVersion, theme, preferences.tintImages]);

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

  function send(method: 'setFlow' | 'setAppearance' | 'setLayout' | 'setFont', payload: object) {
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
      scrollEnabled={readingMode === 'continuous'}
      bounces={false}
      showsVerticalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      style={{ backgroundColor: pageThemes[theme].background }}
      onMessage={(event) => {
        let message: ReaderHtmlMessage;
        try {
          message = JSON.parse(event.nativeEvent.data);
        } catch {
          return;
        }
        if (!message) return;
        if (message.type === 'ready') setDocumentVersion((version) => version + 1);
        onMessage(message);
      }}
    />
  );
}
