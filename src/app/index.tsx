/**
 * ══════════════════════════════════════════════════════════════════════════
 * READER SCREEN — the design surface. (Route: "/" — the launch screen.)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Layout (user-directed):
 *   ┌──────────────────────────────────┐
 *   │ [←]      middle text      [⚙]     │  ← header: solid bar, space reserved
 *   │                                  │
 *   │          page content            │  ← ReaderHtml (WebView; tap zones)
 *   │                                  │
 *   ├──────────────────────────────────┤
 *   │        progress details          │  ← footer: solid bar, space reserved
 *   └──────────────────────────────────┘
 *
 *   - header and footer are IN FLOW (top/bottom): their space is always
 *     reserved, so the reading viewport never resizes and pagination never
 *     reflows. Center tap FADES the contents of both bars (and their
 *     hairlines) out/in — the reserved slots stay.
 *   - page turns follow the selected swipe direction in paginated mode
 *   - every visual value below is a placeholder, user-directed
 *
 * Section map:
 *   Reader()          — book loading (sample book for now)
 *   ReaderScreen()   — state + wiring only
 *   ReaderHeader()   — header band  ← design here
 *   ReaderFooter()   — footer band ← design here
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, View, useWindowDimensions, Linking } from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, List, Settings2 } from 'lucide-react-native';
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

/**
 * Bar contents wrapper: fades with `visible`, untouchable when hidden.
 * The surrounding bar keeps its slot and size in both states.
 */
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
    <Animated.View style={[style, animated]} pointerEvents={visible ? 'auto' : 'none'}>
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
      {/* header: solid bar, space reserved at the top */}
      <ReaderHeader
        visible={chromeVisible}
        title={meta.titles.find((t) => t.type === 'main')?.value ?? 'Untitled'}
        pageTheme={pageTheme}
        onBack={() => router.navigate('/gallery')}
        onContents={() => contentsRef.current?.present()}
        onSettings={() => settingsRef.current?.present()}
      />

      {/* reading area — fixed viewport between the two bars */}
      <View style={{ flex: 1 }}>
        <ReaderHtml
          bodyHtml={chapter}
          language={meta.languages[0]}
          startAt={startAt}
          anchor={anchor}
          anchorJump={anchorJump}
          preferences={preferences}
          onMessage={onMessage}
        />
      </View>

      {/* footer: solid bar, space reserved at the bottom (always on) */}
      <ReaderFooter visible={chromeVisible} progress={progress} pageTheme={pageTheme} />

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

// ─────────────────────────────────────────────── header bar ← design here

function ReaderHeader({
  visible,
  title,
  pageTheme,
  onBack,
  onContents,
  onSettings,
}: {
  /** contents shown; the slot (and its size) is always reserved */
  visible: boolean;
  title: string;
  pageTheme: PageTheme;
  onBack: () => void;
  onContents: () => void;
  onSettings: () => void;
}) {
  const insets = useSafeAreaInsets();

  // hairline fades with the contents; its 1px slot stays reserved
  const border = useAnimatedStyle(() => ({
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: withTiming(visible ? pageTheme.inkDimmed : 'rgba(0,0,0,0)', {
      duration: CHROME_FADE_MS,
    }),
  }));

  return (
    <View
      style={{
        // slot is always reserved; fill is page-colored in both states
        backgroundColor: pageTheme.background,
        paddingTop: insets.top,
        paddingHorizontal: 4,
        paddingVertical: 6,
      }}
    >
      <FadeContents visible={visible} style={{ flexDirection: 'row', alignItems: 'center' }}>
        {/* back — borderless, one icon */}
        <IconButton icon={ChevronLeft} label="Back" color={pageTheme.ink}
          pressedColor={pageTheme.pressed} onPress={onBack} />

        {/* middle text */}
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          className="flex-1 text-center text-base"
          style={{ color: pageTheme.ink }}
        >
          {title}
        </Text>

        {/* contents — borderless, one icon */}
        <IconButton icon={List} label="Contents" color={pageTheme.ink}
          pressedColor={pageTheme.pressed} onPress={onContents} />

        {/* settings — borderless, one icon */}
        <IconButton icon={Settings2} label="Reader settings" color={pageTheme.ink}
          pressedColor={pageTheme.pressed} onPress={onSettings} />
      </FadeContents>
      <Animated.View style={[StyleSheet.absoluteFill, border]} pointerEvents="none" />
    </View>
  );
}

// ─────────────────────────────────────────────── footer bar ← design here

function ReaderFooter({
  visible,
  progress,
  pageTheme,
}: {
  /** contents shown; the slot (and its size) is always reserved */
  visible: boolean;
  progress: ReadingProgress | null;
  pageTheme: PageTheme;
}) {
  const insets = useSafeAreaInsets();
  const label = progress?.mode === 'paginated'
    ? `page ${progress.page} / ${progress.pages} · ${Math.round((progress.page / progress.pages) * 100)}%`
    : progress ? `${Math.round(progress.fraction * 100)}%` : ' ';

  // hairline fades with the contents; its 1px slot stays reserved
  const border = useAnimatedStyle(() => ({
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: withTiming(visible ? pageTheme.inkDimmed : 'rgba(0,0,0,0)', {
      duration: CHROME_FADE_MS,
    }),
  }));

  return (
    <View
      style={{
        // slot is always reserved; fill is page-colored in both states
        backgroundColor: pageTheme.background,
        paddingBottom: insets.bottom,
        paddingVertical: 8,
      }}
    >
      <FadeContents visible={visible}>
        {/* progress details — placeholder until the user directs the content */}
        <Text className="text-center text-xs" style={{ color: pageTheme.inkDimmed }}>
          {label}
        </Text>
      </FadeContents>
      <Animated.View style={[StyleSheet.absoluteFill, border]} pointerEvents="none" />
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 28 },
  barTrack: { height: controls.loadingBarHeight, borderRadius: controls.loadingBarHeight, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: controls.loadingBarHeight },
});
