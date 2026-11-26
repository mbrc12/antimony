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
 *   - left/right thirds page-turn
 *   - every visual value below is a placeholder, user-directed
 *
 * Section map:
 *   Reader()          — book loading (sample book for now)
 *   ReaderScreen()   — state + wiring only
 *   ReaderHeader()   — header band  ← design here
 *   ReaderFooter()   — footer band ← design here
 */
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, Settings2 } from 'lucide-react-native';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { useSampleBook } from '@/reader/use-sample-book';
import { bodyMatterIndex, chapterBody } from '@/reader/content';
import { ReaderHtml, type ReaderHtmlHandle, type ReaderHtmlMessage } from '@/reader/reader-html';
import { DEFAULT_TYPOGRAPHY, readerCss } from '@/reader/theme-css';
import type { BookMeta } from '@/epub/types';
import type { RawImageReport } from '@/images/import';
import { pageThemes, type PageThemeName } from '@/theme/colors';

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
import { ReaderSettingsSheet } from '@/components/reader-settings-sheet';

export default function Reader() {
  const { phase } = useSampleBook();

  return (
    <View className="flex-1 bg-background">
      {phase.status === 'loading' && <Text className="text-foreground p-4">{phase.note}</Text>}
      {phase.status === 'error' && (
        <Text className="text-destructive p-4">failed: {phase.message}</Text>
      )}
      {phase.status === 'ready' && (
        <ReaderScreen meta={phase.meta} images={phase.images} files={phase.files} />
      )}
    </View>
  );
}

// ─────────────────────────────────────────────── state + wiring

function ReaderScreen({
  meta,
  images,
  files,
}: {
  meta: BookMeta;
  images: RawImageReport;
  files: Record<string, Uint8Array>;
}) {
  // ── reader state (the settings drawer controls these) ──
  const [chromeVisible, setChromeVisible] = useState(true);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [fontSize, setFontSize] = useState(DEFAULT_TYPOGRAPHY.fontPx);
  const [pageThemeName, setPageThemeName] = useState<PageThemeName>('paper-light');
  const [justify, setJustify] = useState(false);
  const [hyphenate, setHyphenate] = useState(false);

  const pageTheme = pageThemes[pageThemeName];
  const htmlRef = useRef<ReaderHtmlHandle>(null);
  const settingsRef = useRef<ComponentRef<typeof ReaderSettingsSheet>>(null);

  // ── content: the bodymatter chapter, prepared + styled (initial values
  //    baked in; later changes go through the bridge, not a reload) ──
  const spineIndex = useMemo(() => bodyMatterIndex(meta), [meta]);
  const chapter = useMemo(
    () => chapterBody({ meta, files, images, spineIndex }),
    [meta, files, images, spineIndex],
  );
  const initialCss = useMemo(
    () => readerCss(pageTheme, { ...DEFAULT_TYPOGRAPHY, fontPx: fontSize }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately only initial
    [],
  );

  // push live changes into the WebView without rebuilding its document
  useEffect(() => {
    htmlRef.current?.setFontSize(fontSize);
  }, [fontSize]);
  useEffect(() => {
    htmlRef.current?.setPageTheme(pageTheme);
  }, [pageThemeName]); // eslint-disable-line react-hooks/exhaustive-deps

  const onMessage = (message: ReaderHtmlMessage): void => {
    // center tap: hide/show the bar CONTENTS (slots stay reserved)
    if (message.type === 'toggle') setChromeVisible((v) => !v);
    if (message.type === 'ready' || message.type === 'progress') {
      setPage(message.page);
      setPages(message.pages);
    }
  };

  return (
    <View className="flex-1" style={{ backgroundColor: pageTheme.background }}>
      {/* header: solid bar, space reserved at the top */}
      <ReaderHeader
        visible={chromeVisible}
        title={meta.titles.find((t) => t.type === 'main')?.value ?? 'Untitled'}
        pageTheme={pageTheme}
        onBack={() => router.navigate('/gallery')}
        onSettings={() => settingsRef.current?.present()}
      />

      {/* reading area — fixed viewport between the two bars */}
      <View style={{ flex: 1 }}>
        <ReaderHtml
          ref={htmlRef}
          bodyHtml={chapter.bodyHtml}
          css={initialCss}
          baseUrl={images.cacheDir}
          onMessage={onMessage}
        />
      </View>

      {/* footer: solid bar, space reserved at the bottom (always on) */}
      <ReaderFooter visible={chromeVisible} page={page} pages={pages} pageTheme={pageTheme} />

      <ReaderSettingsSheet
        ref={settingsRef}
        dark={pageTheme.dark}
        fontSize={fontSize}
        onFontSizeChange={setFontSize}
        pageTheme={pageThemeName}
        onPageThemeChange={setPageThemeName}
        justify={justify}
        onJustifyChange={setJustify}
        hyphenate={hyphenate}
        onHyphenateChange={setHyphenate}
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
  onSettings,
}: {
  /** contents shown; the slot (and its size) is always reserved */
  visible: boolean;
  title: string;
  pageTheme: (typeof pageThemes)[PageThemeName];
  onBack: () => void;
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
        <Button variant="ghost" size="icon" onPress={onBack}>
          <Icon as={ChevronLeft} color={pageTheme.ink} />
        </Button>

        {/* middle text */}
        <Text
          numberOfLines={1}
          className="flex-1 text-center text-base"
          style={{ color: pageTheme.ink }}
        >
          {title}
        </Text>

        {/* settings — borderless, one icon */}
        <Button variant="ghost" size="icon" onPress={onSettings}>
          <Icon as={Settings2} color={pageTheme.ink} />
        </Button>
      </FadeContents>
      <Animated.View style={[StyleSheet.absoluteFill, border]} pointerEvents="none" />
    </View>
  );
}

// ─────────────────────────────────────────────── footer bar ← design here

function ReaderFooter({
  visible,
  page,
  pages,
  pageTheme,
}: {
  /** contents shown; the slot (and its size) is always reserved */
  visible: boolean;
  page: number;
  pages: number;
  pageTheme: (typeof pageThemes)[PageThemeName];
}) {
  const insets = useSafeAreaInsets();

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
          page {page} / {pages} · {pages > 0 ? Math.round((page / pages) * 100) : 0}%
        </Text>
      </FadeContents>
      <Animated.View style={[StyleSheet.absoluteFill, border]} pointerEvents="none" />
    </View>
  );
}
