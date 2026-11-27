import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookOpen, ChartNoAxesColumn, Check, ChevronDown, Plus, Settings } from 'lucide-react-native';
import { useUniwind } from 'uniwind';
import { BookCover } from '@/components/book-cover';
import { Icon } from '@/components/ui/icon';
import { IconButton } from '@/components/ui/icon-button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import type { BookCover as CoverData } from '@/reader/cover';
import { pageThemes } from '@/theme/colors';
import config from '@/theme/config.json';

/** A library entry ready to display; the caller owns loading and persistence. */
export type LibraryHomeBook = {
  id: string;
  title: string;
  author?: string;
  cover?: CoverData;
  percent?: number | null;
};

export type AppMode = 'light' | 'dark' | 'system';

export type LibraryHomeProps = {
  books: LibraryHomeBook[];
  onAddBook: () => void;
  onOpenBook: (book: LibraryHomeBook) => void;
  appMode?: AppMode;
  onAppModeChange?: (mode: AppMode) => void;
  disableAI?: boolean;
  onDisableAIChange?: (disabled: boolean) => void;
  loading?: boolean;
  error?: string | null;
};

type HomeTab = 'library' | 'statistics' | 'settings';
const coverRadius = config.readerControls.coverRadius;
const horizontalPadding = 20;
const gridGap = 16;
const columnCount = 3;

export function LibraryHome({
  books,
  onAddBook,
  onOpenBook,
  appMode = 'system',
  onAppModeChange,
  disableAI = false,
  onDisableAIChange,
  loading = false,
  error,
}: LibraryHomeProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<HomeTab>('library');
  const { theme: appTheme } = useUniwind();
  const coverWidth = Math.max(
    1,
    (width - horizontalPadding * 2 - gridGap * (columnCount - 1)) / columnCount,
  );
  const coverHeight = coverWidth * 1.5;
  const activeTitle = {
    library: 'Library',
    statistics: 'Statistics',
    settings: 'Settings',
  }[tab];
  const settingsTheme = pageThemes[appTheme === 'dark' ? 'paper-dark' : 'paper-light'];
  const palette = settingsTheme;
  const placeholderColor = palette.switchOff;

  return (
    <View className="bg-background flex-1">
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <View style={styles.headerRow}>
          <Text accessibilityRole="header" className="text-foreground" style={styles.headerTitle}>{activeTitle}</Text>
          {tab === 'library' && (
            <View style={[styles.addButton, { backgroundColor: palette.toolbarFill, borderColor: palette.toolbarBorder }]}>
              <IconButton icon={Plus} label="Add book" onPress={onAddBook} color={palette.ink}
                pressedColor={palette.pressed} feedbackRadius={22} strokeWidth={config.readerControls.toolbarIconStrokeWidth} />
            </View>
          )}
        </View>
      </View>

      {tab === 'library' ? (
        <ScrollView
          className="flex-1"
          contentContainerStyle={[styles.libraryContent, { paddingBottom: insets.bottom + 24 }]}
          showsVerticalScrollIndicator={false}
        >
          {loading && (
            <View style={styles.statusRow} accessibilityRole="progressbar">
              <ActivityIndicator />
              <Text className="text-muted-foreground text-sm">Loading your library…</Text>
            </View>
          )}
          {!!error && (
            <View className="border-destructive rounded-lg border p-3" accessibilityRole="alert">
              <Text className="text-destructive text-sm">{error}</Text>
            </View>
          )}
          {!loading && !error && books.length === 0 ? (
            <View style={styles.emptyState}>
              <Text variant="h4" className="text-foreground text-center">Your library is empty</Text>
              <Text className="text-muted-foreground mt-2 text-center text-sm">
                Add an EPUB to see it here.
              </Text>
            </View>
          ) : (
            <View style={styles.grid}>
              {books.map((book) => (
                <Pressable
                  key={book.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${book.title}${book.author ? ` by ${book.author}` : ''}`}
                  onPress={() => onOpenBook(book)}
                  style={({ pressed }) => [{ width: coverWidth }, pressed && styles.bookPressed]}
                >
                  <View style={[styles.coverFrame, { width: coverWidth, height: coverHeight }]}>
                    <BookCover
                      cover={book.cover}
                      width={coverWidth}
                      height={coverHeight}
                      placeholderColor={placeholderColor}
                      radius={coverRadius}
                    />
                    {!book.cover && (
                      <View style={styles.fallbackTitle}>
                        <Text numberOfLines={5} style={{ color: palette.ink, textAlign: 'center' }}>{book.title}</Text>
                      </View>
                    )}
                  </View>
                  <Text numberOfLines={2} className="text-foreground mt-2 text-sm font-medium">
                    {book.title}
                  </Text>
                  <Text className="text-muted-foreground mt-1 text-xs">
                    {book.percent == null ? 'Progress unavailable' : `${Math.round(book.percent)}% read`}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>
      ) : tab === 'statistics' ? (
        <View style={styles.unavailable}>
          <Text className="text-muted-foreground text-center text-sm">
            Reading statistics are not available yet.
          </Text>
        </View>
      ) : (
        <ScrollView
          className="flex-1"
          contentContainerStyle={[styles.settingsContent, { paddingBottom: insets.bottom + 24 }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.settingRow}>
              <Text style={{ color: settingsTheme.ink }}>App appearance</Text>
              <DropdownMenu>
                <DropdownMenuTrigger accessibilityLabel={`App appearance: ${appMode}`} style={styles.dropdownRow}>
                  <Text style={{ color: settingsTheme.ink }}>{appMode === 'system' ? 'System' : appMode === 'light' ? 'Light' : 'Dark'}</Text>
                  <Icon as={ChevronDown} color={settingsTheme.ink} size={18} />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="bottom" sideOffset={4} align="end"
                  style={{ minWidth: config.readerControls.fontMenuMinWidth, backgroundColor: settingsTheme.background, borderColor: settingsTheme.border }}>
                  {(['light', 'dark', 'system'] as const).map((mode) => (
                    <DropdownMenuItem key={mode} unstyled textValue={mode} accessibilityState={{ selected: appMode === mode }}
                      onPress={() => onAppModeChange?.(mode)} style={styles.dropdownRow}>
                      <Text style={{ color: settingsTheme.ink }}>{mode === 'system' ? 'System' : mode === 'light' ? 'Light' : 'Dark'}</Text>
                      {appMode === mode && <Icon as={Check} color={settingsTheme.ink} size={18} />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
          </View>
          <View style={styles.settingRow}>
              <Text style={{ color: settingsTheme.ink }}>Disable AI</Text>
              <Switch accessibilityLabel="Disable AI" checked={disableAI} onCheckedChange={(value) => onDisableAIChange?.(value)}
                palette={{ on: settingsTheme.ink, off: settingsTheme.switchOff, thumb: settingsTheme.switchThumb }}
                metrics={config.readerControls.switch} />
          </View>
        </ScrollView>
      )}

      <View
        className="border-border bg-background"
        style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, 10) }]}
        accessibilityRole="tablist"
      >
        <TabButton label="Library" icon={BookOpen} active={tab === 'library'} onPress={() => setTab('library')} />
        <TabButton label="Statistics" icon={ChartNoAxesColumn} active={tab === 'statistics'} onPress={() => setTab('statistics')} />
        <TabButton label="Settings" icon={Settings} active={tab === 'settings'} onPress={() => setTab('settings')} />
      </View>
    </View>
  );
}

function TabButton({
  label,
  icon,
  active,
  onPress,
}: {
  label: string;
  icon: typeof BookOpen;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
    >
      <Icon
        as={icon}
        size={20}
        className={active ? 'text-foreground' : 'text-muted-foreground'}
      />
      <Text className={`text-xs ${active ? 'text-foreground font-medium' : 'text-muted-foreground'}`}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: horizontalPadding,
    paddingBottom: 12,
  },
  headerRow: {
    minHeight: config.home.headerRowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitle: { fontSize: config.home.headerFontSize, lineHeight: config.home.headerLineHeight, fontWeight: '600' },
  addButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: config.readerControls.toolbarOutlineWidth,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackTitle: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', padding: 8 },
  libraryContent: { paddingHorizontal: horizontalPadding, paddingTop: 12 },
  settingsContent: { paddingHorizontal: horizontalPadding, paddingTop: 12, gap: 16 },
  settingRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
  dropdownRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 8, borderRadius: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: gridGap, rowGap: 24 },
  bookPressed: { opacity: 0.75 },
  coverFrame: { overflow: 'hidden', borderRadius: coverRadius },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  emptyState: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48 },
  unavailable: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  tabBar: {
    minHeight: 64,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 48 },
  tabPressed: { opacity: 0.7 },
});
