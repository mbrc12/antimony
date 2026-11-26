/**
 * Reader settings drawer (@gorhom/bottom-sheet modal).
 *
 * Surface (user-directed): SOLID background + top border + rounded corners —
 * no blur on the drawer. Blur stays in use on the reader's header/footer
 * bands (see src/app/reader/index.tsx).
 *
 * The sheet is CONTROLLED: it holds no state of its own — the reader screen
 * owns the values and passes them in. `ReaderSettingsDemo` at the bottom is
 * a stateful wrapper for the gallery.
 *
 * All layout/sizing/visual values in here are placeholders — user-directed.
 */
import { forwardRef, useRef, useState, type ComponentRef } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
} from '@gorhom/bottom-sheet';
import type { BottomSheetBackdropProps } from '@gorhom/bottom-sheet';
import { Minus, Plus } from 'lucide-react-native';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import {
  pageThemes,
  uiThemes,
  type PageThemeName,
  type UiTheme,
} from '@/theme/colors';

/** Placeholder visual values — user-directed, tune freely. */
export const SHEET = {
  /** top corner rounding of the drawer */
  cornerRadius: 24,
};

/** Reader band blur values (used by src/app/reader/index.tsx). */
export const BLUR = {
  bandIntensity: 32,
};

// ─────────────────────────────────────────────── sheet background

/**
 * Solid sheet background — MODULE LEVEL, never inside a render: a new
 * component type per render would remount the sheet subtree on every
 * update (that was the "Maximum update depth exceeded" bug). Must be an
 * Animated.View because bottom-sheet passes an animated style.
 */
function SolidBackground({
  style,
  chrome,
}: {
  style?: StyleProp<ViewStyle>;
  chrome: UiTheme;
}) {
  return (
    <Animated.View
      style={[
        style,
        {
          backgroundColor: chrome.card,
          borderTopLeftRadius: SHEET.cornerRadius,
          borderTopRightRadius: SHEET.cornerRadius,
          borderTopWidth: 1,
          borderTopColor: chrome.border,
        },
      ]}
    />
  );
}

/** Standard dimmed backdrop: close on press, fade with the sheet. */
function Backdrop(props: BottomSheetBackdropProps) {
  return <BottomSheetBackdrop {...props} disappearsOnIndex={-1} pressBehavior="close" />;
}

// ─────────────────────────────────────────────── the sheet

export interface ReaderSettingsSheetProps {
  /** current app chrome theme (light/dark) */
  dark: boolean;
  fontSize: number;
  onFontSizeChange: (px: number) => void;
  pageTheme: PageThemeName;
  onPageThemeChange: (name: PageThemeName) => void;
  justify: boolean;
  onJustifyChange: (value: boolean) => void;
  hyphenate: boolean;
  onHyphenateChange: (value: boolean) => void;
}

export const ReaderSettingsSheet = forwardRef<
  ComponentRef<typeof BottomSheetModal>,
  ReaderSettingsSheetProps
>(function ReaderSettingsSheet(
  {
    dark,
    fontSize,
    onFontSizeChange,
    pageTheme,
    onPageThemeChange,
    justify,
    onJustifyChange,
    hyphenate,
    onHyphenateChange,
  },
  ref,
) {
  const chrome = dark ? uiThemes.dark : uiThemes.light;

  return (
    <BottomSheetModal
      ref={ref}
      snapPoints={['45%', '92%']}
      backgroundComponent={({ style }: { style?: StyleProp<ViewStyle> }) => (
        <SolidBackground style={style} chrome={chrome} />
      )}
      backdropComponent={Backdrop}
      handleIndicatorStyle={{ backgroundColor: chrome.mutedForeground }}
    >
      <BottomSheetScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 16 }}
      >
        <Text className="text-lg font-semibold" style={{ color: chrome.foreground }}>
          Reader settings
        </Text>
        <Separator />

        {/* typography — placeholder stepper */}
        <View className="flex-row items-center justify-between">
          <Label style={{ color: chrome.foreground }}>Text size</Label>
          <View className="flex-row items-center gap-3">
            <Button
              size="icon"
              variant="outline"
              onPress={() => onFontSizeChange(Math.max(12, fontSize - 1))}
            >
              <Icon as={Minus} className="size-4" />
            </Button>
            <Text className="w-8 text-center" style={{ color: chrome.foreground }}>
              {fontSize}
            </Text>
            <Button
              size="icon"
              variant="outline"
              onPress={() => onFontSizeChange(Math.min(24, fontSize + 1))}
            >
              <Icon as={Plus} className="size-4" />
            </Button>
          </View>
        </View>

        {/* page theme — swatch buttons from the color config */}
        <View className="gap-2">
          <Label style={{ color: chrome.foreground }}>Page theme</Label>
          <View className="flex-row flex-wrap gap-2">
            {(Object.keys(pageThemes) as PageThemeName[]).map((name) => {
              const t = pageThemes[name];
              const selected = name === pageTheme;
              return (
                <Button
                  key={name}
                  size="sm"
                  variant={selected ? 'default' : 'outline'}
                  onPress={() => onPageThemeChange(name)}
                >
                  <View
                    className="mr-2 h-4 w-4 rounded-full"
                    style={{ backgroundColor: t.background, borderWidth: 1, borderColor: t.ink }}
                  />
                  <Text>{name}</Text>
                </Button>
              );
            })}
          </View>
        </View>

        {/* toggles — not yet wired into the reader CSS */}
        <View className="flex-row items-center justify-between">
          <Label style={{ color: chrome.foreground }}>Justify text</Label>
          <Switch checked={justify} onCheckedChange={onJustifyChange} />
        </View>
        <View className="flex-row items-center justify-between">
          <Label style={{ color: chrome.foreground }}>Hyphenation</Label>
          <Switch checked={hyphenate} onCheckedChange={onHyphenateChange} />
        </View>

        <Separator />
        <Text className="text-xs" style={{ color: chrome.mutedForeground }}>
          placeholder content — snap points 45% / 92%, drag to expand, swipe down to dismiss
        </Text>
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
});

// ─────────────────────────────────────────────── gallery demo (stateful)

/** Gallery wrapper: owns demo state and a trigger button. */
export function ReaderSettingsDemo({ dark }: { dark: boolean }) {
  const sheetRef = useRef<ComponentRef<typeof BottomSheetModal>>(null);
  const [fontSize, setFontSize] = useState(17);
  const [pageTheme, setPageTheme] = useState<PageThemeName>('paper-light');
  const [justify, setJustify] = useState(false);
  const [hyphenate, setHyphenate] = useState(false);

  return (
    <>
      <Button onPress={() => sheetRef.current?.present()}>
        <Text>Open reader settings</Text>
      </Button>
      <ReaderSettingsSheet
        ref={sheetRef}
        dark={dark}
        fontSize={fontSize}
        onFontSizeChange={setFontSize}
        pageTheme={pageTheme}
        onPageThemeChange={setPageTheme}
        justify={justify}
        onJustifyChange={setJustify}
        hyphenate={hyphenate}
        onHyphenateChange={setHyphenate}
      />
    </>
  );
}
