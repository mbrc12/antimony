/**
 * Book cover for the loading screen.
 *
 * SVG covers render from markup (data-URL SVGs do not load in the platform
 * image view); raster covers use expo-image. Size is caller-controlled.
 */
import { Image } from 'expo-image';
import { View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import type { BookCover as CoverData } from '@/reader/cover';

type BookCoverProps = {
  cover: CoverData | undefined;
  width: number;
  height: number;
  /** shown until a generated cover exists for books without one */
  placeholderColor: string;
  radius: number;
};

export function BookCover({ cover, width, height, placeholderColor, radius }: BookCoverProps) {
  if (!cover) {
    return (
      <View
        accessibilityLabel="No cover"
        style={{ width, height, borderRadius: radius, backgroundColor: placeholderColor, opacity: 0.4 }}
      />
    );
  }
  if (cover.kind === 'svg') {
    return <SvgXml xml={cover.xml} width={width} height={height} />;
  }
  return (
    <Image
      source={{ uri: cover.uri }}
      style={{ width, height, borderRadius: radius }}
      contentFit="contain"
      accessibilityLabel="Book cover"
    />
  );
}
