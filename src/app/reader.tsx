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
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  Linking,
  Pressable,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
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
import { useSampleBook, type SampleBookPhase } from '@/reader/use-sample-book';
import { loadLogicalLocation, saveLogicalLocation } from '@/library';
import {
  calculateBookProgress,
  normalizeLogicalLocation,
  normalizeReadingPosition,
  type LogicalLocation,
} from '@/library/reading-progress';
import { useAi } from '@/store/ai-store';
import { contentsEntries, spineChapters, type ContentsEntry } from '@/reader/chapters';
import { bookChapterLengths, chapterPagePosition, type ChapterPagePosition } from '@/reader/chapter-window';
import { bodyMatterIndex, type ReadEntry } from '@/reader/content';
import type { WholeBook } from '@/reader/book-html';
import { imageWindow } from '@/reader/image-batch';
import { aiViewportContext } from '@/reader/ai-viewport';
import { useImageDelivery } from '@/reader/use-image-delivery';
import { resolvePath } from '@/epub/parse';
import { SvgRasterizer, type RasterHandle } from '@/images/rasterizer';
import { bytesToBase64 } from '@/images/base64';
import type { RasterJob } from '@/images/raster';
import { ReaderHtml, type ReaderHtmlMessage } from '@/reader/reader-html';
import type { ReadingProgress } from '@/reader/reading-runtime';
import type { ReaderObservation } from '@/reader/observation';
import type { Identity } from '@/reader/transaction';
import type { BookMeta } from '@/epub/types';
import { pageThemes, type PageTheme } from '@/theme/colors';
import { useAppSettings } from '@/store/settings-store';
import { transactionDestination, matchesIdentity, useReader } from '@/store/reader-store';
import config from '@/theme/config.json';

/** Chrome fade duration (ms) — placeholder, tune freely. */
const CHROME_FADE_MS = 180;
const controls = config.readerControls;
const AI_OBSERVATION_TIMEOUT_MS = 1000;
type AiEntryPayload =
  | { kind: 'viewport' }
  | { kind: 'selection'; chapterIndex: number; charStart: number; charEnd: number; text: string };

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
  const rasterWaiters = useRef(new Set<() => void>());
  const waitForRaster = useCallback(() => {
    if (rasterRef.current?.ready()) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const ready = () => {
        clearTimeout(timer);
        rasterWaiters.current.delete(ready);
        resolve(true);
      };
      const timer = setTimeout(() => {
        rasterWaiters.current.delete(ready);
        resolve(false);
      }, 8000);
      rasterWaiters.current.add(ready);
    });
  }, []);
  // Image delivery requests SVG conversion for the current chapter and its neighbors.
  const renderSvg = useCallback((job: RasterJob, size: { width: number; height: number }) => {
    const handle = rasterRef.current;
    if (!handle?.ready()) return Promise.reject(new Error('The illustration renderer is not ready.'));
    const dataUrl = `data:image/svg+xml;base64,${bytesToBase64(job.bytes)}`;
    return handle.rasterize({ dataUrl, width: size.width, height: size.height });
  }, []);
  const { phase } = useSampleBook(uri, renderSvg, waitForRaster);
  const [saved, setSaved] = useState<LogicalLocation | null | undefined>(undefined);
  const preferencesLoaded = useReader((state) => state.preferencesLoaded);
  const loadPreferences = useReader((state) => state.loadPreferences);
  const readerPreferences = useReader((state) => state.preferences);
  useEffect(() => {
    const error = loadPreferences();
    if (error)
      showError({
        title: 'Could not load reader settings',
        message: `Default reader settings will be used for this session. Changes may not be saved.\n\n${errorDetail(error)}`,
      });
  }, [loadPreferences, showError]);
  useEffect(() => {
    let active = true;
    if (!id) {
      setSaved(null);
      return;
    }
    loadLogicalLocation(id)
      .then((position) => {
        if (active) setSaved(position);
      })
      .catch((error: unknown) => {
        if (active) {
          setSaved(null);
          showError({
            title: 'Could not restore reading position',
            message: `The book will open at the beginning.\n\n${errorDetail(error)}`,
          });
        }
      });
    return () => {
      active = false;
    };
  }, [id, showError]);
  useEffect(() => {
    if (phase.status === 'error') {
      showError({
        title: 'Could not open the book',
        message: `The EPUB could not be loaded.\n\n${phase.message}`,
        onDismiss: () => router.navigate('/'),
      });
    }
  }, [phase, showError]);
  const pageTheme = pageThemes[readerPreferences.theme];

  return (
    <View className="flex-1" style={{ backgroundColor: pageTheme.background }}>
      {/* The reader owns every horizontal touch (page turns). The native
          swipe-to-pop gesture must not steal them. */}
      <Stack.Screen options={{ gestureEnabled: false }} />
      <View style={styles.hiddenRenderer}>
        <SvgRasterizer ref={rasterRef} onReady={() => rasterWaiters.current.forEach((ready) => ready())} />
      </View>
      {phase.status === 'loading' && (
        <LoadingScreen
          progress={Math.min(phase.progress, 0.95)}
          detail={phase.detail}
          cover={phase.cover}
          pageTheme={pageTheme}
        />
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
          prepareChapterImages={phase.prepareChapterImages}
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
  const barFillStyle = useAnimatedStyle(
    () => ({
      width: withTiming(barWidth * percent, { duration: 180 }),
    }),
    [barWidth, percent],
  );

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
  prepareChapterImages,
  cover,
}: {
  bookId?: string;
  savedPosition: LogicalLocation | null;
  meta: BookMeta;
  files: Record<string, Uint8Array>;
  /** the whole book as one document */
  book: WholeBook;
  readImage: ReadEntry;
  prepareChapterImages: Extract<SampleBookPhase, { status: 'ready' }>['prepareChapterImages'];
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
  const turnKey = useReader((state) => state.turnKey);
  const turnDirection = useReader((state) => state.turnDirection);
  const fontReady = useReader((state) => state.fontReady);
  const initialPositionApplied = useReader((state) => state.initialPositionApplied);
  const transaction = useReader((state) => state.transaction);
  const snapshot = useReader((state) => state.layoutSnapshot);
  const appliedPreferences = useReader((state) => state.appliedPreferences);
  const destination =
    transaction.phase === 'applying' && snapshot
      ? transactionDestination(transaction.target, snapshot, appliedPreferences.readingMode)
      : null;
  const chromeVisible = useReader((state) => state.chromeVisible);
  const progress = useReader((state) => state.progress);
  const visibleEndText = useReader((state) => state.visibleEndText);
  const aiSelection = useReader((state) => state.aiSelection);
  const gotoOffset = useReader((state) => state.gotoOffset);
  const gotoChapter = useReader((state) => state.gotoChapter);
  const documentStarted = useReader((state) => state.documentStarted);
  const setPreferences = useReader((state) => state.setPreferences);
  const toggleChrome = useReader((state) => state.toggleChrome);
  const setAiSelection = useReader((state) => state.setAiSelection);
  const begin = useReader((state) => state.begin);
  const selectionChapterRef = useRef<number | null>(null);
  const selectionRevision = useRef(0);
  const nextObservationRequest = useRef(0);
  const pendingAiRequest = useRef<{
    requestId: number;
    identity: Identity;
    payload: AiEntryPayload;
    timeout: ReturnType<typeof setTimeout>;
  } | null>(null);
  const isReaderFocused = useRef(true);
  const [observationRequestId, setObservationRequestId] = useState<number | null>(null);
  const [finishMotionRequestId, setFinishMotionRequestId] = useState<number | null>(null);
  const nextMotionRequest = useRef(0);
  const activeMotionRequest = useRef<number | null>(null);
  const queuedAction = useRef<(() => void) | null>(null);
  const [continuousSwitchPending, setContinuousSwitchPending] = useState(false);
  useEffect(() => {
    if (transaction.phase === 'following' || preferences.readingMode !== 'continuous') {
      setContinuousSwitchPending(false);
    }
  }, [transaction.phase, preferences.readingMode]);
  const webViewFrame = useRef({ x: 0, y: 0 });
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
    ai.setProgressMark({
      chapterIndex: position.chapterIndex,
      chapterLimit: position.chapterIndex,
      charOffset: position.kind === 'text' ? position.charOffset : 0,
    });
  }, [meta, files, readImage]);

  const chapters = useMemo(() => spineChapters(meta, files), [meta, files]);
  const readableIndices = useMemo(() => chapters.map((chapter) => chapter.index), [chapters]);
  const contents = useMemo(() => contentsEntries(meta, chapters), [meta, chapters]);
  const chapterLengths = useMemo(
    () => bookChapterLengths(meta.spine.length, readableIndices, snapshot?.chapterLengths ?? []),
    [meta.spine.length, readableIndices, snapshot],
  );
  const bookFraction = visibleEndText ? calculateBookProgress(visibleEndText, chapterLengths) : null;
  const localPage = progress?.mode === 'paginated' && snapshot
    ? chapterPagePosition(snapshot.pages.map((page) => page.owner?.chapterIndex ?? null), progress.page)
    : null;

  const documentHtml = useMemo(() => book.body, [book]);

  // Load every image in the visible neighborhood, in acknowledged batches.
  const target = transaction.target;
  const imageChapter =
    target && target.kind !== 'page'
      ? target.kind === 'location'
        ? target.location.chapterIndex
        : target.chapterIndex
      : chapterIndex;
  const imageChapters = useMemo(
    () => imageWindow(imageChapter, appliedPreferences.readingMode === 'paginated' ? 2 : 1, readableIndices),
    [appliedPreferences.readingMode, imageChapter, readableIndices],
  );
  const imageDelivery = useImageDelivery({
    meta,
    imageChapters: book.imageChapters,
    readImage,
    prepareChapterImages,
    chapters: imageChapters,
  });
  const [initialImagesSettled, setInitialImagesSettled] = useState(false);
  useEffect(() => {
    if (!initialPositionApplied || initialImagesSettled) return;
    if (imageDelivery.currentChapterReady) {
      setInitialImagesSettled(true);
      return;
    }
    const timer = setTimeout(() => setInitialImagesSettled(true), 1200);
    return () => clearTimeout(timer);
  }, [initialPositionApplied, initialImagesSettled, imageDelivery.currentChapterReady]);

  const runAfterMotion = useCallback((action: () => void): void => {
    if (!isReaderFocused.current) return;
    queuedAction.current = action;
    if (activeMotionRequest.current === null) {
      const requestId = ++nextMotionRequest.current;
      activeMotionRequest.current = requestId;
      setFinishMotionRequestId(requestId);
    }
  }, []);

  const cancelMotionAction = useCallback(() => {
    queuedAction.current = null;
    activeMotionRequest.current = null;
    setFinishMotionRequestId(null);
  }, []);

  const openChapter = (entry: ContentsEntry): void => {
    runAfterMotion(() => {
      contentsRef.current?.dismiss();
      gotoChapter(entry.index, entry.fragment);
    });
  };

  /**
   * Links inside the book. External URLs leave the app; internal targets are
   * resolved against the current chapter, then routed or scrolled to.
   */
  const followLink = (href: string, sourceChapter?: number): void => {
    runAfterMotion(() => followLinkNow(href, sourceChapter));
  };

  const followLinkNow = (href: string, sourceChapter?: number): void => {
    if (/^(https?:|mailto:|tel:)/i.test(href)) {
      Linking.openURL(href).catch((error: unknown) => {
        runAfterMotion(() => showError({
          title: 'Could not open the link',
          message: `Try again or open the link in another app.\n\n${errorDetail(error)}`,
        }));
      });
      return;
    }
    const hash = href.indexOf('#');
    const pathPart = hash === -1 ? href : href.slice(0, hash);
    const fragment = hash === -1 ? '' : decodeURIComponent(href.slice(hash + 1));
    const originatingChapterIndex =
      sourceChapter ?? (preferences.readingMode === 'continuous' ? location.chapterIndex : chapterIndex);
    if (!pathPart && fragment) {
      gotoChapter(originatingChapterIndex, fragment);
      return;
    }
    const current = meta.spine[originatingChapterIndex];
    const base =
      current && current.path.includes('/') ? current.path.slice(0, current.path.lastIndexOf('/')) : '';
    const targetPath = pathPart ? resolvePath(base, pathPart) : current?.path;
    const chapter = chapters.find((candidate) => candidate.path === targetPath);
    if (!chapter) return;
    gotoChapter(chapter.index, fragment || undefined);
  };

  const persistCommittedObservation = (observation?: ReaderObservation | null): void => {
    if (observation) {
      persistObservation(observation);
      return;
    }
    const state = useReader.getState();
    persistObservation({
      location: state.location,
      fraction: state.locationFraction,
      viewportEnd: state.visibleEnd ?? state.location,
      visibleEndChapter: state.visibleEndText?.chapterIndex ?? state.location.chapterIndex,
      visibleEnd: state.visibleEndText?.charOffset ?? 0,
    });
  };

  const persistObservation = (observation: ReaderObservation): void => {
    const lengths = bookChapterLengths(
      meta.spine.length,
      readableIndices,
      useReader.getState().layoutSnapshot?.chapterLengths ?? [],
    );
    const position = normalizeLogicalLocation(observation.location, meta.spine.length);
    const progressPosition = normalizeReadingPosition(
      { chapterIndex: observation.visibleEndChapter, charOffset: observation.visibleEnd },
      meta.spine.length,
      lengths[observation.visibleEndChapter] || undefined,
    );
    if (bookId && position) {
      void saveLogicalLocation(
        bookId,
        position,
        progressPosition ? calculateBookProgress(progressPosition, lengths) : null,
      )
        .then(() => {
          saveErrorShown.current = false;
        })
        .catch((error: unknown) => {
          if (!saveErrorShown.current) {
            saveErrorShown.current = true;
            runAfterMotion(() => showError({
              title: 'Could not save reading position',
              message: `Your position may not be restored next time.\n\n${errorDetail(error)}`,
            }));
          }
        });
    }
    useAi.getState().setVisibleEnd(observation.visibleEndChapter, observation.visibleEnd);
  };

  const finishAiRequest = (
    observation: ReaderObservation | null,
    accepted: boolean,
    payload: AiEntryPayload,
  ): void => {
    const current = useReader.getState();
    const midpoint =
      accepted && observation
        ? observation.location
        : { kind: 'text' as const, chapterIndex: 0, charOffset: 0 };
    const visibleEnd =
      accepted && observation
        ? { chapterIndex: observation.visibleEndChapter, charOffset: observation.visibleEnd }
        : { chapterIndex: 0, charOffset: 0 };
    const context = aiViewportContext(
      midpoint,
      visibleEnd,
      accepted ? current.pendingAiLimit : { chapterIndex: 0, charOffset: 0 },
    );
    const boundary = context.boundary ?? {
      chapterIndex: context.chapterIndex,
      charOffset: context.charOffset,
    };
    useAi.getState().setVisibleEnd(boundary.chapterIndex, boundary.charOffset);
    if (payload.kind === 'selection') {
      useAi.getState().setPendingContext({
        source: 'selection',
        chapterIndex: payload.chapterIndex,
        charStart: payload.charStart,
        charEnd: payload.charEnd,
        text: payload.text,
      });
    } else {
      useAi.getState().setPendingContext({
        source: 'viewport',
        chapterIndex: context.chapterIndex,
        charOffset: context.charOffset,
        fraction: accepted && observation ? observation.fraction : 0,
      });
    }
    router.push('/ai');
  };

  const cancelAiRequest = useCallback(() => {
    const pending = pendingAiRequest.current;
    if (pending) clearTimeout(pending.timeout);
    pendingAiRequest.current = null;
    setObservationRequestId(null);
  }, []);

  const requestAiEntry = useCallback((payload: AiEntryPayload) => {
    if (pendingAiRequest.current || !isReaderFocused.current) return;
    const current = useReader.getState();
    const requestId = ++nextObservationRequest.current;
    const timeout = setTimeout(() => {
      const pending = pendingAiRequest.current;
      if (!pending || pending.requestId !== requestId) return;
      pendingAiRequest.current = null;
      setObservationRequestId(null);
      if (isReaderFocused.current) finishAiRequest(null, false, pending.payload);
    }, AI_OBSERVATION_TIMEOUT_MS);
    pendingAiRequest.current = {
      requestId,
      identity: {
        documentId: current.transaction.documentId,
        layoutId: current.transaction.layoutId,
        navigationId: current.transaction.navigationId,
      },
      payload,
      timeout,
    };
    setObservationRequestId(requestId);
  }, []);

  const onMessage = (message: ReaderHtmlMessage): void => {
    if (message.type === 'documentFailed') {
      if (message.documentId !== useReader.getState().transaction.documentId) return;
      const action = queuedAction.current;
      cancelMotionAction();
      // The content process has stopped, so it can no longer animate.
      if (isReaderFocused.current) action?.();
      return;
    }
    if (message.type === 'motionFinished') {
      if (message.requestId !== finishMotionRequestId) return;
      const current = useReader.getState().transaction;
      const identity = {
        documentId: message.documentId,
        layoutId: message.layoutRevision,
        navigationId: message.navigationRevision,
      };
      setFinishMotionRequestId(null);
      activeMotionRequest.current = null;
      const action = queuedAction.current;
      queuedAction.current = null;
      // Settling can invalidate geometry before this acknowledgment arrives.
      // Opening the queued UI only depends on the document still being active.
      if (isReaderFocused.current && current.documentId === identity.documentId) action?.();
      return;
    }
    if (message.type === 'documentStarting') {
      cancelMotionAction();
      documentStarted();
      const pending = pendingAiRequest.current;
      if (pending) {
        clearTimeout(pending.timeout);
        cancelAiRequest();
        if (isReaderFocused.current) finishAiRequest(null, false, pending.payload);
      }
      return;
    }
    if (message.type === 'ready') {
      useReader.getState().browserDocumentReady(message.documentId);
      imageDelivery.onDocumentReady(message.documentId);
      return;
    }
    if (message.type === 'imagesApplied' || message.type === 'imagesFailed') {
      imageDelivery.onImagesMessage(message);
      return;
    }
    const state = useReader.getState();
    if (message.type === 'observationRequested') {
      const pending = pendingAiRequest.current;
      if (!pending || pending.requestId !== message.requestId) return;
      clearTimeout(pending.timeout);
      pendingAiRequest.current = null;
      setObservationRequestId(null);
      const current = useReader.getState();
      const identity = {
        documentId: message.documentId,
        layoutId: message.layoutRevision,
        navigationId: message.navigationRevision,
      };
      const sameRequestIdentity = matchesIdentity(pending.identity, identity);
      const canAccept =
        sameRequestIdentity &&
        matchesIdentity(current.transaction, identity) &&
        current.transaction.phase === 'following' &&
        message.observation !== null &&
        current.acceptObservation(identity, message.observation);
      if (isReaderFocused.current)
        finishAiRequest(canAccept ? message.observation : null, canAccept, pending.payload);
      return;
    }
    if (message.type === 'layoutCapture') {
      if (
        message.documentId &&
        message.layoutRevision !== undefined &&
        message.navigationRevision !== undefined
      ) {
        state.capturePosition(
          {
            documentId: message.documentId,
            layoutId: message.layoutRevision,
            navigationId: message.navigationRevision,
          },
          message.location,
        );
      }
      return;
    }
    if (
      !message.documentId ||
      message.layoutRevision === undefined ||
      message.navigationRevision === undefined
    )
      return;
    const identity = {
      documentId: message.documentId,
      layoutId: message.layoutRevision,
      navigationId: message.navigationRevision,
    };
    if (!matchesIdentity(state.transaction, identity)) return;
    if (message.type === 'geometryChanged') {
      state.invalidateLayout(identity, message.pendingDragPage);
      return;
    }
    if (message.type === 'fontReady') return;
    if (message.type === 'chapterBoundary') {
      state.crossChapterBoundary(message.direction, identity, readableIndices);
      return;
    }
    if (message.type === 'pages') {
      state.acceptLayoutMeasurement(identity, message);
      return;
    }
    if (message.type === 'pageWindow') {
      state.acceptPageWindow(identity, message, message.page);
      return;
    }
    if (message.type === 'continuousLayout') {
      state.acceptLayoutMeasurement(identity, message.measurement);
      return;
    }
    if (message.type === 'progress') state.acceptProgress(message.progress, identity);
    if (message.type === 'pageTurn') {
      const accepted = state.acceptPageTurn(message, identity);
      if (accepted && message.phase === 'start') {
        const limit = useReader.getState().pendingAiLimit;
        if (limit) useAi.getState().setVisibleEnd(limit.chapterIndex, limit.charOffset);
      }
      if (accepted && message.phase === 'settled') persistCommittedObservation(message.observation);
      return;
    }
    if (message.type === 'resolutionFailed') {
      if (message.commandRevision === identity.navigationId && state.placementFailed(identity, message.progress)) {
        console.warn('Could not resolve the requested reader location.');
      }
      return;
    }
    if (message.type === 'scrollApplied') {
      if (
        message.commandRevision === identity.navigationId &&
        state.appliedPreferences.readingMode === 'continuous' &&
        state.acknowledgeApplied(identity, message.observation ?? null, message.progress)
      ) {
        if (message.observation) {
          persistObservation(message.observation);
        } else {
          const limit = useReader.getState().pendingAiLimit;
          if (limit) useAi.getState().setVisibleEnd(limit.chapterIndex, limit.charOffset);
        }
      }
      return;
    }
    if (message.type === 'pageApplied') {
      const resolved =
        state.transaction.target && state.layoutSnapshot
          ? transactionDestination(
              state.transaction.target,
              state.layoutSnapshot,
              state.appliedPreferences.readingMode,
            )
          : null;
      if (
        state.appliedPreferences.readingMode === 'paginated' &&
        resolved?.kind === 'page' &&
        message.page === resolved.page &&
        message.pages === state.layoutSnapshot?.pages.length &&
        state.acknowledgeApplied(identity, message.observation ?? null)
      ) {
        const accepted = useReader.getState();
        if (!message.observation && accepted.displayedTarget) {
          if (accepted.pendingAiLimit)
            useAi.getState().setVisibleEnd(accepted.pendingAiLimit.chapterIndex, accepted.pendingAiLimit.charOffset);
        } else {
          persistCommittedObservation(message.observation);
        }
      }
      return;
    }
    if (message.type === 'tap') {
      // Taps toggle the controls only: pages turn by swiping, so a tap can
      // never be mistaken for a turn.
      runAfterMotion(toggleChrome);
    }
    if (message.type === 'link') followLink(message.href, message.chapter);
    if (message.type === 'selection') {
      const revision = ++selectionRevision.current;
      const hasSelection = Boolean(message.text && message.rect);
      const selection = hasSelection && message.rect
        ? { text: message.text, charStart: message.charStart, charEnd: message.charEnd, rect: message.rect }
        : null;
      if (!selection) {
        selectionChapterRef.current = null;
        setAiSelection(null);
      } else {
        runAfterMotion(() => {
          if (revision !== selectionRevision.current) return;
          selectionChapterRef.current = message.chapter ?? chapterIndex;
          setAiSelection(selection);
        });
      }
    }
    if (message.type === 'location') {
      if (!message.location || !message.viewportEnd) return;
      if (
        !state.reportLocation(message.location, message.fraction, identity, message.viewportEnd, {
          chapterIndex: message.visibleEndChapter,
          charOffset: message.visibleEnd,
        })
      )
        return;
      persistObservation({
        location: message.location,
        viewportEnd: message.viewportEnd,
        visibleEndChapter: message.visibleEndChapter,
        visibleEnd: message.visibleEnd,
        fraction: message.fraction,
      });
    }
  };

  useFocusEffect(
    useCallback(() => {
      isReaderFocused.current = true;
      const target = useAi.getState().takePendingJump();
      if (target) gotoOffset(target.chapterIndex, target.charOffset);
      return () => {
        isReaderFocused.current = false;
        cancelAiRequest();
        cancelMotionAction();
      };
    }, [gotoOffset, cancelAiRequest]),
  );

  // The document handles paginated gestures; continuous mode uses native scrolling.
  const swipe = useMemo(() => Gesture.Native(), []);

  return (
    <View className="flex-1" style={{ backgroundColor: pageTheme.background }}>
      <StatusBar style={pageTheme.dark ? 'light' : 'dark'} />
      {/* Paginated content can extend into the top safe area by a configured offset. */}
      <View
        style={{
          flex: 1,
          paddingTop: Math.max(
            0,
            insets.top +
              (appliedPreferences.readingMode === 'paginated' ? config.reader.contentTopYOffset : 0),
          ),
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
              unavailablePaths={imageDelivery.unavailablePaths}
              documentKey="book"
              language={meta.languages[0]}
              transaction={transaction}
              destination={destination}
              turnKey={turnKey}
              turnDirection={turnDirection}
              preferences={preferences}
              appliedReadingMode={appliedPreferences.readingMode}
              appliedHyphenate={appliedPreferences.hyphenate}
              observationRequestId={observationRequestId}
              finishMotionRequestId={finishMotionRequestId}
              windowChapter={chapterIndex}
              onMessage={onMessage}
            />
          </Animated.View>
        </GestureDetector>
        {continuousSwitchPending && (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.loading]}>
            <ActivityIndicator />
          </View>
        )}
      </View>

      {!disableAi && aiSelection && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ask AI about the selection"
          onPress={() => {
            if (pendingAiRequest.current) return;
            runAfterMotion(() => {
              setAiSelection(null);
              requestAiEntry({
                kind: 'selection',
                chapterIndex: selectionChapterRef.current ?? chapterIndex,
                charStart: aiSelection.charStart,
                charEnd: aiSelection.charEnd,
                text: aiSelection.text,
              });
            });
          }}
          style={{
            position: 'absolute',
            top: Math.max(webViewFrame.current.y + aiSelection.rect.top + aiSelection.rect.height + 8, 8),
            left: Math.min(Math.max(8, webViewFrame.current.x + aiSelection.rect.left), screenWidth - 96),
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
        localPage={localPage}
        bookFraction={bookFraction}
        top={insets.top}
        pageTheme={pageTheme}
        onBack={() => runAfterMotion(() => router.navigate('/'))}
        onContents={() => runAfterMotion(() => contentsRef.current?.present())}
        onSettings={() => runAfterMotion(() => settingsRef.current?.present())}
        aiEnabled={!disableAi}
        onAi={() => runAfterMotion(() => {
          setAiSelection(null);
          requestAiEntry({ kind: 'viewport' });
        })}
      />

      {(!initialPositionApplied || !initialImagesSettled) && (
        <View style={StyleSheet.absoluteFill}>
          <LoadingScreen progress={0.95} detail="Preparing your place" cover={cover} pageTheme={pageTheme} />
        </View>
      )}

      <ReaderSettingsSheet
        ref={settingsRef}
        value={preferences}
        onChange={(patch) => {
          const previousMode = useReader.getState().preferences.readingMode;
          const error = setPreferences(patch);
          if (error) {
            runAfterMotion(() => showError({
              title: 'Could not save reader settings',
              message: `The previous settings will remain active.\n\n${errorDetail(error)}`,
            }));
            return;
          }
          if (patch.readingMode && patch.readingMode !== previousMode) {
            setContinuousSwitchPending(patch.readingMode === 'continuous');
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
  localPage,
  bookFraction,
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
  localPage: ChapterPagePosition | null;
  bookFraction: number | null;
  top: number;
  pageTheme: PageTheme;
  onBack: () => void;
  onContents: () => void;
  onSettings: () => void;
  aiEnabled: boolean;
  onAi: () => void;
}) {
  const label =
    progress?.mode === 'paginated' && localPage?.pageNumber != null
      ? `page ${localPage.pageNumber} / ${localPage.pageCount}${bookFraction == null ? '' : ` · ${Math.round(bookFraction * 100)}%`}`
      : progress?.mode === 'continuous' && bookFraction != null
        ? `${Math.round(bookFraction * 100)}%`
        : ' ';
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
            <IconButton
              icon={ChevronLeft}
              label="Back"
              color={pageTheme.ink}
              pressedColor={pageTheme.pressed}
              feedbackRadius={0}
              size={buttonSize}
              strokeWidth={controls.toolbarIconStrokeWidth}
              onPress={onBack}
            />
          </ToolbarPill>
        </View>
        <View
          pointerEvents="none"
          style={{ position: 'absolute', left: sideWidth, right: sideWidth, alignItems: 'center' }}
        >
          <ToolbarPill
            pageTheme={pageTheme}
            style={{ maxWidth: '100%' }}
            contentStyle={{ paddingHorizontal: controls.toolbarProgressPadding, paddingVertical: 8 }}
          >
            <Text numberOfLines={1} className="text-center text-xs" style={{ color: pageTheme.ink }}>
              {label}
            </Text>
          </ToolbarPill>
        </View>
        {aiEnabled && (
          <ToolbarPill pageTheme={pageTheme} style={{ position: 'absolute', right: 0 }}>
            <IconButton
              icon={Sparkles}
              label="Ask AI"
              color={pageTheme.ink}
              pressedColor={pageTheme.pressed}
              feedbackRadius={0}
              size={buttonSize}
              strokeWidth={controls.toolbarIconStrokeWidth}
              onPress={onAi}
            />
          </ToolbarPill>
        )}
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
          <IconButton
            icon={List}
            label="Contents"
            color={pageTheme.ink}
            pressedColor={pageTheme.pressed}
            feedbackRadius={0}
            size={buttonSize}
            strokeWidth={controls.toolbarIconStrokeWidth}
            onPress={onContents}
          />
        </ToolbarPill>
        <ToolbarPill pageTheme={pageTheme}>
          <IconButton
            icon={Settings2}
            label="Reader settings"
            color={pageTheme.ink}
            pressedColor={pageTheme.pressed}
            feedbackRadius={0}
            size={buttonSize}
            strokeWidth={controls.toolbarIconStrokeWidth}
            onPress={onSettings}
          />
        </ToolbarPill>
      </FadeContents>
    </>
  );
}

function ToolbarPill({
  pageTheme,
  style,
  contentStyle,
  children,
}: {
  pageTheme: PageTheme;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  return (
    <View
      style={[
        {
          borderRadius: controls.toolbarRadius,
          shadowColor: '#000',
          shadowOpacity: controls.toolbarShadowOpacity,
          shadowRadius: controls.toolbarShadowRadius,
          shadowOffset: { width: 0, height: controls.toolbarShadowOffsetY },
          elevation: controls.toolbarShadowElevation,
        },
        style,
      ]}
    >
      <View
        style={[
          {
            backgroundColor: pageTheme.toolbarFill,
            borderColor: pageTheme.toolbarBorder,
            borderWidth: controls.toolbarOutlineWidth,
            borderRadius: controls.toolbarRadius,
            overflow: 'hidden',
          },
          contentStyle,
        ]}
      >
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hiddenRenderer: { position: 'absolute', width: 1, height: 1, opacity: 0, top: 0, left: 0 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20 },
  loadingDetail: { fontSize: 12, minHeight: 16 },
  barTrack: {
    height: controls.loadingBarHeight,
    borderRadius: controls.loadingBarHeight,
    overflow: 'hidden',
  },
  barFill: { height: '100%', borderRadius: controls.loadingBarHeight },
});
