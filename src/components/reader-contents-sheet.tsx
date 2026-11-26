/**
 * Contents drawer — a fixed-height sheet with two tabs: Contents (the book's
 * TOC, flattened with nesting) and Bookmarks (empty for now).
 *
 * Presentational only: the reader owns the current chapter and passes the
 * flattened entries in. Every visual value is a placeholder, user-directed.
 */
import { forwardRef, useCallback, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ContentsEntry } from '@/reader/chapters';
import { pageThemes, readerAccent, type PageTheme } from '@/theme/colors';
import config from '@/theme/config.json';

const controls = config.readerControls;

const TABS = [
  { id: 'contents', label: 'Contents' },
  { id: 'bookmarks', label: 'Bookmarks' },
] as const;

type TabId = (typeof TABS)[number]['id'];

type ContentsProps = {
  entries: readonly ContentsEntry[];
  /** spine index currently shown */
  currentIndex: number;
  theme: PageTheme;
  onSelect(entry: ContentsEntry): void;
};

function ContentsBackdrop({ color, ...props }: BottomSheetBackdropProps & { color: string }) {
  return (
    <BottomSheetBackdrop
      {...props}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      pressBehavior="close"
      style={[props.style, { backgroundColor: color }]}
    />
  );
}

export const ReaderContentsSheet = forwardRef<
  ComponentRef<typeof BottomSheetModal>,
  ContentsProps
>(function ReaderContentsSheet({ entries, currentIndex, theme, onSelect }, ref) {
  const { bottom } = useSafeAreaInsets();
  const [tab, setTab] = useState<TabId>('contents');
  const backdropColor = theme.backdrop;
  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => <ContentsBackdrop {...props} color={backdropColor} />,
    [backdropColor],
  );

  return (
    <BottomSheetModal
      ref={ref}
      snapPoints={[controls.contentsDrawerHeight]}
      enableDynamicSizing={false}
      enablePanDownToClose
      backgroundStyle={[styles.sheet, { backgroundColor: theme.background, borderColor: theme.border }]}
      backdropComponent={renderBackdrop}
      handleIndicatorStyle={{ backgroundColor: theme.inkDimmed }}
    >
      <View style={[styles.tabs, { borderBottomColor: theme.border }]}>
        {TABS.map((item) => {
          const selected = item.id === tab;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setTab(item.id)}
              style={({ pressed }) => [styles.tab, {
                backgroundColor: pressed ? theme.pressed : 'transparent',
                borderBottomColor: selected ? readerAccent : 'transparent',
              }]}
            >
              <Text style={{ color: selected ? theme.ink : theme.inkDimmed }}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <BottomSheetScrollView contentContainerStyle={[styles.content, { paddingBottom: bottom + 16 }]}>
        {tab === 'contents'
          ? entries.map((entry, position) => {
              const current = entry.index === currentIndex;
              return (
                <Pressable
                  key={`${entry.index}-${position}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: current }}
                  accessibilityLabel={entry.label}
                  onPress={() => onSelect(entry)}
                  style={({ pressed }) => [styles.row, {
                    backgroundColor: pressed ? theme.pressed : 'transparent',
                    marginLeft: entry.depth * controls.contentsIndent,
                  }]}
                >
                  <Text
                    numberOfLines={2}
                    style={{ color: current ? readerAccent : theme.ink }}
                  >
                    {entry.label}
                  </Text>
                </Pressable>
              );
            })
          : (
            <Text style={[styles.empty, { color: theme.inkDimmed }]}>No bookmarks yet.</Text>
          )}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
});

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: controls.drawerCornerRadius,
    borderTopRightRadius: controls.drawerCornerRadius,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabs: { flexDirection: 'row', gap: 4, paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  tab: { paddingHorizontal: 8, paddingVertical: 12, borderBottomWidth: 2 },
  content: { paddingHorizontal: 8, paddingTop: 8 },
  row: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, borderRadius: 8 },
  empty: { textAlign: 'center', paddingVertical: 32 },
});
