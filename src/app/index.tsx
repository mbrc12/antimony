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
import { StyleSheet, Text, View, useWindowDimensions, Linking, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { BlurTargetView, BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, List, Settings2, Sparkles } from 'lucide-react-native';
import { IconButton } from '@/components/ui/icon-button';
import { BookCover } from '@/components/book-cover';
import { ReaderContentsSheet } from '@/components/reader-contents-sheet';
import { ReaderSettingsSheet } from '@/components/reader-settings-sheet';
import { useSampleBook } from '@/reader/use-sample-book';
import { contentsEntries, spineChapters, type ContentsEntry } from '@/reader/chapters';
import { bodyMatterIndex, chapterText, inlineChapterImages, type ReadEntry } from '@/reader/content';
import { resolvePath } from '@/epub/parse';
import { ReaderHtml, type ReaderHtmlMessage } from '@/reader/reader-html';
import { defaultReaderPreferences } from '@/reader/preferences';
import type { ReadingProgress } from '@/reader/reading-runtime';
import type { BookMeta } from '@/epub/types';
import { pageThemes, readerAccent, type PageTheme } from '@/theme/colors';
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
  const { phase } = useSampleBook();
  const pageTheme = pageThemes[defaultReaderPreferences.theme];

  return (
    <View className="flex-1" style={{ backgroundColor: pageTheme.background }}>
      {/* The reader owns every horizontal touch (page turns). The native
          swipe-to-pop gesture must not steal them. */}
      <Stack.Screen options={{ gestureEnabled: false }} />
      {phase.status === 'loading' && (
        <LoadingScreen progress={phase.progress} cover={phase.cover} pageTheme={pageTheme} />
      )}
      {phase.status === 'error' && (
        <Text className="text-destructive p-4">failed: {phase.message}</Text>
      )}
      {phase.status === 'ready' && (
        <ReaderScreen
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
        style={[styles.barTrack, { width: barWidth, backgroundColor: pageTheme.switchOff }]}
      >
        <View style={[styles.barFill, { width: `${percent * 100}%`, backgroundColor: readerAccent }]} />
      </View>
    </View>
  );
}

// ─────────────────────────────────────────────── state + wiring

function ReaderScreen({
  meta,
  files,
  texts,
  initial,
  readImage,
  cover: _cover,
}: {
  meta: BookMeta;
  files: Record<string, Uint8Array>;
  texts: Map<number, string>;
  /** opening chapter, already prepared; absent when state predates it */
  initial?: { index: number; body: string };
  readImage: ReadEntry;
  cover: Parameters<typeof BookCover>[0]['cover'];
}) {
  // ── reader state (the settings drawer controls these) ──
  const [chromeVisible, setChromeVisible] = useState(true);
  const [progress, setProgress] = useState<ReadingProgress | null>(null);
  const [preferences, setPreferences] = useState(defaultReaderPreferences);
  const [chapterIndex, setChapterIndex] = useState(
    () => initial?.index ?? bodyMatterIndex(meta),
  );
  // 'end' when the reader arrives from the next chapter (backwards)
  const [startAt, setStartAt] = useState<'start' | 'end'>('start');
  // In-chapter target of a link or contents entry
  const [anchor, setAnchor] = useState<string | undefined>(undefined);
  const [anchorJump, setAnchorJump] = useState(0);
  const settingsRef = useRef<ComponentRef<typeof ReaderSettingsSheet>>(null);
  const contentsRef = useRef<ComponentRef<typeof ReaderContentsSheet>>(null);
  const pageTheme = pageThemes[preferences.theme];
  const insets = useSafeAreaInsets();
  const blurTargetRef = useRef<ComponentRef<typeof View>>(null);

  const chapters = useMemo(() => spineChapters(meta, files), [meta, files]);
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
      Linking.openURL(href).catch(() => {});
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
  };

  return (
    <View className="flex-1" style={{ backgroundColor: pageTheme.background }}>
      <StatusBar style={pageTheme.dark ? 'light' : 'dark'} />
      {/* Paginated content can extend into the top safe area by a configured offset. */}
      <BlurTargetView ref={blurTargetRef} style={{
        flex: 1,
        paddingTop: Math.max(0, insets.top + (preferences.readingMode === 'paginated' ? config.reader.contentTopYOffset : 0)),
      }}>
        <ReaderHtml
          bodyHtml={chapter}
          language={meta.languages[0]}
          startAt={startAt}
          anchor={anchor}
          anchorJump={anchorJump}
          preferences={preferences}
          onMessage={onMessage}
        />
      </BlurTargetView>

      <ReaderToolbar
        visible={chromeVisible}
        progress={progress}
        top={insets.top}
        blurTarget={blurTargetRef}
        pageTheme={pageTheme}
        onBack={() => router.navigate('/gallery')}
        onContents={() => contentsRef.current?.present()}
        onSettings={() => settingsRef.current?.present()}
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
  blurTarget,
  pageTheme,
  onBack,
  onContents,
  onSettings,
}: {
  visible: boolean;
  progress: ReadingProgress | null;
  top: number;
  blurTarget: React.RefObject<ComponentRef<typeof View> | null>;
  pageTheme: PageTheme;
  onBack: () => void;
  onContents: () => void;
  onSettings: () => void;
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
          <ToolbarPill pageTheme={pageTheme} blurTarget={blurTarget}>
            <IconButton icon={ChevronLeft} label="Back" color={pageTheme.ink}
              pressedColor={pageTheme.pressed} feedbackRadius={0} size={buttonSize} strokeWidth={controls.toolbarIconStrokeWidth} onPress={onBack} />
          </ToolbarPill>
        </View>
        <View pointerEvents="none" style={{ position: 'absolute', left: sideWidth, right: sideWidth, alignItems: 'center' }}>
          <ToolbarPill pageTheme={pageTheme} blurTarget={blurTarget} style={{ maxWidth: '100%' }}
            contentStyle={{ paddingHorizontal: controls.toolbarProgressPadding, paddingVertical: 8 }}>
            <Text numberOfLines={1} className="text-center text-xs" style={{ color: pageTheme.ink }}>
              {label}
            </Text>
          </ToolbarPill>
        </View>
        <ToolbarPill pageTheme={pageTheme} blurTarget={blurTarget} style={{ position: 'absolute', right: 0 }}>
          <IconButton icon={Sparkles} label="AI" color={pageTheme.ink}
            pressedColor={pageTheme.pressed} feedbackRadius={0} size={buttonSize} strokeWidth={controls.toolbarIconStrokeWidth} disabled onPress={() => {}} />
        </ToolbarPill>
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
        <ToolbarPill pageTheme={pageTheme} blurTarget={blurTarget}>
          <IconButton icon={List} label="Contents" color={pageTheme.ink}
            pressedColor={pageTheme.pressed} feedbackRadius={0} size={buttonSize} strokeWidth={controls.toolbarIconStrokeWidth} onPress={onContents} />
        </ToolbarPill>
        <ToolbarPill pageTheme={pageTheme} blurTarget={blurTarget}>
          <IconButton icon={Settings2} label="Reader settings" color={pageTheme.ink}
            pressedColor={pageTheme.pressed} feedbackRadius={0} size={buttonSize} strokeWidth={controls.toolbarIconStrokeWidth} onPress={onSettings} />
        </ToolbarPill>
      </FadeContents>
    </>
  );
}

function ToolbarPill({ pageTheme, blurTarget, style, contentStyle, children }: {
  pageTheme: PageTheme;
  blurTarget: React.RefObject<ComponentRef<typeof View> | null>;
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
        borderColor: pageTheme.inkDimmed,
        borderWidth: controls.toolbarOutlineWidth,
        borderRadius: controls.toolbarRadius,
        overflow: 'hidden',
      }, contentStyle]}>
        <BlurView
          pointerEvents="none"
          blurTarget={blurTarget}
          blurMethod="dimezisBlurViewSdk31Plus"
          intensity={controls.toolbarBlurIntensity}
          tint={pageTheme.dark ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight'}
          style={StyleSheet.absoluteFill}
        >
          <View style={[StyleSheet.absoluteFill, { backgroundColor: pageTheme.toolbarFill }]} />
        </BlurView>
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
