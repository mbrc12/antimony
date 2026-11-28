import { useEffect, useRef, useState } from 'react';
import { TypedWebView, type WebViewRefShape } from '@/components/typed-webview';
import { pageThemes } from '@/theme/colors';
import { webFont } from './fonts';
import { prepareDocumentFont } from './font-snapshot';
import { imageTintMatrix } from './image-tint';
import type { ReaderPreferences } from './preferences';
import { buildReaderDocument } from './reader-document';
import type { ReadingProgress } from './reading-runtime';
import { pageThemeVars, readerCss, textLayoutVars } from './theme-css';

export type ReaderHtmlMessage = (
  | { type: 'ready'; documentId: string }
  | { type: 'documentStarting' }
  | { type: 'fontReady' }
  | { type: 'imagesApplied'; batchId: string; paths: string[] }
  | { type: 'imagesFailed'; batchId: string; paths: string[]; error: string }
  | { type: 'tap'; x: number; y: number }
  /** Ephemeral progress display; native paging state is unchanged. */
  | { type: 'pagePreview'; page: number; pages: number }
  /** Absolute page reached by a completed drag; React Native records it. */
  | { type: 'pageSettled'; page: number }
  | { type: 'pageApplied'; page: number; pages: number }
  | { type: 'progress'; progress: ReadingProgress }
  | { type: 'pages'; pages: number; chapters: number[]; offsets: number[]; textPages: boolean[]; chapterFirstPage: number[]; chapterLengths: number[] }
  | { type: 'anchorPage'; page: number }
  | { type: 'scrollApplied'; commandRevision: number }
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
  | { type: 'location'; chapter: number; charOffset: number; visibleEnd: number; fraction: number }
) & { navigationRevision?: number };

let nextDocumentId = 0;

interface ReaderHtmlProps {
  bodyHtml: string;
  /** Identifies the chapter even when two chapters contain identical HTML. */
  documentKey: string | number;
  language: string | undefined;
  /** Page selected by React Native; omitted until the chapter is measured. */
  page?: number;
  /** One bounded image batch; completion is reported as imagesApplied/imagesFailed. */
  imageBatch?: { id: string; entries: { path: string; dataUrl: string }[] };
  /** Reapply the native page after a layout measurement. */
  pageRevision?: number;
  /** Changes once per user turn; the document animates a page change once. */
  pageAnimKey?: number;
  /** Identity of the latest native navigation. */
  navigationRevision: number;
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
  imageBatch,
  pageRevision,
  pageAnimKey = 0,
  navigationRevision,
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
  const [initialFont, setInitialFont] = useState<{ id: string; value: Awaited<ReturnType<typeof webFont>> } | null>(null);
  const [document, setDocument] = useState<{
    id: string; contentKey: string; fontId: string; flow: { readingMode: string; pageDirection: string; pageTransition: string };
    layout: ReturnType<typeof textLayoutVars>; source: { html: string };
  } | null>(null);
  const currentFont = useRef<{ id: string; value: Awaited<ReturnType<typeof webFont>> } | null>(null);
  const flowAppliedTo = useRef<string | null>(null);
  const layoutAppliedTo = useRef<string | null>(null);
  const appliedFont = useRef<string | null>(null);
  const fontDocumentId = useRef<string | null>(null);
  const { theme, font, fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate } = preferences;
  useEffect(() => {
    let active = true;
    const openingFont = font;
    webFont(openingFont).then((value) => {
      if (!active) return;
      currentFont.current = { id: openingFont, value };
      setInitialFont({ id: openingFont, value });
    })
      .catch((error) => {
        console.warn('Could not load reader font:', error);
        if (active) {
          const value = { faces: '', stack: 'serif' };
          currentFont.current = { id: openingFont, value };
          setInitialFont({ id: openingFont, value });
        }
      });
    return () => { active = false; };
    // Freeze the opening font snapshot; later selections use the live setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { readingMode, pageDirection, pageTransition } = preferences;
  const contentKey = JSON.stringify([bodyHtml, documentKey, language, hyphenate]);
  const selectedFont = useRef(font);
  selectedFont.current = font;
  useEffect(() => {
    if (!initialFont || document?.contentKey === contentKey) return;
    let active = true;
    onMessage({ type: 'documentStarting' });
    const loadSelectedFont = currentFont.current?.id === font
      ? Promise.resolve(currentFont.current.value)
      : webFont(font);
    prepareDocumentFont(font, () => loadSelectedFont, (fontSnapshot) => {
      if (!active) return null;
      currentFont.current = fontSnapshot;
      const id = String(++nextDocumentId);
      const flow = { readingMode, pageDirection, pageTransition };
      const layout = textLayoutVars({ fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate });
      return {
        id,
        contentKey,
        fontId: fontSnapshot.id,
        flow,
        layout,
        source: { html: buildReaderDocument(
          bodyHtml,
          readerCss(pageThemes[preferences.theme], preferences),
          flow,
          language,
          hyphenate,
          id,
          fontSnapshot.value,
        ) },
      };
    }).then((nextDocument) => {
      if (active && nextDocument) setDocument(nextDocument);
    }).catch((error) => {
      if (!active) return;
      console.warn('Could not load reader font:', error);
      const fallback = { id: font, value: { faces: '', stack: 'serif' } };
      currentFont.current = fallback;
      const id = String(++nextDocumentId);
      const flow = { readingMode, pageDirection, pageTransition };
      setDocument({
        id, contentKey, fontId: font, flow,
        layout: textLayoutVars({ fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate }),
        source: { html: buildReaderDocument(bodyHtml, readerCss(pageThemes[preferences.theme], preferences), flow, language, hyphenate, id, fallback.value) },
      });
    });
    return () => { active = false; };
    // Font changes alone update the current WebView; if a replacement is in
    // flight, this effect restarts it with the newly selected font.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey, font, initialFont?.id, document?.contentKey]);

  const documentReady = Boolean(document && readyDocumentId === document.id && initialFont !== null);

  // A WebView-side acknowledgment is posted only after setImages returns.
  useEffect(() => {
    if (!documentReady || !document || !imageBatch?.entries.length) return;
    const { id, entries } = imageBatch;
    const paths = entries.map(({ path }) => path);
    const payload = JSON.stringify(entries);
    const batchId = JSON.stringify(id);
    const documentId = JSON.stringify(document.id);
    webRef.current?.injectJavaScript(`
      (function() {
        var entries = ${payload};
        var paths = ${JSON.stringify(paths)};
        try {
          if (!window.__reader || typeof window.__reader.setImages !== 'function') throw new Error('Reader image API is unavailable');
          window.__reader.setImages(entries);
          var applied = entries.every(function(entry) {
            var matches = Array.from(document.querySelectorAll('img[data-src]')).filter(function(image) {
              return image.getAttribute('data-src') === entry.path;
            });
            return matches.length > 0 && matches.every(function(image) { return image.getAttribute('src') === entry.dataUrl; });
          });
          if (!applied) throw new Error('One or more image paths were not applied to the document');
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'imagesApplied', batchId: ${batchId}, paths: paths, documentId: ${documentId} }));
        } catch (error) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'imagesFailed', batchId: ${batchId}, paths: paths, error: String(error), documentId: ${documentId} }));
        }
      })(); true;
    `);
  }, [documentReady, imageBatch]);

  useEffect(() => {
    if (!documentReady || !document) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.start(' + JSON.stringify(navigationRevision) + '); true;',
    );
  }, [documentReady, document?.id]);

  useEffect(() => {
    if (!documentReady || !document) return;
    if (flowAppliedTo.current !== document.id) {
      flowAppliedTo.current = document.id;
      if (JSON.stringify(document.flow) === JSON.stringify({ readingMode, pageDirection, pageTransition })) return;
    }
    const flow = { readingMode, pageDirection, pageTransition };
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.setFlow(' + JSON.stringify(flow) + ',' + JSON.stringify(navigationRevision) + '); true;',
    );
    // Navigation alone must not restart the flow or interrupt a gesture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentReady, readingMode, pageDirection, pageTransition]);

  useEffect(() => {
    if (!documentReady) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.syncNavigation(' + JSON.stringify(navigationRevision) + '); true;',
    );
  }, [documentReady, navigationRevision]);

  // React Native chooses the page; the document only renders that page. Keep
  // this after setFlow so returning to paginated mode reapplies the page only
  // after the runtime has switched its layout back to paginated flow.
  useEffect(() => {
    if (!documentReady || page === undefined) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.showPage(' + JSON.stringify(page) + ',' + JSON.stringify(pageAnimKey) + ',' + JSON.stringify(turnDirection) + ',' + JSON.stringify(navigationRevision) + '); true;',
    );
  }, [documentReady, page, pageRevision, pageAnimKey, turnDirection, readingMode, navigationRevision]);

  useEffect(() => {
    if (!documentReady || !scrollCommand) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.showScroll(' + JSON.stringify(scrollCommand.top) + ',' + JSON.stringify(navigationRevision) + ',' + JSON.stringify(scrollCommand.revision) + '); true;',
    );
  }, [documentReady, scrollCommand, navigationRevision]);

  // Jump inside the loaded chapter (contents entry or same-chapter link).
  useEffect(() => {
    if (!documentReady || !anchor || anchorChapter === undefined) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.resolveAnchor(' + JSON.stringify(anchor ?? '') + ',' + JSON.stringify(anchorChapter) + ',' + JSON.stringify(navigationRevision) + '); true;',
    );
  }, [documentReady, anchorJump, anchor, anchorChapter, resolveRevision, navigationRevision]);

  // Jump to a digest offset (an AI position link).
  useEffect(() => {
    if (!documentReady || readingMode !== 'continuous' || !offsetJump || offsetChapter === undefined) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.resolveOffset(' + JSON.stringify(charOffset ?? 0) + ',' + JSON.stringify(offsetChapter) + ',' + JSON.stringify(navigationRevision) + '); true;',
    );
  }, [documentReady, readingMode, offsetJump, charOffset, offsetChapter, resolveRevision, navigationRevision]);

  useEffect(() => {
    if (!documentReady) return;
    const palette = pageThemes[theme];
    send('setAppearance', {
      vars: pageThemeVars(palette),
      tintMatrix: preferences.tintImages ? imageTintMatrix(palette) : null,
    });
  }, [documentReady, theme, preferences.tintImages]);

  useEffect(() => {
    if (!documentReady || !document) return;
    if (layoutAppliedTo.current !== document.id) {
      layoutAppliedTo.current = document.id;
      const current = textLayoutVars({ fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate });
      if (JSON.stringify(document.layout) === JSON.stringify(current)) return;
      send('setLayout', current);
      return;
    }
    send('setLayout', textLayoutVars({ fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate }));
  }, [documentReady, document?.id, fontSize, lineHeight, margin, pageVerticalMargin, indentParagraphs, justify, hyphenate]);

  useEffect(() => {
    if (!documentReady || !document || !initialFont) return;
    if (fontDocumentId.current !== document.id) {
      fontDocumentId.current = document.id;
      appliedFont.current = document.fontId ?? initialFont.id;
    }
    if (appliedFont.current === font) return;
    let active = true;
    webFont(font).then((face) => {
      if (!active) return;
      currentFont.current = { id: font, value: face };
      send('setFont', face);
      appliedFont.current = font;
    }).catch((error) => {
      if (!active) return;
      console.warn('Could not load reader font:', error);
      const fallback = { faces: '', stack: 'serif' };
      currentFont.current = { id: font, value: fallback };
      send('setFont', fallback);
      appliedFont.current = font;
    });
    return () => { active = false; };
  }, [documentReady, document?.id, font, initialFont]);

  function send(method: 'setAppearance' | 'setLayout' | 'setFont', payload: object) {
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.' + method + '(' + JSON.stringify(payload) + '); true;',
    );
  }

  return (
    <TypedWebView
      ref={webRef}
      source={document?.source ?? { html: '<!doctype html><html></html>' }}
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
        if (!message || !document || message.documentId !== document.id) return;
        if (message.type === 'ready') {
          setReadyDocumentId(document.id);
          onMessage({ type: 'ready', documentId: document.id });
          return;
        }
        onMessage(message);
      }}
    />
  );
}
