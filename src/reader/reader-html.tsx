import { useEffect, useMemo, useRef, useState } from 'react';
import { TypedWebView, type WebViewRefShape } from '@/components/typed-webview';
import { pageThemes } from '@/theme/colors';
import { webFont } from './fonts';
import { imageTintMatrix } from './image-tint';
import type { ReaderPreferences } from './preferences';
import { buildReaderDocument } from './reader-document';
import type { ReadingProgress } from './reading-runtime';
import { pageThemeVars, readerCss, textLayoutVars } from './theme-css';

export type ReaderHtmlMessage =
  | { type: 'ready' }
  | { type: 'fontReady' }
  | { type: 'tap'; x: number; y: number }
  /** Ephemeral progress display; native paging state is unchanged. */
  | { type: 'pagePreview'; page: number; pages: number }
  /** Absolute page reached by a completed drag; React Native records it. */
  | { type: 'pageSettled'; page: number }
  | { type: 'progress'; progress: ReadingProgress }
  | { type: 'pages'; pages: number; chapters: number[]; offsets: number[]; textPages: boolean[]; chapterFirstPage: number[]; chapterLengths: number[] }
  | { type: 'anchorPage'; page: number }
  | { type: 'offsetScroll'; top: number }
  | { type: 'anchorScroll'; top: number }
  | { type: 'scrollMetrics'; top: number; limit: number; layout?: boolean }
  /** page turn or outward swipe at a chapter edge */
  | { type: 'chapter'; direction: 1 | -1 }
  /** a tapped link and its originating spine chapter */
  | { type: 'link'; href: string; chapter?: number }
  /** the reader selected text (empty text = selection cleared) */
  | { type: 'selection'; text: string; chapter?: number; charStart: number; charEnd: number; rect: { left: number; top: number; width: number; height: number } | null }
  /** debounced report of the current reading position in chapter-local digest coordinates */
  | { type: 'location'; chapter: number; charOffset: number; visibleEnd: number; fraction: number };

let nextDocumentId = 0;

interface ReaderHtmlProps {
  bodyHtml: string;
  /** Identifies the chapter even when two chapters contain identical HTML. */
  documentKey: string | number;
  language: string | undefined;
  /** Page selected by React Native; omitted until the chapter is measured. */
  page?: number;
  /** Image bytes for the visible neighbourhood; applied as they arrive. */
  images?: { path: string; dataUrl: string }[];
  /** Reapply the native page after a layout measurement. */
  pageRevision?: number;
  /** Changes once per user turn; the document animates a page change once. */
  pageAnimKey?: number;
  /** Direction of the latest turn, for directional transitions. */
  turnDirection?: 1 | -1;
  /** Native-owned continuous scroll command. */
  scrollCommand?: { top: number; revision: number };
  /** Re-resolve an entry target after the document reflows. */
  resolveRevision?: number;
  /** Element id to scroll to in this chapter. */
  anchor?: string;
  /** Spine chapter containing `anchor`; IDs are not unique across chapters. */
  anchorChapter?: number;
  /** Bump to jump to `anchor` in the document already loaded. */
  anchorJump?: number;
  /** Digest character offset to jump to once the document is loaded. */
  charOffset?: number;
  /** Spine chapter containing `charOffset`. */
  offsetChapter?: number;
  /** Bump to apply `charOffset` in the document already loaded. */
  offsetJump?: number;
  preferences: ReaderPreferences;
  onMessage(message: ReaderHtmlMessage): void;
}

export function ReaderHtml({
  bodyHtml,
  documentKey,
  language,
  page,
  images,
  pageRevision,
  pageAnimKey = 0,
  turnDirection = 1,
  scrollCommand,
  resolveRevision,
  anchor,
  anchorChapter,
  anchorJump,
  charOffset,
  offsetChapter,
  offsetJump,
  preferences,
  onMessage,
}: ReaderHtmlProps) {
  const webRef = useRef<WebViewRefShape>(null);
  const [readyDocumentId, setReadyDocumentId] = useState<string | null>(null);
  const { theme, font, fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate } = preferences;
  const { readingMode, pageDirection, pageTransition } = preferences;
  // The document is built with the CURRENT preferences so its first paint is
  // already correct, then revealed once the font is applied.
  const document = useMemo(
    () => {
      const id = String(++nextDocumentId);
      return {
        id,
        source: { html: buildReaderDocument(
          bodyHtml,
          readerCss(pageThemes[preferences.theme], preferences),
          { readingMode, pageDirection, pageTransition },
          language,
          preferences.hyphenate,
          id,
        ) },
      };
    },
    // Deliberate: preferences are read when a document is built (chapter
    // change); edits reach the loaded document through setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bodyHtml, documentKey, language, hyphenate],
  );

  const documentReady = readyDocumentId === document.id;

  // Request fresh geometry after each document reports ready.
  useEffect(() => {
    if (!documentReady) return;
    webRef.current?.injectJavaScript('if (window.__reader) window.__reader.measure(); true;');
  }, [documentReady]);

  // Image bytes arrive after the boxes were reserved, so layout never moves.
  useEffect(() => {
    if (!documentReady || !images?.length) return;
    for (let index = 0; index < images.length; index += 4) {
      const chunk = images.slice(index, index + 4);
      webRef.current?.injectJavaScript(
        'if (window.__reader) window.__reader.setImages(' + JSON.stringify(chunk) + '); true;',
      );
    }
  }, [documentReady, images]);

  useEffect(() => {
    if (documentReady) send('setFlow', { readingMode, pageDirection, pageTransition });
  }, [documentReady, readingMode, pageDirection, pageTransition]);

  // React Native chooses the page; the document only renders that page. Keep
  // this after setFlow so returning to paginated mode reapplies the page only
  // after the runtime has switched its layout back to paginated flow.
  useEffect(() => {
    if (!documentReady || page === undefined) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.showPage(' + JSON.stringify(page) + ',' + JSON.stringify(pageAnimKey) + ',' + JSON.stringify(turnDirection) + '); true;',
    );
  }, [documentReady, page, pageRevision, pageAnimKey, turnDirection, readingMode]);

  useEffect(() => {
    if (!documentReady || !scrollCommand) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.showScroll(' + JSON.stringify(scrollCommand.top) + '); true;',
    );
  }, [documentReady, scrollCommand]);

  // Jump inside the loaded chapter (contents entry or same-chapter link).
  useEffect(() => {
    if (!documentReady || !anchor || anchorChapter === undefined) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.resolveAnchor(' + JSON.stringify(anchor ?? '') + ',' + JSON.stringify(anchorChapter) + '); true;',
    );
  }, [documentReady, anchorJump, anchor, anchorChapter, resolveRevision]);

  // Jump to a digest offset (an AI position link).
  useEffect(() => {
    if (!documentReady || !offsetJump || offsetChapter === undefined) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.resolveOffset(' + JSON.stringify(charOffset ?? 0) + ',' + JSON.stringify(offsetChapter) + '); true;',
    );
  }, [documentReady, offsetJump, charOffset, offsetChapter, resolveRevision]);

  useEffect(() => {
    if (!documentReady) return;
    const palette = pageThemes[theme];
    send('setAppearance', {
      vars: pageThemeVars(palette),
      tintMatrix: preferences.tintImages ? imageTintMatrix(palette) : null,
    });
  }, [documentReady, theme, preferences.tintImages]);

  useEffect(() => {
    if (documentReady) {
      send('setLayout', textLayoutVars({ fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate }));
    }
  }, [documentReady, fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate]);

  useEffect(() => {
    if (!documentReady) return;
    let cancelled = false;

    webFont(font).then((face) => {
      if (!cancelled) send('setFont', face);
    }).catch((error) => {
      if (!cancelled) {
        console.warn('Could not load reader font:', error);
        send('setFont', { faces: '', stack: 'serif' });
      }
    });

    return () => { cancelled = true; };
  }, [documentReady, font]);

  function send(method: 'setFlow' | 'setAppearance' | 'setLayout' | 'setFont', payload: object) {
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.' + method + '(' + JSON.stringify(payload) + '); true;',
    );
  }

  return (
    <TypedWebView
      ref={webRef}
      source={document.source}
      originWhitelist={['*']}
      javaScriptEnabled
      scrollEnabled={readingMode === 'continuous'}
      bounces={false}
      showsVerticalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      style={{ backgroundColor: pageThemes[theme].background }}
      onMessage={(event) => {
        let message: ReaderHtmlMessage & { documentId?: string };
        try {
          message = JSON.parse(event.nativeEvent.data);
        } catch {
          return;
        }
        if (!message || message.documentId !== document.id) return;
        if (message.type === 'ready') setReadyDocumentId(document.id);
        onMessage(message);
      }}
    />
  );
}
