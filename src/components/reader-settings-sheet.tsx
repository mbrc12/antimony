import { forwardRef, useCallback, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { Check, ChevronDown, Minus, Plus } from 'lucide-react-native';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { IconButton } from '@/components/ui/icon-button';
import { SteppedSlider } from '@/components/ui/stepped-slider';
import { Switch } from '@/components/ui/switch';
import { Text as ButtonText } from '@/components/ui/text';
import { fontFamily, previewFontAssets, readerFonts } from '@/reader/fonts';
import { defaultReaderPreferences, type ReaderPreferences } from '@/reader/preferences';
import { pageThemes, type PageTheme, type PageThemeName } from '@/theme/colors';
import config from '@/theme/config.json';

const controls = config.readerControls;
const THEME_IDS = Object.keys(pageThemes) as PageThemeName[];
const { minFontSize, maxFontSize, lineHeightSteps, marginSteps, pageVerticalMarginSteps } = config.reader;

type SettingsProps = {
  value: ReaderPreferences;
  onChange: (patch: Partial<ReaderPreferences>) => void;
};

function SettingsBackdrop({ color, ...props }: BottomSheetBackdropProps & { color: string }) {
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

export const ReaderSettingsSheet = forwardRef<ComponentRef<typeof BottomSheetModal>, SettingsProps>(
  function ReaderSettingsSheet({ value, onChange }, ref) {
    const theme = pageThemes[value.theme];
    const { bottom } = useSafeAreaInsets();
    const backdropColor = theme.backdrop;
    const renderBackdrop = useCallback(
      (props: BottomSheetBackdropProps) => <SettingsBackdrop {...props} color={backdropColor} />,
      [backdropColor],
    );

    return (
      <BottomSheetModal
        ref={ref}
        snapPoints={[controls.drawerHeight]}
        enableDynamicSizing={false}
        enablePanDownToClose
        backgroundStyle={[styles.sheet, { backgroundColor: theme.background, borderColor: theme.border }]}
        backdropComponent={renderBackdrop}
        handleIndicatorStyle={{ backgroundColor: theme.inkDimmed }}
      >
        <BottomSheetScrollView contentContainerStyle={[styles.content, { paddingBottom: bottom + 16 }]}>
          <SettingsControls value={value} onChange={onChange} />
        </BottomSheetScrollView>
      </BottomSheetModal>
    );
  },
);

function SettingsControls({ value, onChange }: SettingsProps) {
  const theme = pageThemes[value.theme];
  const [fontsReady, fontError] = useFonts(previewFontAssets);
  const sliderColors = { text: theme.ink, accent: theme.ink, track: theme.switchOff };

  return (
    <>
      <Text style={[styles.title, { color: theme.ink }]}>Reader settings</Text>
      <SettingsGroup title="Appearance" theme={theme}>
        <TextSize value={value.fontSize} theme={theme} onChange={(fontSize) => onChange({ fontSize })} />
        <SettingsDropdown
          label="Page theme"
          value={value.theme}
          options={THEME_IDS.map((id) => ({ value: id, label: pageThemes[id].label }))}
          theme={theme}
          onChange={(newTheme) => onChange({ theme: newTheme })}
        />
        <FontDropdown value={value} theme={theme} onChange={onChange} fontsReady={fontsReady} fontError={fontError} />
        <ToggleRow label="Tint images" value={value.tintImages} theme={theme}
          onChange={(tintImages) => onChange({ tintImages })} />
      </SettingsGroup>
      <SettingsGroup title="Reading mode" theme={theme}>
        <SettingsDropdown
          label="Reading mode"
          value={value.readingMode}
          options={[
            { value: 'continuous', label: 'Continuous' },
            { value: 'paginated', label: 'Paginated' },
          ]}
          theme={theme}
          onChange={(readingMode) => onChange({ readingMode })}
        />
        {value.readingMode === 'paginated' && (
          <>
            <SettingsDropdown
              label="Swipe direction"
              value={value.pageDirection}
              options={[
                { value: 'vertical', label: 'Vertical' },
                { value: 'horizontal', label: 'Horizontal' },
              ]}
              theme={theme}
              onChange={(pageDirection) => onChange({ pageDirection })}
            />
            <SettingsDropdown
              label="Page transition"
              value={value.pageTransition}
              options={[
                { value: 'fade', label: 'Fast fade' },
                { value: 'slide', label: 'Slide' },
                { value: 'instant', label: 'Instant' },
              ]}
              theme={theme}
              onChange={(pageTransition) => onChange({ pageTransition })}
            />
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title="Text layout" theme={theme}>
        <SteppedSlider
          label="Line spacing"
          value={value.lineHeight}
          steps={lineHeightSteps}
          format={(n) => `${n}×`}
          onChange={(lineHeight) => onChange({ lineHeight })}
          colors={sliderColors}
        />
        <ToggleRow label="Indent paragraphs" value={value.indentParagraphs} theme={theme}
          onChange={(indentParagraphs) => onChange({ indentParagraphs })} />
        <ToggleRow label="Justify text" value={value.justify} theme={theme}
          onChange={(justify) => onChange({ justify })} />
        <ToggleRow label="Hyphenation" value={value.hyphenate} theme={theme}
          onChange={(hyphenate) => onChange({ hyphenate })} />
      </SettingsGroup>
      <SettingsGroup title="Margins" theme={theme}>
        <SteppedSlider
          label="Side margins"
          value={value.margin}
          steps={marginSteps}
          format={(n) => `${n} px`}
          onChange={(margin) => onChange({ margin })}
          colors={sliderColors}
        />
        {value.readingMode === 'paginated' && (
          <SteppedSlider
            label="Top and bottom margins"
            value={value.pageVerticalMargin}
            steps={pageVerticalMarginSteps}
            format={(n) => `${n} px`}
            onChange={(pageVerticalMargin) => onChange({ pageVerticalMargin })}
            colors={sliderColors}
          />
        )}
      </SettingsGroup>
    </>
  );
}

function SettingsGroup({ title, theme, children }: {
  title: string;
  theme: PageTheme;
  children: React.ReactNode;
}) {
  return (
    <Card className="py-0 gap-0" style={[styles.group, { backgroundColor: theme.pressed, borderColor: theme.border }]}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.ink }]}>{title}</Text>
      {children}
    </Card>
  );
}

function SettingsDropdown<T extends string>({
  label,
  value,
  options,
  theme,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  theme: PageTheme;
  onChange: (value: T) => void;
}) {
  const selected = options.find((option) => option.value === value);

  return (
    <View style={styles.row}>
      <Text style={{ color: theme.ink }}>{label}</Text>
      <DropdownMenu style={styles.fontPicker}>
        <DropdownMenuTrigger
          accessibilityLabel={`${label}: ${selected?.label ?? value}`}
          style={[styles.fontRow, { backgroundColor: theme.pressed }]}
        >
          <Text numberOfLines={1} style={[styles.fontName, { color: theme.ink }]}>
            {selected?.label ?? value}
          </Text>
          <ChevronDown color={theme.ink} size={18} />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          sideOffset={4}
          align="end"
          style={{
            minWidth: controls.fontMenuMinWidth,
            backgroundColor: theme.background,
            borderColor: theme.border,
          }}
        >
          {options.map((option) => {
            const isSelected = option.value === value;
            return (
              <DropdownMenuItem
                key={option.value}
                unstyled
                textValue={option.label}
                accessibilityState={{ selected: isSelected }}
                onPress={() => onChange(option.value)}
                style={styles.fontRow}
              >
                <Text style={[styles.fontName, { color: theme.ink }]} numberOfLines={1}>
                  {option.label}
                </Text>
                {isSelected && <Check color={theme.ink} size={18} />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </View>
  );
}

function TextSize({ value, theme, onChange }: { value: number; theme: PageTheme; onChange: (n: number) => void }) {
  return (
    <View style={styles.row}>
      <Text style={{ color: theme.ink }}>Text size</Text>
      <View style={styles.stepper}>
        <IconButton icon={Minus} label="Decrease text size" color={theme.ink} pressedColor={theme.pressed}
          disabled={value <= minFontSize} onPress={() => onChange(value - 1)} />
        <Text style={[styles.sizeValue, { color: theme.ink }]}>{value}</Text>
        <IconButton icon={Plus} label="Increase text size" color={theme.ink} pressedColor={theme.pressed}
          disabled={value >= maxFontSize} onPress={() => onChange(value + 1)} />
      </View>
    </View>
  );
}

function FontDropdown({ value, theme, onChange, fontsReady, fontError }: SettingsProps & {
  theme: PageTheme;
  fontsReady: boolean;
  fontError: Error | null;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const activeFont = readerFonts.find((font) => font.id === value.font);
  const maxHeight = Math.min(controls.fontMenuMaxHeight, height - insets.top - insets.bottom);

  return (
    <View style={styles.row}>
      <Text style={{ color: theme.ink }}>Font</Text>
      <DropdownMenu style={styles.fontPicker}>
        <DropdownMenuTrigger
          accessibilityLabel={`Font: ${activeFont?.label ?? value.font}`}
          style={[styles.fontRow, { backgroundColor: theme.pressed }]}
        >
          <Text
            numberOfLines={1}
            style={[styles.fontName, {
              color: theme.ink,
              fontFamily: fontsReady || activeFont?.systemFamily ? fontFamily(value.font) : undefined,
            }]}
          >
            {activeFont?.label ?? value.font}
          </Text>
          <ChevronDown color={theme.ink} size={18} />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          sideOffset={4}
          align="end"
          insets={insets}
          style={{
            minWidth: controls.fontMenuMinWidth,
            backgroundColor: theme.background,
            borderColor: theme.border,
          }}
        >
          <ScrollView style={{ maxHeight }} nestedScrollEnabled>
            {!fontsReady && (
              <Text style={[styles.fontStatus, { color: theme.inkDimmed }]}>
                {fontError ? 'Could not load font previews.' : 'Loading fonts…'}
              </Text>
            )}
            {readerFonts.filter((font) => fontsReady || font.systemFamily).map((font) => {
              const selected = font.id === value.font;
              return (
                <DropdownMenuItem
                  key={font.id}
                  unstyled
                  textValue={font.label}
                  accessibilityState={{ selected }}
                  onPress={() => onChange({ font: font.id })}
                  style={styles.fontRow}
                >
                  <Text style={[styles.fontName, { color: theme.ink, fontFamily: fontFamily(font.id) }]}
                    numberOfLines={1}>{font.label}</Text>
                  {selected && <Check color={theme.ink} size={18} />}
                </DropdownMenuItem>
              );
            })}
          </ScrollView>
        </DropdownMenuContent>
      </DropdownMenu>
    </View>
  );
}

function ToggleRow({ label, value, theme, onChange }: {
  label: string; value: boolean; theme: PageTheme; onChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.row}>
      <Text style={{ color: theme.ink }}>{label}</Text>
      <Switch accessibilityLabel={label} checked={value} onCheckedChange={onChange}
        palette={{ on: theme.ink, off: theme.switchOff, thumb: theme.switchThumb }}
        metrics={controls.switch} />
    </View>
  );
}

export function ReaderSettingsDemo() {
  const sheet = useRef<ComponentRef<typeof BottomSheetModal>>(null);
  const [value, setValue] = useState(defaultReaderPreferences);
  return (
    <>
      <Button onPress={() => sheet.current?.present()}><ButtonText>Open reader settings</ButtonText></Button>
      <ReaderSettingsSheet ref={sheet} value={value} onChange={(patch) => setValue((prev) => ({ ...prev, ...patch }))} />
    </>
  );
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: controls.drawerCornerRadius,
    borderTopRightRadius: controls.drawerCornerRadius,
    borderWidth: StyleSheet.hairlineWidth,
  },
  content: { paddingHorizontal: 16, gap: 16 },
  title: { fontSize: 18, fontWeight: '600' },
  group: {
    paddingTop: controls.settingsGroupPadding,
    paddingBottom: controls.settingsGroupPadding,
    paddingLeft: controls.settingsGroupPadding,
    paddingRight: controls.settingsGroupPadding,
    borderRadius: controls.settingsGroupRadius,
    gap: controls.settingsGroupGap,
  },
  sectionTitle: {
    fontSize: controls.settingsGroupHeadingSize,
    fontWeight: '600',
    marginBottom: controls.settingsGroupHeadingGap,
  },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  sizeValue: { minWidth: 26, textAlign: 'center', fontVariant: ['tabular-nums'] },
  fontPicker: { flexShrink: 1 },
  fontStatus: { paddingHorizontal: 8, paddingVertical: 6 },
  fontRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 8, borderRadius: 8 },
  fontName: { flexShrink: 1 },
});
