/**
 * Bottom drawer demo — reader settings sheet.
 *
 * The sheet mechanics (@gorhom/bottom-sheet: snap points, drag-to-expand,
 * swipe-to-dismiss) are the point of the demo. The CONTENT is structural
 * placeholder: layout, sizing, and every visual value of a real
 * reader-settings sheet are user-directed and not decided here.
 *
 * Non-uniwind components don't use className, so the sheet chrome reads its
 * colors straight from src/theme/colors.ts — same single config, two
 * consumption paths.
 */
import { useRef, useState, type ComponentRef } from 'react';
import { View } from 'react-native';
import { Minus, Plus } from 'lucide-react-native';
import {
  BottomSheetModal,
  BottomSheetScrollView,
} from '@gorhom/bottom-sheet';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { pageThemes, uiThemes, type PageThemeName } from '@/theme/colors';

export function ReaderSettingsDemo({ dark }: { dark: boolean }) {
  const sheetRef = useRef<ComponentRef<typeof BottomSheetModal>>(null);

  const [fontSize, setFontSize] = useState(17);
  const [pageTheme, setPageTheme] = useState<PageThemeName>('paper-light');
  const [justify, setJustify] = useState(false);
  const [hyphenate, setHyphenate] = useState(false);

  const chrome = dark ? uiThemes.dark : uiThemes.light;

  return (
    <>
      <Button onPress={() => sheetRef.current?.present()}>
        <Text>Open reader settings</Text>
      </Button>

      <BottomSheetModal
        ref={sheetRef}
        snapPoints={['45%', '92%']}
        backgroundStyle={{ backgroundColor: chrome.card }}
        handleIndicatorStyle={{ backgroundColor: chrome.mutedForeground }}
      >
        <BottomSheetScrollView
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 16 }}
        >
          <Text className="text-foreground text-lg font-semibold">Reader settings</Text>
          <Separator />

          {/* typography — placeholder stepper */}
          <View className="flex-row items-center justify-between">
            <Label>Text size</Label>
            <View className="flex-row items-center gap-3">
              <Button
                size="icon"
                variant="outline"
                onPress={() => setFontSize((s) => Math.max(12, s - 1))}
              >
                <Icon as={Minus} className="text-foreground size-4" />
              </Button>
              <Text className="text-foreground w-8 text-center">{fontSize}</Text>
              <Button
                size="icon"
                variant="outline"
                onPress={() => setFontSize((s) => Math.min(24, s + 1))}
              >
                <Icon as={Plus} className="text-foreground size-4" />
              </Button>
            </View>
          </View>

          {/* page theme — swatch buttons from the color config */}
          <View className="gap-2">
            <Label>Page theme</Label>
            <View className="flex-row flex-wrap gap-2">
              {(Object.keys(pageThemes) as PageThemeName[]).map((name) => {
                const t = pageThemes[name];
                const selected = name === pageTheme;
                return (
                  <Button
                    key={name}
                    size="sm"
                    variant={selected ? 'default' : 'outline'}
                    onPress={() => setPageTheme(name)}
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

          {/* toggles */}
          <View className="flex-row items-center justify-between">
            <Label>Justify text</Label>
            <Switch checked={justify} onCheckedChange={setJustify} />
          </View>
          <View className="flex-row items-center justify-between">
            <Label>Hyphenation</Label>
            <Switch checked={hyphenate} onCheckedChange={setHyphenate} />
          </View>

          <Separator />
          <Text className="text-muted-foreground text-xs">
            placeholder content — snap points 45% / 92%, drag to expand, swipe down to dismiss
          </Text>
        </BottomSheetScrollView>
      </BottomSheetModal>
    </>
  );
}
