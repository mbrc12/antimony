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
import { ActivityIndicator, StyleSheet, Text, View, useWindowDimensions, Linking, Pressable, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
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
import { loadLogicalLocation, saveLogicalLocation } from '@/library';
import { calculateBookProgress, normalizeLogicalLocation, normalizeReadingPosition, type LogicalLocation } from '@/library/reading-progress';
import { useAi } from '@/store/ai-store';
import { contentsEntries, spineChapters, type ContentsEntry } from '@/reader/chapters';
import { bodyMatterIndex, type ReadEntry } from '@/reader/content';
import type { WholeBook } from '@/reader/book-html';
import { imageWindow } from '@/reader/image-batch';
import { useImageDelivery } from '@/reader/use-image-delivery';
import { resolvePath } from '@/epub/parse';
import { SvgRasterizer, type RasterHandle } from '@/images/rasterizer';
import { bytesToBase64 } from '@/images/base64';
import type { RasterJob } from '@/images/raster';
import { ReaderHtml, type ReaderHtmlMessage } from '@/reader/reader-html';
import type { ReadingProgress } from '@/reader/reading-runtime';
import type { BookMeta } from '@/epub/types';
import { pageThemes, type PageTheme } from '@/theme/colors';
import { useAppSettings } from '@/store/settings-store';
import { useReader } from '@/store/reader-store';
import config from '@/theme/config.json';

/** Chrome fade duration (ms) — placeholder, tune freely. */
const CHROME_FADE_MS = 180;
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
  const rasterRef = useRef<RasterHandle>(null);
  const [rasterReady, setRasterReady] = useState(false);
  // Illustrations are rendered to PNG before the book opens, so the reader
  // WebView never has to draw large vectors.
  const renderSvg = useCallback((job: RasterJob, size: { width: number; height: number }) => {
    const handle = rasterRef.current;
    if (!handle?.ready()) return Promise.reject(new Error('The illustration renderer is not ready.'));
    const dataUrl = `data:image/svg+xml;base64,${bytesToBase64(job.bytes)}`;
    return handle.rasterize({ dataUrl, width: size.width, height: size.height });
  }, []);
  const { phase } = useSampleBook(uri, rasterReady ? renderSvg : undefined, rasterReady);
  // If the hidden renderer never reports ready, open the book with vector
  // illustrations rather than waiting forever.
  useEffect(() => {
    if (rasterReady) return;
    const timer = setTimeout(() => setRasterReady(true), 8000);
    return () => clearTimeout(timer);
  }, [rasterReady]);
  const [saved, setSaved] = useState<LogicalLocation | null | undefined>(undefined);
  const preferencesLoaded = useReader((state) => state.preferencesLoaded);
  const loadPreferences = useReader((state) => state.loadPreferences);
  const readerPreferences = useReader((state) => state.preferences);
  useEffect(() => {
    const error = loadPreferences();
    if (error) showError({ title: 'Could not load reader settings', message: `Default reader settings will be used for this session. Changes may not be saved.\n\n${errorDetail(error)}` });
  }, [loadPreferences, showError]);
  useEffect(() => {
    let active = true;
    if (!id) { setSaved(null); return; }
    loadLogicalLocation(id).then((position) => { if (active) setSaved(position); })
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
  const pageTheme = pageThemes[readerPreferences.theme];

  return (
    <View className="flex-1" style={{ backgroundColor: pageTheme.background }}>
      {/* The reader owns every horizontal touch (page turns). The native
          swipe-to-pop gesture must not steal them. */}
      <Stack.Screen options={{ gestureEnabled: false }} />
      <View style={styles.hiddenRenderer}>
        <SvgRasterizer ref={rasterRef} onReady={() => setRasterReady(true)} />
      </View>
      {phase.status === 'loading' && (
        <LoadingScreen progress={Math.min(phase.progress, 0.95)} detail={phase.detail} cover={phase.cover} pageTheme={pageTheme} />
      )}
      {phase.status === 'ready' && (saved === undefined || !preferencesLoaded) && (
        <LoadingScreen
          progress={0.95}
          detail={!preferencesLoaded ? 'Loading your settings' : 'Restoring your place'}
          cover={phase.cover}
          pageTheme={pageTheme}
        />
      )}
      {phase.status === 'ready' && saved !== undefined && preferencesLoaded && (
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
  detail,
  cover,
  pageTheme,
}: {
  progress: number;
  /** What the loader is doing right now, under the bar. */
  detail?: string;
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
      <Text numberOfLines={1} style={[styles.loadingDetail, { color: pageTheme.inkDimmed }]}>
        {detail ?? ' '}
      </Text>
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
  cover,
}: {
  bookId?: string;
  savedPosition: LogicalLocation | null;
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
  const preferences = useReader((state) => state.preferences);
  const chapterIndex = useReader((state) => state.currentChapter());
  const location = useReader((state) => state.location);
  const pageRevision = useReader((state) => state.pageRevision);
  const gesturePreviewOffset = useReader((state) => state.gesturePreviewOffset);
  const activeGestureInputRevision = useReader((state) => state.pageGesture?.inputRevision ?? null);
  const turnKey = useReader((state) => state.turnKey);
  const navigationRevision = useReader((state) => state.navigationRevision);
  const turnDirection = useReader((state) => state.turnDirection);
  const fontReady = useReader((state) => state.fontReady);
  const initialPositionApplied = useReader((state) => state.initialPositionApplied);
  const layoutPending = useReader((state) => state.layoutPending);
  const layoutMeasured = useReader((state) => state.layoutMeasured);
  const layoutRevision = useReader((state) => state.layoutRevision);
  const scrollCommand = useReader((state) => state.scrollCommand);
  const resolveRevision = useReader((state) => state.resolveRevision);
  const anchorChapter = useReader((state) => state.anchorChapter);
  const offsetJump = useReader((state) => state.offsetJump);
  const imageJump = useReader((state) => state.imageJump);
  const chromeVisible = useReader((state) => state.chromeVisible);
  const progress = useReader((state) => state.progress);
  const aiSelection = useReader((state) => state.aiSelection);
  const gotoOffset = useReader((state) => state.gotoOffset);
  const gotoChapter = useReader((state) => state.gotoChapter);
  const pageGestureStart = useReader((state) => state.pageGestureStart);
  const pageGestureMove = useReader((state) => state.pageGestureMove);
  const pageGestureEnd = useReader((state) => state.pageGestureEnd);
  const acceptProgress = useReader((state) => state.acceptProgress);
  const reportLocation = useReader((state) => state.reportLocation);
  const reflowTarget = useReader((state) => state.reflowTarget);
  const layoutApplied = useReader((state) => state.layoutApplied);
  const settleScroll = useReader((state) => state.settleScroll);
  const scrollApplied = useReader((state) => state.scrollApplied);
  const layout = useReader((state) => state.layout);
  const continuousLayout = useReader((state) => state.continuousLayout);
  const documentStarted = useReader((state) => state.documentStarted);
  const initialPositionAppliedNow = useReader((state) => state.initialPositionAppliedNow);
  const fontReadyNow = useReader((state) => state.fontReadyNow);
  const setPreferences = useReader((state) => state.setPreferences);
  const toggleChrome = useReader((state) => state.toggleChrome);
  const setAiSelection = useReader((state) => state.setAiSelection);
  const begin = useReader((state) => state.begin);
  const selectionChapterRef = useRef<number | null>(null);
  const webViewFrame = useRef({ x: 0, y: 0 });
  const settingsRef = useRef<ComponentRef<typeof ReaderSettingsSheet>>(null);
  const contentsRef = useRef<ComponentRef<typeof ReaderContentsSheet>>(null);
  const pageTheme = pageThemes[preferences.theme];
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!layoutPending) return;
    settingsRef.current?.dismiss();
    contentsRef.current?.dismiss();
  }, [layoutPending]);
  const { width: screenWidth } = useWindowDimensions();

  // Start the session from the saved position, once per opened book.
  const sessionStarted = useRef(false);
  useEffect(() => {
    if (sessionStarted.current) return;
    sessionStarted.current = true;
    const resume = savedPosition ?? null;
    begin({
      chapterIndex: resume?.chapterIndex ?? bodyMatterIndex(meta),
      preferences,
      saved: resume,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The AI page is a separate route; it reads the loaded book from here.
  useEffect(() => {
    const ai = useAi.getState();
    ai.setBook({ meta, files, readImage });
    const position = useReader.getState().location;
    ai.setProgressMark({ chapterIndex: position.chapterIndex, chapterLimit: position.chapterIndex, charOffset: position.kind === 'text' ? position.charOffset : 0 });
  }, [meta, files, readImage]);

  // A position link tapped in the AI chat jumps back into the book.
  useFocusEffect(
    useCallback(() => {
      const target = useAi.getState().takePendingJump();
      if (target) gotoOffset(target.chapterIndex, target.charOffset);
    }, [gotoOffset]),
  );

  const chapters = useMemo(() => spineChapters(meta, files), [meta, files]);
  const contents = useMemo(() => contentsEntries(meta, chapters), [meta, chapters]);

  const documentHtml = useMemo(() => book.body, [book]);

  // Load every image in the visible neighborhood, in acknowledged batches.
  const pendingImageChapter = paging.entryTarget === 'anchor'
    ? anchorChapter
    : paging.entryTarget === 'offset' ? offsetJump?.chapterIndex : undefined;
  const imageChapter = preferences.readingMode === 'continuous'
    ? pendingImageChapter ?? chapterIndex
    : chapterIndex;
  const imageChapters = useMemo(() => imageWindow(imageChapter, 1), [imageChapter]);
  const imageDelivery = useImageDelivery({ meta, imageChapters: book.imageChapters, readImage, chapters: imageChapters });

  const openChapter = (entry: ContentsEntry): void => {
    contentsRef.current?.dismiss();
    gotoChapter(entry.index, entry.fragment);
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
      ? location.chapterIndex
      : chapterIndex);
    if (!pathPart && fragment) {
      gotoChapter(originatingChapterIndex, fragment);
      return;
    }
    const current = meta.spine[originatingChapterIndex];
    const base = current && current.path.includes('/')
      ? current.path.slice(0, current.path.lastIndexOf('/'))
      : '';
    const targetPath = pathPart ? resolvePath(base, pathPart) : current?.path;
    const chapter = chapters.find((candidate) => candidate.path === targetPath);
    if (!chapter) return;
    gotoChapter(chapter.index, fragment || undefined);
  };

  const onMessage = (message: ReaderHtmlMessage): void => {
    if (message.type === 'documentStarting') {
      documentStarted();
      return;
    }
    if (message.type === 'ready') {
      imageDelivery.onDocumentReady(message.documentId);
      documentStarted();
      return;
    }
    if (message.type === 'imagesApplied' || message.type === 'imagesFailed') {
      imageDelivery.onImagesMessage(message);
      return;
    }
    if (message.type === 'fontReady') {
      fontReadyNow();
      return;
    }
    if (message.type === 'pages') {
      layout(message, message.layoutRevision);
      return;
    }
    if (message.type === 'continuousLayout') {
      if (useReader.getState().preferences.readingMode !== 'continuous'
        || message.navigationRevision !== useReader.getState().navigationRevision) return;
      continuousLayout(message.measurement, message.layoutRevision);
      reflowTarget(message.layoutRevision);
      return;
    }
    if (message.type === 'location') {
      if (!reportLocation(message.location ?? { kind: 'text', chapterIndex: message.chapter, charOffset: message.charOffset }, message.fraction, message.navigationRevision, message.viewportEnd ?? { kind: 'text', chapterIndex: message.visibleEndChapter ?? message.chapter, charOffset: message.visibleEnd }, { chapterIndex: message.visibleEndChapter ?? message.chapter, charOffset: message.visibleEnd })) return;
      const end = useReader.getState().visibleEndText;
      if (end) useAi.getState().setVisibleEnd(end.chapterIndex, end.charOffset);
    }
    if (message.type === 'imageScroll') {
      settleScroll('offset', message.top, message.navigationRevision);
      return;
    }
    if (message.type === 'progress') acceptProgress(message.progress, message.navigationRevision);
    if (message.type === 'pageGestureStart') {
      pageGestureStart(message.width, message.navigationRevision);
      return;
    }
    if (message.type === 'pageGestureMove') {
      pageGestureMove(message, message.navigationRevision);
      return;
    }
    if (message.type === 'pageGestureEnd') {
      pageGestureEnd(message, message.navigationRevision);
      return;
    }
    if (message.type === 'scrollApplied') {
      scrollApplied(message.commandRevision, message.navigationRevision, message.layoutRevision);
      const current = useReader.getState();
      if (current.preferences.readingMode === 'continuous' && current.paging.targetResolved
        && current.scrollCommand?.revision === message.commandRevision
        && message.navigationRevision === current.navigationRevision) initialPositionAppliedNow();
      return;
    }
    if (message.type === 'offsetScroll') {
      settleScroll('offset', message.top, message.navigationRevision);
    }
    if (message.type === 'pageApplied') {
      const current = useReader.getState();
      if (current.preferences.readingMode === 'paginated' && current.paging.targetResolved
        && current.paging.pages !== null && message.page === current.paging.page
        && message.pages === current.paging.pages
        && message.navigationRevision === current.navigationRevision) {
        initialPositionAppliedNow();
        layoutApplied(message.layoutRevision);
      }
      return;
    }
    if (message.type === 'tap') {
      // Taps toggle the controls only: pages turn by swiping, so a tap can
      // never be mistaken for a turn.
      toggleChrome();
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
      const locationChapter = message.location?.chapterIndex ?? message.chapter;
      const lengths = useReader.getState().layoutSnapshot?.chapterLengths ?? [];
      const rawLocation = message.location ?? { kind: 'text' as const, chapterIndex: locationChapter, charOffset: message.charOffset };
      const position = normalizeLogicalLocation(rawLocation, meta.spine.length);
      if (bookId && position) {
        const progressChapter = message.visibleEndChapter ?? locationChapter;
        const progressPosition = normalizeReadingPosition({ chapterIndex: progressChapter, charOffset: message.visibleEnd ?? message.charOffset }, meta.spine.length, lengths[progressChapter] || undefined);
        void saveLogicalLocation(bookId, position, progressPosition ? calculateBookProgress(progressPosition, lengths) : null)
          .then(() => { saveErrorShown.current = false; })
          .catch((error: unknown) => {
            if (!saveErrorShown.current) {
              saveErrorShown.current = true;
              showError({ title: 'Could not save reading position', message: `Your position may not be restored next time.\n\n${errorDetail(error)}` });
            }
          });
      }
      // Spoiler-free mode follows the current visible edge.
      if (message.visibleEnd !== undefined) {
        useAi.getState().setVisibleEnd(
          message.visibleEndChapter ?? locationChapter,
          message.visibleEnd,
        );
      }
    }
  };

  // The document handles paginated gestures; continuous mode uses native scrolling.
  const swipe = useMemo(() => Gesture.Native(), []);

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
              imageBatch={imageDelivery.imageBatch}
              documentKey="book"
              page={preferences.readingMode === 'paginated' && (!layoutPending || layoutMeasured) && fontReady && paging.targetResolved && paging.pages !== null ? paging.page : undefined}
              pageRevision={pageRevision}
              gesturePreviewOffset={gesturePreviewOffset}
              activeGestureInputRevision={activeGestureInputRevision}
              pageAnimKey={turnKey}
              navigationRevision={navigationRevision}
              turnDirection={turnDirection}
              scrollCommand={preferences.readingMode === 'continuous' && fontReady && paging.targetResolved ? scrollCommand : undefined}
              resolveRevision={resolveRevision}
              language={meta.languages[0]}
              charOffset={offsetJump?.offset}
              offsetChapter={offsetJump?.chapterIndex}
              offsetJump={offsetJump?.bump}
              offsetAlignment={offsetJump?.alignment}
              offsetFromSnapshot={offsetJump?.snapshotTop}
              imageJump={imageJump}
              preferences={preferences}
              layoutPending={layoutPending}
              layoutMeasured={layoutMeasured}
              layoutRevision={layoutRevision}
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
            useAi.getState().setPendingContext({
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
          useAi.getState().setPendingContext({
            source: 'viewport',
            chapterIndex: location.chapterIndex,
            charOffset: location.kind === 'text' ? location.charOffset : 0,
            fraction: useReader.getState().locationFraction,
          });
          router.push('/ai');
        }}
      />

      {!initialPositionApplied && <View style={StyleSheet.absoluteFill}>
        <LoadingScreen progress={0.95} detail="Preparing your place" cover={cover} pageTheme={pageTheme} />
      </View>}

      <ReaderSettingsSheet
        ref={settingsRef}
        value={preferences}
        onChange={(patch) => {
          const error = setPreferences(patch);
          if (error) {
            showError({ title: 'Could not save reader settings', message: `The previous settings will remain active.\n\n${errorDetail(error)}` });
            return;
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

      {layoutPending && <View
        accessibilityRole="progressbar"
        style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', backgroundColor: pageTheme.background }]}
      >
        <ActivityIndicator size="large" color={pageTheme.inkDimmed} />
      </View>}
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
  hiddenRenderer: { position: 'absolute', width: 1, height: 1, opacity: 0, top: 0, left: 0 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20 },
  loadingDetail: { fontSize: 12, minHeight: 16 },
  barTrack: { height: controls.loadingBarHeight, borderRadius: controls.loadingBarHeight, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: controls.loadingBarHeight },
});
