/**
 * AI page settings — text size and font for the chat. Placeholder design:
 * reuses the reader drawer's row patterns; the user directs the visuals.
 */
import { forwardRef, useMemo, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { Check, ChevronDown, Minus, Plus } from 'lucide-react-native';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { IconButton } from '@/components/ui/icon-button';
import { Switch } from '@/components/ui/switch';
import { fontFamily, previewFontAssets, readerFonts } from '@/reader/fonts';
import { defaultReaderPreferences } from '@/reader/preferences';
import { getActiveFont, getActivePageTheme } from '@/ai/session';
import { pageThemes, type PageTheme } from '@/theme/colors';
import config from '@/theme/config.json';

const { minFontSize, maxFontSize } = config.ai;

export interface AiAppearance {
  fontSize: number;
  font: string;
  /** never reveal text past the reader's position (default on) */
  spoilerFree: boolean;
}

/** Defaults; the font follows the book until the reader picks one. */
export const defaultAiAppearance: AiAppearance = {
  fontSize: config.ai.fontSize,
  font: getActiveFont(config.ai.defaultFont),
  spoilerFree: true,
};

type SettingsProps = {
  value: AiAppearance;
  onChange: (patch: Partial<AiAppearance>) => void;
};

function Backdrop({ color, ...props }: BottomSheetBackdropProps & { color: string }) {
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

export const AiSettingsSheet = forwardRef<ComponentRef<typeof BottomSheetModal>, SettingsProps>(
  function AiSettingsSheet({ value, onChange }, ref) {
    // Match the AI page: the reader's current page theme.
    const theme: PageTheme = pageThemes[getActivePageTheme(defaultReaderPreferences.theme)];
    const { bottom } = useSafeAreaInsets();
    const [fontsReady] = useFonts(previewFontAssets);
    const activeFont = useMemo(() => readerFonts.find((font) => font.id === value.font), [value.font]);
    const backdropColor = theme.backdrop;

    return (
      <BottomSheetModal
        ref={ref}
        snapPoints={[config.readerControls.drawerHeight]}
        enableDynamicSizing={false}
        enablePanDownToClose
        backgroundStyle={[styles.sheet, { backgroundColor: theme.background, borderColor: theme.border }]}
        backdropComponent={(props) => <Backdrop {...props} color={backdropColor} />}
        handleIndicatorStyle={{ backgroundColor: theme.inkDimmed }}
      >
        <BottomSheetScrollView contentContainerStyle={[styles.content, { paddingBottom: bottom + 16 }]}>
          <Text style={[styles.title, { color: theme.ink }]}>AI settings</Text>

          <View style={styles.row}>
            <Text style={{ color: theme.ink, flexShrink: 1 }}>Spoiler-free</Text>
            <Switch accessibilityLabel="Spoiler-free" checked={value.spoilerFree}
              onCheckedChange={(spoilerFree) => onChange({ spoilerFree })}
              palette={{ on: theme.ink, off: theme.switchOff, thumb: theme.background }}
              metrics={config.readerControls.switch} />
          </View>

          <View style={styles.row}>
            <Text style={{ color: theme.ink }}>Text size</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <IconButton icon={Minus} label="Decrease text size" color={theme.ink} pressedColor={theme.pressed}
                disabled={value.fontSize <= minFontSize} onPress={() => onChange({ fontSize: value.fontSize - 1 })} />
              <Text style={{ minWidth: 26, textAlign: 'center', color: theme.ink, fontVariant: ['tabular-nums'] }}>
                {value.fontSize}
              </Text>
              <IconButton icon={Plus} label="Increase text size" color={theme.ink} pressedColor={theme.pressed}
                disabled={value.fontSize >= maxFontSize} onPress={() => onChange({ fontSize: value.fontSize + 1 })} />
            </View>
          </View>

          <View style={styles.row}>
            <Text style={{ color: theme.ink }}>Font</Text>
            <DropdownMenu style={{ flexShrink: 1 }}>
              <DropdownMenuTrigger
                accessibilityLabel={`Font: ${activeFont?.label ?? value.font}`}
                style={({ pressed }) => [styles.fontRow, { backgroundColor: pressed ? theme.pressed : theme.background }]}
              >
                <Text numberOfLines={1} style={[styles.fontName, { color: theme.ink, fontFamily: fontsReady ? fontFamily(value.font) : undefined }]}>
                  {activeFont?.label ?? value.font}
                </Text>
                <ChevronDown color={theme.ink} size={18} />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side="top"
                sideOffset={4}
                align="end"
                style={{ minWidth: 200, backgroundColor: theme.background, borderColor: theme.border }}
              >
                {readerFonts.map((font) => {
                  const selected = font.id === value.font;
                  return (
                    <DropdownMenuItem
                      key={font.id}
                      unstyled
                      textValue={font.label}
                      accessibilityState={{ selected }}
                      onPress={() => onChange({ font: font.id })}
                      style={({ pressed }) => [styles.fontRow, { backgroundColor: pressed ? theme.pressed : theme.background }]}
                    >
                      <Text style={[styles.fontName, { color: theme.ink, fontFamily: fontsReady ? fontFamily(font.id) : undefined }]} numberOfLines={1}>
                        {font.label}
                      </Text>
                      {selected && <Check color={theme.ink} size={18} />}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          </View>
        </BottomSheetScrollView>
      </BottomSheetModal>
    );
  },
);

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: config.readerControls.drawerCornerRadius,
    borderTopRightRadius: config.readerControls.drawerCornerRadius,
    borderWidth: StyleSheet.hairlineWidth,
  },
  content: { paddingHorizontal: 16, gap: 16 },
  title: { fontSize: 18, fontWeight: '600' },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  fontRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 8, borderRadius: 8 },
  fontName: { flexShrink: 1 },
});
