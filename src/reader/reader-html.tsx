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
  /** page turn or outward swipe at a chapter edge */
  | { type: 'chapter'; direction: 1 | -1 }
  /** a tapped link; the app resolves internal targets and external URLs */
  | { type: 'link'; href: string };

interface ReaderHtmlProps {
  bodyHtml: string;
  language: string | undefined;
  /** Element id to scroll to in this chapter. */
  anchor?: string;
  /** Bump to jump to `anchor` in the document already loaded. */
  anchorJump?: number;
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

export function ReaderHtml({
  bodyHtml,
  language,
  startAt = 'start',
  anchor,
  anchorJump,
  preferences,
  onMessage,
}: ReaderHtmlProps) {
  const webRef = useRef<WebViewRefShape>(null);
  const [documentVersion, setDocumentVersion] = useState(0);
  const { theme, font, fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate } = preferences;
  const { readingMode, pageDirection, pageTransition } = preferences;
  // The document is built with the CURRENT preferences so its first paint is
  // already correct, then revealed once the font is applied.
  const source = useMemo(
    () => ({
      html: buildReaderDocument(
        bodyHtml,
        readerCss(pageThemes[preferences.theme], preferences),
        { readingMode, pageDirection, pageTransition },
        language,
        preferences.hyphenate,
        startAt,
        anchor,
      ),
    }),
    // Deliberate: preferences are read when a document is built (chapter
    // change); edits reach the loaded document through setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bodyHtml, language, startAt, anchor],
  );

  // Jump inside the loaded chapter (contents entry or same-chapter link).
  useEffect(() => {
    if (!documentVersion || !anchorJump) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.setAnchor(' + JSON.stringify(anchor ?? '') + '); true;',
    );
  }, [documentVersion, anchorJump, anchor]);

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
      send('setLayout', textLayoutVars({ fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate }));
    }
  }, [documentVersion, fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate]);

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
