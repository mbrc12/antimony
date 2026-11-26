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
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, List, Settings2 } from 'lucide-react-native';
import { IconButton } from '@/components/ui/icon-button';
import { ReaderContentsSheet } from '@/components/reader-contents-sheet';
import { ReaderSettingsSheet } from '@/components/reader-settings-sheet';
import { useSampleBook } from '@/reader/use-sample-book';
import { contentsEntries, spineChapters, type ContentsEntry } from '@/reader/chapters';
import { bodyMatterIndex, chapterBody } from '@/reader/content';
import { ReaderHtml, type ReaderHtmlMessage } from '@/reader/reader-html';
import { defaultReaderPreferences } from '@/reader/preferences';
import type { ReadingProgress } from '@/reader/reading-runtime';
import type { BookMeta } from '@/epub/types';
import { pageThemes, type PageTheme } from '@/theme/colors';

/** Chrome fade duration (ms) — placeholder, tune freely. */
const CHROME_FADE_MS = 180;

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

  return (
    <View className="flex-1 bg-background">
      {/* The reader owns every horizontal touch (page turns). The native
          swipe-to-pop gesture must not steal them. */}
      <Stack.Screen options={{ gestureEnabled: false }} />
      {phase.status === 'loading' && <Text className="text-foreground p-4">{phase.note}</Text>}
      {phase.status === 'error' && (
        <Text className="text-destructive p-4">failed: {phase.message}</Text>
      )}
      {phase.status === 'ready' && (
        <ReaderScreen meta={phase.meta} files={phase.files} />
      )}
    </View>
  );
}

// ─────────────────────────────────────────────── state + wiring

function ReaderScreen({
  meta,
  files,
}: {
  meta: BookMeta;
  files: Record<string, Uint8Array>;
}) {
  // ── reader state (the settings drawer controls these) ──
  const [chromeVisible, setChromeVisible] = useState(true);
  const [progress, setProgress] = useState<ReadingProgress | null>(null);
  const [preferences, setPreferences] = useState(defaultReaderPreferences);
  const [chapterIndex, setChapterIndex] = useState(() => bodyMatterIndex(meta));
  // 'end' when the reader arrives from the next chapter (backwards)
  const [startAt, setStartAt] = useState<'start' | 'end'>('start');
  const settingsRef = useRef<ComponentRef<typeof ReaderSettingsSheet>>(null);
  const contentsRef = useRef<ComponentRef<typeof ReaderContentsSheet>>(null);
  const pageTheme = pageThemes[preferences.theme];

  const chapters = useMemo(() => spineChapters(meta, files), [meta, files]);
  const contents = useMemo(() => contentsEntries(meta, chapters), [meta, chapters]);
  const chapterPosition = chapters.findIndex((chapter) => chapter.index === chapterIndex);

  const chapter = useMemo(
    () => chapterBody({ meta, files, spineIndex: chapterIndex }),
    [meta, files, chapterIndex],
  );

  /** Move to a neighbouring chapter; -1 arrives on its last page. */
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

  const onMessage = (message: ReaderHtmlMessage): void => {
    // center tap: hide/show the bar CONTENTS (slots stay reserved)
    if (message.type === 'toggle') setChromeVisible((v) => !v);
    if (message.type === 'progress') setProgress(message.progress);
    if (message.type === 'chapter') moveChapter(message.direction);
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
          bodyHtml={chapter.bodyHtml}
          language={meta.languages[0]}
          startAt={startAt}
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
