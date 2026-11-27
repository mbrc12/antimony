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
import { buildChapterDigest } from '@/ai/digest';
import { loadReadingPosition, saveReadingPosition } from '@/library';
import { calculateBookProgress, normalizeReadingPosition, type ReadingPosition } from '@/library/reading-progress';
import { aiBookId, setActivePageTheme, setAiBook, setPendingContext, setReadingProgressMark, takePendingJump } from '@/ai/session';
import { contentsEntries, spineChapters, type ContentsEntry } from '@/reader/chapters';
import { bodyMatterIndex, chapterText, inlineChapterImages, type ReadEntry } from '@/reader/content';
import { resolvePath } from '@/epub/parse';
import { ReaderHtml, type ReaderHtmlMessage } from '@/reader/reader-html';
import { defaultReaderPreferences } from '@/reader/preferences';
import type { ReadingProgress } from '@/reader/reading-runtime';
import type { BookMeta } from '@/epub/types';
import { pageThemes, type PageTheme } from '@/theme/colors';
import { useAppSettings } from '@/theme/app-settings';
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
          texts={phase.texts}
          initial={phase.initial}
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
        <View style={[styles.barFill, { width: `${percent * 100}%`, backgroundColor: pageTheme.ink }]} />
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
  texts,
  initial,
  readImage,
  cover: _cover,
}: {
  bookId?: string;
  savedPosition: ReadingPosition | null;
  meta: BookMeta;
  files: Record<string, Uint8Array>;
  texts: Map<number, string>;
  /** opening chapter, already prepared; absent when state predates it */
  initial?: { index: number; body: string };
  readImage: ReadEntry;
  cover: Parameters<typeof BookCover>[0]['cover'];
}) {
  // ── reader state (the settings drawer controls these) ──
  const { disableAi } = useAppSettings();
  const showError = useErrorDialog();
  const saveErrorShown = useRef(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [progress, setProgress] = useState<ReadingProgress | null>(null);
  const [preferences, setPreferences] = useState(defaultReaderPreferences);
  const [chapterIndex, setChapterIndex] = useState(
    () => (savedPosition && texts.has(savedPosition.chapterIndex) ? savedPosition.chapterIndex : initial?.index ?? bodyMatterIndex(meta)),
  );
  // 'end' when the reader arrives from the next chapter (backwards)
  const [startAt, setStartAt] = useState<'start' | 'end'>('start');
  // In-chapter target of a link or contents entry
  const [anchor, setAnchor] = useState<string | undefined>(undefined);
  // Live selection from the WebView, for the "Ask AI" context action.
  const [aiSelection, setAiSelection] = useState<{
    text: string; charStart: number; charEnd: number;
    rect: { left: number; top: number; width: number; height: number };
  } | null>(null);
  const locationRef = useRef({ charOffset: 0, fraction: 0 });
  const webViewFrame = useRef({ x: 0, y: 0 });
  const [anchorJump, setAnchorJump] = useState(0);
  // AI position link: chapter + digest offset to open
  const [offsetJump, setOffsetJump] = useState<{ offset: number; bump: number }>(() =>
    savedPosition && texts.has(savedPosition.chapterIndex)
      ? { offset: savedPosition.charOffset, bump: 1 }
      : { offset: 0, bump: 0 },
  );
  const settingsRef = useRef<ComponentRef<typeof ReaderSettingsSheet>>(null);
  const contentsRef = useRef<ComponentRef<typeof ReaderContentsSheet>>(null);
  const pageTheme = pageThemes[preferences.theme];
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();

  // The AI page is a separate route; it reads the loaded book from here.
  useEffect(() => {
    setAiBook({ meta, files, texts, readImage });
  }, [meta, files, texts, readImage]);

  // The AI route matches the book's current page theme and font.
  useEffect(() => {
    setActivePageTheme(preferences.theme, preferences.font);
  }, [preferences.theme, preferences.font]);

  // A position link tapped in the AI chat jumps back into the book.
  useFocusEffect(
    useCallback(() => {
      const target = takePendingJump();
      if (!target) return;
      setStartAt('start');
      if (target.chapterIndex !== chapterIndex) {
        setProgress(null);
        setChapterIndex(target.chapterIndex);
      }
      setOffsetJump((previous) => ({ offset: target.charOffset, bump: previous.bump + 1 }));
    }, [chapterIndex]),
  );

  const chapters = useMemo(() => spineChapters(meta, files), [meta, files]);
  const chapterLengths = useMemo(() => {
    const readable = new Set(chapters.map((chapter) => chapter.index));
    return meta.spine.map((_, index) => {
      if (!readable.has(index)) return 0;
      const bodyHtml = texts.get(index);
      if (bodyHtml === undefined) return null;
      return buildChapterDigest({ bodyHtml, meta, spineIndex: index, files }).text.length;
    });
  }, [meta, files, texts, chapters]);
  const contents = useMemo(() => contentsEntries(meta, chapters), [meta, chapters]);
  const chapterPosition = chapters.findIndex((chapter) => chapter.index === chapterIndex);

  // Prepared text is warmed at load; image data URLs are built once per
  // chapter and reused, and neighbours are built ahead of a turn.
  const inlined = useRef(new Map<number, string>(
    initial ? [[initial.index, initial.body]] : [],
  ));
  const chapter = useMemo(() => {
    const cached = inlined.current.get(chapterIndex);
    if (cached) return cached;
    const text = texts.get(chapterIndex)
      ?? chapterText({ meta, files, spineIndex: chapterIndex }).bodyHtml;
    const body = inlineChapterImages({ text, meta, files, readImage, spineIndex: chapterIndex });
    inlined.current.set(chapterIndex, body);
    return body;
  }, [meta, files, readImage, texts, chapterIndex]);

  // Build the chapters either side of the current one while the reader is
  // idle, so a chapter turn does not pay for its HTML.
  useEffect(() => {
    const timer = setTimeout(() => {
      const neighbours = [chapters[chapterPosition + 1], chapters[chapterPosition - 1]];
      for (const neighbour of neighbours) {
        if (!neighbour || inlined.current.has(neighbour.index)) continue;
        const text = texts.get(neighbour.index);
        if (!text) continue;
        try {
          inlined.current.set(neighbour.index, inlineChapterImages({
            text, meta, files, readImage, spineIndex: neighbour.index,
          }));
        } catch {
          // A chapter that cannot be prepared loads on demand instead.
        }
      }
      const keep = new Set<number | undefined>([chapterIndex, ...neighbours.map((n) => n?.index)]);
      for (const key of [...inlined.current.keys()]) {
        if (!keep.has(key)) inlined.current.delete(key);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [chapters, chapterPosition, chapterIndex, meta, files, readImage, texts]);

  /** Move to a neighbouring chapter: backwards opens on its last page. */
  const moveChapter = (direction: 1 | -1): void => {
    const target = chapters[chapterPosition + direction];
    if (!target) return;
    setProgress(null);
    setStartAt(direction === -1 ? 'end' : 'start');
    setChapterIndex(target.index);
  };

  const openChapter = (entry: ContentsEntry): void => {
    contentsRef.current?.dismiss();
    setProgress(null);
    setStartAt('start');
    setChapterIndex(entry.index);
  };

  /**
   * Links inside the book. External URLs leave the app; internal targets are
   * resolved against the current chapter, then routed or scrolled to.
   */
  const followLink = (href: string): void => {
    if (/^(https?:|mailto:|tel:)/i.test(href)) {
      Linking.openURL(href).catch((error: unknown) => {
        showError({ title: 'Could not open the link', message: `Try again or open the link in another app.\n\n${errorDetail(error)}` });
      });
      return;
    }
    const hash = href.indexOf('#');
    const pathPart = hash === -1 ? href : href.slice(0, hash);
    const fragment = hash === -1 ? '' : decodeURIComponent(href.slice(hash + 1));
    if (!pathPart && fragment) {
      setAnchor(fragment);
      setAnchorJump((jump) => jump + 1);
      return;
    }
    const current = meta.spine[chapterIndex];
    const base = current && current.path.includes('/')
      ? current.path.slice(0, current.path.lastIndexOf('/'))
      : '';
    const targetPath = pathPart ? resolvePath(base, pathPart) : current?.path;
    const chapter = chapters.find((candidate) => candidate.path === targetPath);
    if (!chapter) return;
    setProgress(null);
    setStartAt('start');
    setAnchor(fragment || undefined);
    if (chapter.index === chapterIndex) setAnchorJump((jump) => jump + 1);
    else setChapterIndex(chapter.index);
  };

  const onMessage = (message: ReaderHtmlMessage): void => {
    // center tap: hide/show the bar CONTENTS (slots stay reserved)
    if (message.type === 'toggle') setChromeVisible((v) => !v);
    if (message.type === 'progress') setProgress(message.progress);
    if (message.type === 'chapter') moveChapter(message.direction);
    if (message.type === 'link') followLink(message.href);
    if (message.type === 'selection') {
      setAiSelection(
        message.text && message.rect
          ? { text: message.text, charStart: message.charStart, charEnd: message.charEnd, rect: message.rect }
          : null,
      );
    }
    if (message.type === 'location') {
      locationRef.current = { charOffset: message.charOffset, fraction: message.fraction };
      const position = normalizeReadingPosition({ chapterIndex, charOffset: message.charOffset }, meta.spine.length, chapterLengths[chapterIndex] ?? undefined);
      if (bookId && position) {
        void saveReadingPosition(bookId, position, calculateBookProgress(position, chapterLengths))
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
        chapterIndex,
        chapterLimit: chapterIndex,
        // The spoiler edge is the last character the reader can see.
        charOffset: message.visibleEnd ?? message.charOffset,
      });
    }
  };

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
        <ReaderHtml
          bodyHtml={chapter}
          language={meta.languages[0]}
          startAt={startAt}
          anchor={anchor}
          anchorJump={anchorJump}
          charOffset={offsetJump.offset}
          offsetJump={offsetJump.bump}
          preferences={preferences}
          onMessage={onMessage}
        />
      </View>

      {!disableAi && aiSelection && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ask AI about the selection"
          onPress={() => {
            setAiSelection(null);
            setPendingContext({
              source: 'selection',
              chapterIndex,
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
            chapterIndex,
            charOffset: locationRef.current.charOffset,
            fraction: locationRef.current.fraction,
          });
          router.push('/ai');
        }}
      />

      <ReaderSettingsSheet
        ref={settingsRef}
        value={preferences}
        onChange={(patch) => setPreferences((previous) => ({ ...previous, ...patch }))}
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
