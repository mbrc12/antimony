/**
 * ══════════════════════════════════════════════════════════════════════════
 * READER SCREEN — the design surface. (Route: "/" — the launch screen.)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Layout: the reader fills the screen below the top safe area. Floating
 * controls sit at the top and bottom. Center tap fades them without changing
 * the reading viewport.
 *
 * Section map:
 *   Reader()         — book loading (sample book for now)
 *   ReaderScreen()   — state + wiring
 *   ReaderToolbar()  — floating controls and progress
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, View, useWindowDimensions, Linking, Pressable, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, List, Settings2, Sparkles } from 'lucide-react-native';
import { IconButton } from '@/components/ui/icon-button';
import { errorDetail, useErrorDialog } from '@/components/error-dialog';
import { BookCover } from '@/components/book-cover';
import { ReaderContentsSheet } from '@/components/reader-contents-sheet';
import { ReaderSettingsSheet } from '@/components/reader-settings-sheet';
import { useSampleBook } from '@/reader/use-sample-book';
import { loadReadingPosition, saveReadingPosition } from '@/library';
import { calculateBookProgress, normalizeReadingPosition, type ReadingPosition } from '@/library/reading-progress';
import { aiBookId, setActivePageTheme, setAiBook, setPendingContext, setReadingProgressMark, takePendingJump } from '@/ai/session';
import { chapterNavigationTarget, contentsEntries, spineChapters, type ContentsEntry } from '@/reader/chapters';
import { bodyMatterIndex, type ReadEntry } from '@/reader/content';
import type { WholeBook } from '@/reader/book-html';
import { chapterImageBatch, imageWindow, type ImageBatchEntry } from '@/reader/image-batch';
import { pageTarget } from '@/reader/page-map';
import { resolvePath } from '@/epub/parse';
import { ReaderHtml, type ReaderHtmlMessage } from '@/reader/reader-html';
import { defaultReaderPreferences } from '@/reader/preferences';
import type { ReadingProgress } from '@/reader/reading-runtime';
import type { BookMeta } from '@/epub/types';
import { pageThemes, type PageTheme } from '@/theme/colors';
import { useAppSettings } from '@/store/settings-store';
import { useReader } from '@/store/reader-store';
import config from '@/theme/config.json';

/** Chrome fade duration (ms) — placeholder, tune freely. */
const CHROME_FADE_MS = 180;
/** A swipe ends with a click; ignore clicks this soon after it. */
const TAP_AFTER_SWIPE_MS = 400;
const controls = config.readerControls;

/** Fade the floating controls without blocking touches between them. */
function FadeContents({
  visible,
  children,
  style,
}: {
  visible: boolean;
  children: React.ReactNode;
  style?: React.ComponentProps<typeof Animated.View>['style'];
}) {
  const animated = useAnimatedStyle(() => ({
    opacity: withTiming(visible ? 1 : 0, { duration: CHROME_FADE_MS }),
  }));
  return (
    <Animated.View style={[style, animated]} pointerEvents={visible ? 'box-none' : 'none'}>
      {children}
    </Animated.View>
  );
}

export default function Reader() {
  const showError = useErrorDialog();
  const { uri, id } = useLocalSearchParams<{ uri?: string; id?: string }>();
  const { phase } = useSampleBook(uri);
  const [saved, setSaved] = useState<ReadingPosition | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    if (!id) { setSaved(null); return; }
    loadReadingPosition(id).then((position) => { if (active) setSaved(position); })
      .catch((error: unknown) => {
        if (active) {
          setSaved(null);
          showError({ title: 'Could not restore reading position', message: `The book will open at the beginning.\n\n${errorDetail(error)}` });
        }
      });
    return () => { active = false; };
  }, [id, showError]);
  useEffect(() => {
    if (phase.status === 'error') {
      showError({ title: 'Could not open the book', message: `The EPUB could not be loaded.\n\n${phase.message}`, onDismiss: () => router.navigate('/') });
    }
  }, [phase, showError]);
  const pageTheme = pageThemes[defaultReaderPreferences.theme];

  return (
    <View className="flex-1" style={{ backgroundColor: pageTheme.background }}>
      {/* The reader owns every horizontal touch (page turns). The native
          swipe-to-pop gesture must not steal them. */}
      <Stack.Screen options={{ gestureEnabled: false }} />
      {phase.status === 'loading' && (
        <LoadingScreen progress={phase.progress} cover={phase.cover} pageTheme={pageTheme} />
      )}
      {phase.status === 'ready' && saved !== undefined && (
        <ReaderScreen
          bookId={id}
          savedPosition={saved}
          meta={phase.meta}
          files={phase.files}
          book={phase.book}
          readImage={phase.readImage}
          cover={phase.cover}
        />
      )}
    </View>
  );
}

// ─────────────────────────────────────────────── loading screen ← design here

function LoadingScreen({
  progress,
  cover,
  pageTheme,
}: {
  progress: number;
  cover: Parameters<typeof BookCover>[0]['cover'];
  pageTheme: PageTheme;
}) {
  const { width } = useWindowDimensions();
  const coverWidth = Math.round(width * (parseFloat(controls.loadingCoverWidth) / 100));
  const barWidth = Math.round(width * (parseFloat(controls.loadingBarWidth) / 100));
  const percent = Math.max(0, Math.min(1, progress));
  const barFillStyle = useAnimatedStyle(() => ({
    width: withTiming(barWidth * percent, { duration: 180 }),
  }), [barWidth, percent]);

  return (
    <View style={styles.loading}>
      <BookCover
        cover={cover}
        width={coverWidth}
        height={Math.round(coverWidth * controls.loadingCoverAspect)}
        placeholderColor={pageTheme.switchOff}
        radius={controls.coverRadius}
      />
      <View
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 100, now: Math.round(percent * 100) }}
        style={[styles.barTrack, { width: barWidth, backgroundColor: pageTheme.toolbarFill }]}
      >
        <Animated.View style={[styles.barFill, { backgroundColor: pageTheme.ink }, barFillStyle]} />
      </View>
    </View>
  );
}

// ─────────────────────────────────────────────── state + wiring

function ReaderScreen({
  bookId,
  savedPosition,
  meta,
  files,
  book,
  readImage,
  cover: _cover,
}: {
  bookId?: string;
  savedPosition: ReadingPosition | null;
  meta: BookMeta;
  files: Record<string, Uint8Array>;
  /** the whole book as one document */
  book: WholeBook;
  readImage: ReadEntry;
  cover: Parameters<typeof BookCover>[0]['cover'];
}) {
  // ── reader state lives in the store (React Native owns navigation) ──
  const { disableAi } = useAppSettings();
  const showError = useErrorDialog();
  const saveErrorShown = useRef(false);
  const paging = useReader((state) => state.paging);
  const sessionChapter = useReader((state) => state.chapterIndex);
  const pageMap = useReader((state) => state.pageMap);
  const preferences = useReader((state) => state.preferences);
  const [continuousChapterIndex, setContinuousChapterIndex] = useState<number | null>(null);
  // Paginated mode follows the selected page. In continuous mode the runtime
  // reports the section under the viewport, independent of the page cursor.
  const chapterIndex = preferences.readingMode === 'continuous'
    ? continuousChapterIndex ?? sessionChapter
    : pageMap.pages > 0 ? pageTarget(pageMap, paging.page).chapter : sessionChapter;
  const pageRevision = useReader((state) => state.pageRevision);
  const turnKey = useReader((state) => state.turnKey);
  const turnDirection = useReader((state) => state.turnDirection);
  const fontReady = useReader((state) => state.fontReady);
  const scrollCommand = useReader((state) => state.scrollCommand);
  const resolveRevision = useReader((state) => state.resolveRevision);
  const anchor = useReader((state) => state.anchor);
  const anchorChapter = useReader((state) => state.anchorChapter);
  const anchorJump = useReader((state) => state.anchorJump);
  const offsetJump = useReader((state) => state.offsetJump);
  const chromeVisible = useReader((state) => state.chromeVisible);
  const progress = useReader((state) => state.progress);
  const aiSelection = useReader((state) => state.aiSelection);
  const gotoOffset = useReader((state) => state.gotoOffset);
  const goToPage = useReader((state) => state.goToPage);
  const pageOfChapter = useReader((state) => state.pageOfChapter);
  const gotoAnchor = useReader((state) => state.gotoAnchor);
  const pagingAction = useReader((state) => state.pagingAction);
  const turnPageInStore = useReader((state) => state.turnPage);
  const layout = useReader((state) => state.layout);
  const documentStarted = useReader((state) => state.documentStarted);
  const fontReadyNow = useReader((state) => state.fontReadyNow);
  const setPreferences = useReader((state) => state.setPreferences);
  const setScrollCommand = useReader((state) => state.setScrollCommand);
  const requestResolve = useReader((state) => state.requestResolve);
  const setChromeVisible = useReader((state) => state.setChromeVisible);
  const setProgress = useReader((state) => state.setProgress);
  const setAiSelection = useReader((state) => state.setAiSelection);
  const clearTargets = useReader((state) => state.clearTargets);
  const begin = useReader((state) => state.begin);
  const locationRef = useRef({
    chapterIndex: savedPosition?.chapterIndex ?? sessionChapter,
    charOffset: savedPosition?.charOffset ?? 0,
    fraction: 0,
  });
  const selectionChapterRef = useRef<number | null>(null);
  const webViewFrame = useRef({ x: 0, y: 0 });
  const scrollMetrics = useRef({ top: 0, limit: 0 });
  const swipeStartEdges = useRef({ atTop: false, atEnd: false });
  const lastSwipeAt = useRef(0);
  // The chapter whose first page has already been shown, so only later turns fade.
  const chapterSettled = useRef(-1);
  const settingsRef = useRef<ComponentRef<typeof ReaderSettingsSheet>>(null);
  const contentsRef = useRef<ComponentRef<typeof ReaderContentsSheet>>(null);
  const pageTheme = pageThemes[preferences.theme];
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();

  // Start the session from the saved position, once per opened book.
  const sessionStarted = useRef(false);
  useEffect(() => {
    if (sessionStarted.current) return;
    sessionStarted.current = true;
    const resume = savedPosition ?? null;
    begin({
      chapterIndex: resume?.chapterIndex ?? bodyMatterIndex(meta),
      preferences: defaultReaderPreferences,
      saved: resume,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The AI page is a separate route; it reads the loaded book from here.
  useEffect(() => {
    setAiBook({ meta, files, readImage });
  }, [meta, files, readImage]);

  // The AI route matches the book's current page theme and font.
  useEffect(() => {
    setActivePageTheme(preferences.theme, preferences.font);
  }, [preferences.theme, preferences.font]);

  // A position link tapped in the AI chat jumps back into the book.
  useFocusEffect(
    useCallback(() => {
      const target = takePendingJump();
      if (target) gotoOffset(target.chapterIndex, target.charOffset);
    }, [gotoOffset]),
  );

  const chapters = useMemo(() => spineChapters(meta, files), [meta, files]);
  const contents = useMemo(() => contentsEntries(meta, chapters), [meta, chapters]);
  const chapterPosition = chapters.findIndex((chapter) => chapter.index === chapterIndex);

  const documentHtml = useMemo(() => book.body, [book]);

  // Artwork for the neighbourhood of the visible page, loaded after layout so
  // the reader never waits for images and memory stays bounded.
  const [images, setImages] = useState<ImageBatchEntry[]>([]);
  const loadedImageChapters = useRef<Set<number>>(new Set());
  const pendingImageChapter = paging.entryTarget === 'anchor'
    ? anchorChapter
    : paging.entryTarget === 'offset' ? offsetJump?.chapterIndex : undefined;
  const imageChapter = preferences.readingMode === 'continuous'
    ? pendingImageChapter ?? chapterIndex
    : chapterIndex;
  useEffect(() => {
    // Continuous mode follows the runtime-reported chapter, or the active
    // target while a chapter-scoped anchor/offset jump is being resolved.
    const window = imageWindow(imageChapter, 1);
    const missing = window.filter((chapter) => !loadedImageChapters.current.has(chapter));
    if (missing.length === 0) return;
    const timer = setTimeout(() => {
      const batch = chapterImageBatch({
        meta, imageChapters: book.imageChapters, readImage, chapters: missing,
      });
      for (const chapter of missing) loadedImageChapters.current.add(chapter);
      if (batch.length) setImages((previous) => [...previous.slice(-24), ...batch]);
    }, 120);
    return () => clearTimeout(timer);
  }, [book.imageChapters, imageChapter, meta, preferences.readingMode, readImage]);

  /** Navigate to a chapter or its exact TOC fragment in the whole-book strip. */
  const navigateToAnchor = (fragment: string, targetChapterIndex: number): void => {
    gotoAnchor(
      fragment,
      targetChapterIndex !== locationRef.current.chapterIndex,
      targetChapterIndex,
    );
  };

  const navigateToChapter = (targetChapterIndex: number, fragment?: string): void => {
    const target = chapterNavigationTarget(
      targetChapterIndex,
      fragment,
      preferences.readingMode,
      pageOfChapter(targetChapterIndex),
    );
    if (target.type === 'anchor') {
      // Resolve by both fragment and spine chapter; EPUBs can repeat IDs.
      navigateToAnchor(target.fragment, target.chapterIndex);
    } else if (target.type === 'offset') {
      // Continuous mode must scroll the strip; changing only the page number
      // leaves the WebView at its previous chapter.
      gotoOffset(target.chapterIndex, 0);
    } else {
      goToPage(target.page);
    }
  };

  const openChapter = (entry: ContentsEntry): void => {
    contentsRef.current?.dismiss();
    navigateToChapter(entry.index, entry.fragment);
  };

  /**
   * Links inside the book. External URLs leave the app; internal targets are
   * resolved against the current chapter, then routed or scrolled to.
   */
  const followLink = (href: string, sourceChapter?: number): void => {
    if (/^(https?:|mailto:|tel:)/i.test(href)) {
      Linking.openURL(href).catch((error: unknown) => {
        showError({ title: 'Could not open the link', message: `Try again or open the link in another app.\n\n${errorDetail(error)}` });
      });
      return;
    }
    const hash = href.indexOf('#');
    const pathPart = hash === -1 ? href : href.slice(0, hash);
    const fragment = hash === -1 ? '' : decodeURIComponent(href.slice(hash + 1));
    const originatingChapterIndex = sourceChapter ?? (preferences.readingMode === 'continuous'
      ? locationRef.current.chapterIndex
      : chapterIndex);
    if (!pathPart && fragment) {
      navigateToAnchor(fragment, originatingChapterIndex);
      return;
    }
    const current = meta.spine[originatingChapterIndex];
    const base = current && current.path.includes('/')
      ? current.path.slice(0, current.path.lastIndexOf('/'))
      : '';
    const targetPath = pathPart ? resolvePath(base, pathPart) : current?.path;
    const chapter = chapters.find((candidate) => candidate.path === targetPath);
    if (!chapter) return;
    navigateToChapter(chapter.index, fragment || undefined);
  };

  const onMessage = (message: ReaderHtmlMessage): void => {
    if (message.type === 'ready') {
      documentStarted();
      return;
    }
    if (message.type === 'fontReady') {
      fontReadyNow();
      if (preferences.readingMode === 'continuous' && paging.entryTarget === 'start') {
        // Resolve chapter zero-offset through the bridge. This is important
        // when the requested chapter starts with images and has no text node.
        gotoOffset(useReader.getState().chapterIndex, 0);
      } else if (preferences.readingMode === 'continuous'
        && paging.entryTarget !== 'offset' && paging.entryTarget !== 'anchor') {
        setScrollCommand(paging.entryTarget === 'end'
          ? scrollMetrics.current.limit
          : scrollMetrics.current.top);
      }
      return;
    }
    if (message.type === 'pages') {
      layout(message);
      return;
    }
    if (message.type === 'location') {
      chapterSettled.current = message.chapter;
      if (preferences.readingMode === 'continuous') setContinuousChapterIndex(message.chapter);
    }
    if (message.type === 'anchorPage') {
      if (paging.entryTarget === 'anchor') pagingAction({ type: 'resolvedPage', page: message.page });
      return;
    }
    if (message.type === 'progress') setProgress(message.progress);
    if (message.type === 'pagePreview') {
      // Preview the visible/target page without changing native-owned paging.
      setProgress({ mode: 'paginated', page: message.page, pages: message.pages });
      return;
    }
    if (message.type === 'scrollMetrics') {
      scrollMetrics.current = { top: message.top, limit: message.limit };
      if (paging.entryTarget === 'end' && Math.abs(message.limit - message.top) > 1) {
        setScrollCommand(message.limit);
      }
      if (message.layout && (paging.entryTarget === 'offset' || paging.entryTarget === 'anchor')) {
        pagingAction({ type: 'reflow' });
        requestResolve();
      }
    }
    if (message.type === 'offsetScroll' || message.type === 'anchorScroll') {
      const expected = message.type === 'offsetScroll' ? 'offset' : 'anchor';
      if (paging.entryTarget === expected) {
        const targetChapter = expected === 'offset' ? offsetJump?.chapterIndex : anchorChapter;
        if (preferences.readingMode === 'continuous' && targetChapter !== undefined) {
          setContinuousChapterIndex(targetChapter);
        }
        pagingAction({ type: 'resolved' });
        setScrollCommand(message.top);
      }
    }
    if (message.type === 'pageSettled') {
      // The document reports the absolute result because multiple gestures can
      // interrupt one another before native state has rendered an update.
      if (preferences.readingMode !== 'paginated') return;
      pagingAction({ type: 'interaction' });
      pagingAction({ type: 'resolvedPage', page: message.page });
      return;
    }
    if (message.type === 'tap') {
      // The WebView also emits a click when a swipe ends; ignore it.
      if (Date.now() - lastSwipeAt.current < TAP_AFTER_SWIPE_MS) return;
      if (preferences.readingMode === 'paginated') {
        const position = preferences.pageDirection === 'vertical' ? message.y : message.x;
        if (position < 0.3) { turnPage(-1); return; }
        if (position > 0.7) { turnPage(1); return; }
      }
      // A tap that changes nothing must not cancel "enter at the end".
      setChromeVisible(!chromeVisible);
    }
    if (message.type === 'link') followLink(message.href, message.chapter);
    if (message.type === 'selection') {
      const hasSelection = Boolean(message.text && message.rect);
      selectionChapterRef.current = hasSelection ? (message.chapter ?? chapterIndex) : null;
      setAiSelection(
        hasSelection && message.rect
          ? { text: message.text, charStart: message.charStart, charEnd: message.charEnd, rect: message.rect }
          : null,
      );
    }
    if (message.type === 'location') {
      const locationChapter = message.chapter;
      locationRef.current = {
        chapterIndex: locationChapter,
        charOffset: message.charOffset,
        fraction: message.fraction,
      };
      const lengths = useReader.getState().chapterLengths;
      const position = normalizeReadingPosition({ chapterIndex: locationChapter, charOffset: message.charOffset }, meta.spine.length, lengths[locationChapter] || undefined);
      if (bookId && position) {
        void saveReadingPosition(bookId, position, calculateBookProgress(position, lengths))
          .then(() => { saveErrorShown.current = false; })
          .catch((error: unknown) => {
            if (!saveErrorShown.current) {
              saveErrorShown.current = true;
              showError({ title: 'Could not save reading position', message: `Your position may not be restored next time.\n\n${errorDetail(error)}` });
            }
          });
      }
      // Spoiler-free mode follows the current visible edge.
      setReadingProgressMark({
        chapterIndex: locationChapter,
        chapterLimit: locationChapter,
        // The spoiler edge is the last character the reader can see.
        charOffset: message.visibleEnd ?? message.charOffset,
      });
    }
  };

  useEffect(() => {
    if (preferences.readingMode === 'paginated' && paging.pages !== null) {
      setProgress({ mode: 'paginated', page: paging.page, pages: paging.pages });
    }
  }, [preferences.readingMode, paging.page, paging.pages]);

  const turnPage = useCallback((direction: 1 | -1) => {
    if (preferences.readingMode !== 'paginated' || paging.pages === null) return;
    const nextPage = paging.page + direction;
    if (nextPage >= 1 && nextPage <= paging.pages) turnPageInStore(direction);
  }, [preferences.readingMode, paging.page, paging.pages, turnPageInStore]);

  const beginSwipe = () => {
    if (aiSelection) return;
    clearTargets();
    const { top, limit } = scrollMetrics.current;
    swipeStartEdges.current = { atTop: top <= 8, atEnd: limit - top <= 8 };
  };

  const finishSwipe = (dx: number, dy: number) => {
    lastSwipeAt.current = Date.now();
    if (aiSelection) return;
    const threshold = config.pagination.swipeThreshold;
    if (preferences.readingMode === 'continuous') {
      const { top, limit } = scrollMetrics.current;
      if (Math.abs(dy) < threshold || Math.abs(dy) <= Math.abs(dx) * 1.5) return;
      if (dy > 0 && swipeStartEdges.current.atTop && top <= 8 && paging.page > 1) turnPageInStore(-1);
      else if (dy < 0 && swipeStartEdges.current.atEnd && limit - top <= 8 && paging.pages !== null && paging.page < paging.pages) turnPageInStore(1);
      return;
    }
    const vertical = preferences.pageDirection === 'vertical';
    const along = vertical ? dy : dx;
    const across = vertical ? dx : dy;
    if (Math.abs(along) >= threshold && Math.abs(along) > Math.abs(across)) turnPage(along < 0 ? 1 : -1);
  };

  const swipe = useMemo(() => {
    if (preferences.readingMode !== 'continuous') {
      // Paginated pages are dragged inside the document, which reports the
      // settled turn; the native recognizer must not compete with that drag.
      return Gesture.Native();
    }
    const threshold = config.pagination.swipeThreshold;
    const pan = Gesture.Pan()
      .activeOffsetX([-9999, 9999])
      .activeOffsetY([-threshold, threshold])
      .failOffsetX([-threshold, threshold]);
    pan.onBegin(() => { runOnJS(beginSwipe)(); });
    pan.onEnd((event) => { runOnJS(finishSwipe)(event.translationX, event.translationY); });
    return Gesture.Simultaneous(Gesture.Native(), pan);
  }, [preferences.readingMode, turnPage, aiSelection, chapterIndex]);

  return (
    <View className="flex-1" style={{ backgroundColor: pageTheme.background }}>
      <StatusBar style={pageTheme.dark ? 'light' : 'dark'} />
      {/* Paginated content can extend into the top safe area by a configured offset. */}
      <View
        style={{
          flex: 1,
          paddingTop: Math.max(0, insets.top + (preferences.readingMode === 'paginated' ? config.reader.contentTopYOffset : 0)),
        }}
        onLayout={(event) => {
          const { x, y } = event.nativeEvent.layout;
          webViewFrame.current = { x, y };
        }}
      >
        <GestureDetector gesture={swipe}>
          <Animated.View style={{ flex: 1 }}>
            <ReaderHtml
              bodyHtml={documentHtml}
              images={images}
              documentKey="book"
              page={preferences.readingMode === 'paginated' && fontReady && paging.targetResolved && paging.pages !== null ? paging.page : undefined}
              pageRevision={pageRevision}
              pageAnimKey={turnKey}
              turnDirection={turnDirection}
              scrollCommand={fontReady && paging.targetResolved ? scrollCommand : undefined}
              resolveRevision={resolveRevision}
              language={meta.languages[0]}
              anchor={anchor}
              anchorChapter={anchorChapter}
              anchorJump={anchorJump}
              charOffset={offsetJump?.offset}
              offsetChapter={offsetJump?.chapterIndex}
              offsetJump={offsetJump?.bump}
              preferences={preferences}
              onMessage={onMessage}
            />
          </Animated.View>
        </GestureDetector>
      </View>

      {!disableAi && aiSelection && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ask AI about the selection"
          onPress={() => {
            setAiSelection(null);
            setPendingContext({
              source: 'selection',
              chapterIndex: selectionChapterRef.current ?? chapterIndex,
              charStart: aiSelection.charStart,
              charEnd: aiSelection.charEnd,
              text: aiSelection.text,
            });
            router.push('/ai');
          }}
          style={{
            position: 'absolute',
            top: Math.max(webViewFrame.current.y + aiSelection.rect.top + aiSelection.rect.height + 8, 8),
            left: Math.min(
              Math.max(8, webViewFrame.current.x + aiSelection.rect.left),
              screenWidth - 96,
            ),
            backgroundColor: pageTheme.toolbarFill,
            borderColor: pageTheme.toolbarBorder,
            borderWidth: StyleSheet.hairlineWidth,
            borderRadius: 16,
            paddingHorizontal: 12,
            paddingVertical: 6,
          }}
        >
          <Text style={{ color: pageTheme.ink }}>Ask AI</Text>
        </Pressable>
      )}

      <ReaderToolbar
        visible={chromeVisible}
        progress={progress}
        top={insets.top}
        pageTheme={pageTheme}
        onBack={() => router.navigate('/')}
        onContents={() => contentsRef.current?.present()}
        onSettings={() => settingsRef.current?.present()}
        aiEnabled={!disableAi}
        onAi={() => {
          setAiSelection(null);
          setPendingContext({
            source: 'viewport',
            chapterIndex: locationRef.current.chapterIndex,
            charOffset: locationRef.current.charOffset,
            fraction: locationRef.current.fraction,
          });
          router.push('/ai');
        }}
      />

      <ReaderSettingsSheet
        ref={settingsRef}
        value={preferences}
        onChange={(patch) => {
          const changesFlow = patch.readingMode && patch.readingMode !== preferences.readingMode;
          setPreferences(patch);
          if (changesFlow) {
            gotoOffset(locationRef.current.chapterIndex, locationRef.current.charOffset);
            setScrollCommand(0);
          }
        }}
      />

      <ReaderContentsSheet
        ref={contentsRef}
        entries={contents}
        currentIndex={chapterIndex}
        theme={pageTheme}
        onSelect={openChapter}
      />
    </View>
  );
}

// ─────────────────────────────────────────────── floating toolbar

function ReaderToolbar({
  visible,
  progress,
  top,
  pageTheme,
  onBack,
  onContents,
  onSettings,
  aiEnabled,
  onAi,
}: {
  visible: boolean;
  progress: ReadingProgress | null;
  top: number;
  pageTheme: PageTheme;
  onBack: () => void;
  onContents: () => void;
  onSettings: () => void;
  aiEnabled: boolean;
  onAi: () => void;
}) {
  const label = progress?.mode === 'paginated'
    ? `page ${progress.page} / ${progress.pages} · ${Math.round((progress.page / progress.pages) * 100)}%`
    : progress ? `${Math.round(progress.fraction * 100)}%` : ' ';
  const sideWidth = controls.iconButton.targetSize + controls.toolbarMargin;
  const buttonSize = Math.max(1, controls.iconButton.targetSize - 2 * controls.toolbarOutlineWidth);

  return (
    <>
      <FadeContents
        visible={visible}
        style={{
          position: 'absolute',
          top: top + controls.toolbarMargin + controls.toolbarTopRowYOffset,
          left: controls.toolbarMargin,
          right: controls.toolbarMargin,
          height: controls.iconButton.targetSize,
          justifyContent: 'center',
        }}
      >
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0 }}>
          <ToolbarPill pageTheme={pageTheme}>
            <IconButton icon={ChevronLeft} label="Back" color={pageTheme.ink}
              pressedColor={pageTheme.pressed} feedbackRadius={0} size={buttonSize} strokeWidth={controls.toolbarIconStrokeWidth} onPress={onBack} />
          </ToolbarPill>
        </View>
        <View pointerEvents="none" style={{ position: 'absolute', left: sideWidth, right: sideWidth, alignItems: 'center' }}>
          <ToolbarPill pageTheme={pageTheme} style={{ maxWidth: '100%' }}
            contentStyle={{ paddingHorizontal: controls.toolbarProgressPadding, paddingVertical: 8 }}>
            <Text numberOfLines={1} className="text-center text-xs" style={{ color: pageTheme.ink }}>
              {label}
            </Text>
          </ToolbarPill>
        </View>
        {aiEnabled && <ToolbarPill pageTheme={pageTheme} style={{ position: 'absolute', right: 0 }}>
          <IconButton icon={Sparkles} label="Ask AI" color={pageTheme.ink}
            pressedColor={pageTheme.pressed} feedbackRadius={0} size={buttonSize} strokeWidth={controls.toolbarIconStrokeWidth} onPress={onAi} />
        </ToolbarPill>}
      </FadeContents>
      <FadeContents
        visible={visible}
        style={{
          position: 'absolute',
          bottom: controls.toolbarMargin,
          left: controls.toolbarMargin,
          right: controls.toolbarMargin,
          height: controls.iconButton.targetSize,
          flexDirection: 'row',
          justifyContent: 'space-between',
        }}
      >
        <ToolbarPill pageTheme={pageTheme}>
          <IconButton icon={List} label="Contents" color={pageTheme.ink}
            pressedColor={pageTheme.pressed} feedbackRadius={0} size={buttonSize} strokeWidth={controls.toolbarIconStrokeWidth} onPress={onContents} />
        </ToolbarPill>
        <ToolbarPill pageTheme={pageTheme}>
          <IconButton icon={Settings2} label="Reader settings" color={pageTheme.ink}
            pressedColor={pageTheme.pressed} feedbackRadius={0} size={buttonSize} strokeWidth={controls.toolbarIconStrokeWidth} onPress={onSettings} />
        </ToolbarPill>
      </FadeContents>
    </>
  );
}

function ToolbarPill({ pageTheme, style, contentStyle, children }: {
  pageTheme: PageTheme;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  return (
    <View style={[{
      borderRadius: controls.toolbarRadius,
      shadowColor: '#000',
      shadowOpacity: controls.toolbarShadowOpacity,
      shadowRadius: controls.toolbarShadowRadius,
      shadowOffset: { width: 0, height: controls.toolbarShadowOffsetY },
      elevation: controls.toolbarShadowElevation,
    }, style]}>
      <View style={[{
        backgroundColor: pageTheme.toolbarFill,
        borderColor: pageTheme.toolbarBorder,
        borderWidth: controls.toolbarOutlineWidth,
        borderRadius: controls.toolbarRadius,
        overflow: 'hidden',
      }, contentStyle]}>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 28 },
  barTrack: { height: controls.loadingBarHeight, borderRadius: controls.loadingBarHeight, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: controls.loadingBarHeight },
});
