/**
 * Root layout: applies the color config, imports global.css (uniwind), and
 * mounts the portal host overlays (dialogs, menus, tooltips) need.
 */
import '../../global.css';
import { useEffect } from 'react';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { PortalHost } from '@rn-primitives/portal';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { previewFontAssets } from '@/reader/fonts';
import { applyUiColors } from '@/theme/apply';
import { ErrorDialogProvider } from '@/components/error-dialog';
import { useSettings } from '@/store/settings-store';

applyUiColors();

export default function RootLayout() {
  // Load the reading fonts once, at the root, so screens that use them never
  // flash the system font on their first frame.
  useFonts(previewFontAssets);

  // Settings are storage-backed, so they load once after mount.
  useEffect(() => {
    useSettings.getState().load();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ErrorDialogProvider>
        <BottomSheetModalProvider>
          <Stack screenOptions={{ headerShown: false }} />
          <PortalHost />
        </BottomSheetModalProvider>
      </ErrorDialogProvider>
    </GestureHandlerRootView>
  );
}
