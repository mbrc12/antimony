import { useEffect, useRef, useState } from 'react';
import { TypedWebView, type WebViewRefShape } from '@/components/typed-webview';
import { pageThemes } from '@/theme/colors';
import { webFont } from './fonts';
import { prepareDocumentFont } from './font-snapshot';
import { imageTintMatrix } from './image-tint';
import type { ReaderPreferences } from './preferences';
import { buildReaderDocument } from './reader-document';
import type { ReaderMessage } from './web-runtime/runtime';
import type { Identity, TransactionState } from './transaction';
import type { Destination } from '@/store/reader-store';
import { pageThemeVars, readerCss, textLayoutVars } from './theme-css';

export type ReaderHtmlMessage =
  | { type: 'documentStarting' }
  | { type: 'documentFailed'; documentId: string }
  | { type: 'imagesApplied'; documentId: string; batchId: string; paths: string[] }
  | { type: 'imagesFailed'; documentId: string; batchId: string; paths: string[]; error: string }
  | (ReaderMessage & { documentId: string; navigationRevision: number; layoutRevision: number });

let nextDocumentId = 0;

interface ReaderHtmlProps {
  bodyHtml: string;
  /** Identifies the book document even when its HTML matches another document. */
  documentKey: string | number;
  language: string | undefined;
  imageBatch?: { id: string; entries: { path: string; dataUrl: string }[] };
  unavailablePaths?: string[];
  transaction: TransactionState;
  destination: Destination | null;
  turnKey: number;
  turnDirection: 1 | -1;
  preferences: ReaderPreferences;
  appliedReadingMode: ReaderPreferences['readingMode'];
  appliedHyphenate: boolean;
  observationRequestId: number | null;
  finishMotionRequestId?: number | null;
  windowChapter: number;
  onMessage(message: ReaderHtmlMessage): void;
}

export function ReaderHtml({
  bodyHtml,
  documentKey,
  language,
  imageBatch,
  unavailablePaths = [],
  transaction,
  destination,
  turnKey,
  turnDirection,
  preferences,
  appliedReadingMode,
  appliedHyphenate,
  observationRequestId,
  finishMotionRequestId,
  windowChapter,
  onMessage,
}: ReaderHtmlProps) {
  const webRef = useRef<WebViewRefShape>(null);
  const [readyDocumentId, setReadyDocumentId] = useState<string | null>(null);
  const [initialFont, setInitialFont] = useState<{
    id: string;
    value: Awaited<ReturnType<typeof webFont>>;
  } | null>(null);
  const [document, setDocument] = useState<{
    id: string;
    contentKey: string;
    fontId: string;
    flow: { readingMode: string; pageDirection: string; pageTransition: string };
    layout: ReturnType<typeof textLayoutVars>;
    source: { html: string };
  } | null>(null);
  const currentFont = useRef<{ id: string; value: Awaited<ReturnType<typeof webFont>> } | null>(null);

  const {
    theme,
    font,
    fontSize,
    lineHeight,
    margin,
    pageVerticalMargin,
    indentParagraphs,
    justify,
    hyphenate,
  } = preferences;
  useEffect(() => {
    let active = true;
    const openingFont = font;
    webFont(openingFont)
      .then((value) => {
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
    return () => {
      active = false;
    };
    // Freeze the opening font snapshot; later selections use the live setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { readingMode, pageDirection, pageTransition } = preferences;
  // Hyphenation strips baked characters and therefore replaces the document,
  // but only after the old document has supplied its exact midpoint.
  const contentKey = JSON.stringify([bodyHtml, documentKey, language, appliedHyphenate]);
  useEffect(() => {
    if (!initialFont || document?.contentKey === contentKey) return;
    let active = true;
    onMessage({ type: 'documentStarting' });
    const loadSelectedFont =
      currentFont.current?.id === font ? Promise.resolve(currentFont.current.value) : webFont(font);
    prepareDocumentFont(
      font,
      () => loadSelectedFont,
      (fontSnapshot) => {
        if (!active) return null;
        currentFont.current = fontSnapshot;
        const id = String(++nextDocumentId);
        const flow = { readingMode, pageDirection, pageTransition };
        const layout = textLayoutVars({
          fontSize,
          lineHeight,
          margin,
          pageVerticalMargin,
          indentParagraphs,
          justify,
          hyphenate,
        });
        return {
          id,
          contentKey,
          fontId: fontSnapshot.id,
          flow,
          layout,
          source: {
            html: buildReaderDocument(
              bodyHtml,
              readerCss(pageThemes[preferences.theme], preferences),
              flow,
              language,
              hyphenate,
              id,
              fontSnapshot.value,
            ),
          },
        };
      },
    )
      .then((nextDocument) => {
        if (active && nextDocument) setDocument(nextDocument);
      })
      .catch((error) => {
        if (!active) return;
        console.warn('Could not load reader font:', error);
        const fallback = { id: font, value: { faces: '', stack: 'serif' } };
        currentFont.current = fallback;
        const id = String(++nextDocumentId);
        const flow = { readingMode, pageDirection, pageTransition };
        setDocument({
          id,
          contentKey,
          fontId: font,
          flow,
          layout: textLayoutVars({
            fontSize,
            lineHeight,
            margin,
            pageVerticalMargin,
            indentParagraphs,
            justify,
            hyphenate,
          }),
          source: {
            html: buildReaderDocument(
              bodyHtml,
              readerCss(pageThemes[preferences.theme], preferences),
              flow,
              language,
              hyphenate,
              id,
              fallback.value,
            ),
          },
        });
      });
    return () => {
      active = false;
    };
    // Font changes alone update the current WebView; if a replacement is in
    // flight, this effect restarts it with the newly selected font.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey, font, initialFont?.id, document?.contentKey]);

  const documentReady = Boolean(
    document && document.contentKey === contentKey && readyDocumentId === document.id && initialFont !== null,
  );

  // Forward unavailable paths after each document becomes ready. Keeping the
  // paths in React state avoids losing them while font/document setup is async.
  useEffect(() => {
    if (!documentReady || !document || !unavailablePaths.length) return;
    webRef.current?.injectJavaScript(`
      if (window.__reader && typeof window.__reader.markImagesUnavailable === 'function') {
        window.__reader.markImagesUnavailable(${JSON.stringify(unavailablePaths)});
      }
      true;
    `);
  }, [documentReady, document?.id, unavailablePaths]);

  // Give the batch a chance to decode, without blocking the queue on an image.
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
          var timer;
          var deadline = new Promise(function(resolve) { timer = setTimeout(resolve, 750); });
          Promise.race([window.__reader.setImages(entries), deadline]).then(function() {
            clearTimeout(timer);
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'imagesApplied', batchId: ${batchId}, paths: paths, documentId: ${documentId} }));
          }, function(error) {
            clearTimeout(timer);
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'imagesFailed', batchId: ${batchId}, paths: paths, error: String(error), documentId: ${documentId} }));
          });
        } catch (error) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'imagesFailed', batchId: ${batchId}, paths: paths, error: String(error), documentId: ${documentId} }));
        }
      })(); true;
    `);
  }, [documentReady, imageBatch]);

  useEffect(() => {
    if (!documentReady) return;
    const palette = pageThemes[theme];
    send('setAppearance', {
      vars: pageThemeVars(palette),
      tintMatrix: preferences.tintImages ? imageTintMatrix(palette) : null,
    });
  }, [documentReady, theme, preferences.tintImages]);

  // Transaction phase is the only source of browser commands. Capture always
  // precedes loading/applying a new font or changing flow/layout variables.
  useEffect(() => {
    if (!documentReady || finishMotionRequestId == null) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader && typeof window.__reader.finishMotion === \'function\') window.__reader.finishMotion({requestId:' +
        JSON.stringify(finishMotionRequestId) +
        '}); true;',
    );
  }, [documentReady, document?.id, finishMotionRequestId]);

  useEffect(() => {
    if (!documentReady || observationRequestId === null) return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.requestObservation({requestId:' +
        JSON.stringify(observationRequestId) +
        '}); true;',
    );
  }, [documentReady, document?.id, observationRequestId]);

  const identity: Identity = {
    documentId: transaction.documentId,
    layoutId: transaction.layoutId,
    navigationId: transaction.navigationId,
  };
  const identityKey = JSON.stringify(identity);
  useEffect(() => {
    if (
      !documentReady ||
      !document ||
      transaction.documentId !== document.id ||
      transaction.phase !== 'capturing'
    )
      return;
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.capturePosition(' +
        JSON.stringify({
          layoutRevision: transaction.captureLayoutId,
          navigationRevision: transaction.navigationId,
        }) +
        '); true;',
    );
  }, [documentReady, document?.id, identityKey, transaction.phase]);

  useEffect(() => {
    if (
      !documentReady ||
      !document ||
      transaction.documentId !== document.id ||
      transaction.phase !== 'measuring'
    )
      return;
    let active = true;
    const load =
      currentFont.current?.id === font ? Promise.resolve(currentFont.current.value) : webFont(font);
    void load
      .catch((error: unknown) => {
        console.warn('Could not load reader font:', error);
        return { faces: '', stack: 'serif' };
      })
      .then((face) => {
        if (!active) return;
        currentFont.current = { id: font, value: face };
        const command = {
          layoutRevision: transaction.layoutId,
          navigationRevision: transaction.navigationId,
          windowChapter: transaction.target.kind === 'location'
            ? transaction.target.location.chapterIndex
            : transaction.target.kind === 'page'
              ? windowChapter
              : transaction.target.chapterIndex,
          flow: { readingMode, pageDirection, pageTransition },
          vars: textLayoutVars({
            fontSize,
            lineHeight,
            margin,
            pageVerticalMargin,
            indentParagraphs,
            justify,
            hyphenate,
          }),
          font: face,
        };
        webRef.current?.injectJavaScript(
          'if (window.__reader) window.__reader.prepareLayout(' + JSON.stringify(command) + '); true;',
        );
      });
    return () => {
      active = false;
    };
  }, [
    documentReady,
    document?.id,
    identityKey,
    transaction.phase,
    windowChapter,
    font,
    fontSize,
    lineHeight,
    margin,
    pageVerticalMargin,
    indentParagraphs,
    justify,
    hyphenate,
    readingMode,
    pageDirection,
    pageTransition,
  ]);

  useEffect(() => {
    if (
      !documentReady ||
      !document ||
      transaction.documentId !== document.id ||
      transaction.phase !== 'applying' ||
      !destination
    )
      return;
    const nav = transaction.navigationId;
    const call =
      destination.kind === 'page'
        ? 'showPage(' +
          JSON.stringify(destination.page) +
          ',' +
          turnKey +
          ',' +
          turnDirection +
          ',' +
          nav +
          ')'
        : destination.kind === 'scroll'
          ? 'showScroll(' +
            destination.top +
            ',' +
            nav +
            ',' +
            nav +
            ',' +
            JSON.stringify(destination.alignment) +
            ')'
          : destination.kind === 'offset'
            ? 'resolveOffset(' +
              destination.offset +
              ',' +
              destination.chapterIndex +
              ',' +
              nav +
              ',' +
              JSON.stringify(destination.alignment) +
              ')'
            : 'resolveImage(' + JSON.stringify(destination.location) + ',' + nav + ')';
    webRef.current?.injectJavaScript('if (window.__reader) window.__reader.' + call + '; true;');
  }, [documentReady, document?.id, identityKey, transaction.phase]);

  function send(method: 'setAppearance', payload: object) {
    webRef.current?.injectJavaScript(
      'if (window.__reader) window.__reader.' + method + '(' + JSON.stringify(payload) + '); true;',
    );
  }

  const recoverDocument = (): void => {
    if (!document) return;
    setReadyDocumentId(null);
    onMessage({ type: 'documentFailed', documentId: document.id });
    setDocument(null);
  };

  return (
    <TypedWebView
      key={document?.id ?? 'loading'}
      ref={webRef}
      onContentProcessDidTerminate={recoverDocument}
      onRenderProcessGone={recoverDocument}
      source={document?.source ?? { html: '<!doctype html><html></html>' }}
      originWhitelist={['*']}
      javaScriptEnabled
      scrollEnabled={appliedReadingMode === 'continuous'}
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
          onMessage(message);
          return;
        }
        if (message.type === 'offsetScroll' || message.type === 'imageScroll') {
          if (
            transaction.phase !== 'applying' ||
            message.navigationRevision !== transaction.navigationId ||
            message.layoutRevision !== transaction.layoutId
          )
            return;
          webRef.current?.injectJavaScript(
            'if (window.__reader) window.__reader.showScroll(' +
              message.top +
              ',' +
              transaction.navigationId +
              ',' +
              transaction.navigationId +
              '); true;',
          );
          return;
        }
        onMessage(message);
      }}
    />
  );
}
