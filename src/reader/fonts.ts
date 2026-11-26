/// <reference types="expo/types/metro-require" />
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import config from '@/theme/config.json';

type FontOption = (typeof config.fonts)[number];
export type ReaderFontId = string;

// Metro includes the files at bundle time. The JSON selects and orders them.
const assets = require.context('../../assets/fonts', true, /\.ttf$/);

export const readerFonts = config.fonts.filter(
  (font) => !font.platform || font.platform === Platform.OS,
);

export const defaultReaderFont = readerFonts.find(({ id }) => id === config.reader.defaultFont)
  ?? readerFonts.find(({ id }) => id === config.reader.fallbackFont)
  ?? readerFonts[0];

function getFont(id: ReaderFontId): FontOption {
  return readerFonts.find((font) => font.id === id) ?? defaultReaderFont;
}

export function fontFamily(id: ReaderFontId): string {
  const font = getFont(id);
  return font.systemFamily ?? `Reader-${font.id}`;
}

export const previewFontAssets = Object.fromEntries(
  readerFonts.flatMap(({ id, regular }) =>
    regular ? [[fontFamily(id), assets<number>(regular)]] : [],
  ),
);

async function fontDataUrl(path: string): Promise<string> {
  const asset = await Asset.fromModule(assets<number>(path)).downloadAsync();
  if (!asset.localUri) throw new Error('Bundled font is missing from the asset cache.');
  return `data:font/ttf;base64,${await new File(asset.localUri).base64()}`;
}

export async function webFont(id: ReaderFontId) {
  const font = getFont(id);
  const family = fontFamily(id);
  const stack = `${JSON.stringify(family)}, ${font.generic}`;
  if (!font.regular || !font.italic) return { stack, faces: '' };

  const [regular, italic] = await Promise.all([
    fontDataUrl(font.regular),
    fontDataUrl(font.italic),
  ]);
  const faces = [
    `@font-face { font-family: "${family}"; font-style: normal; src: url("${regular}") format("truetype"); }`,
    `@font-face { font-family: "${family}"; font-style: italic; src: url("${italic}") format("truetype"); }`,
  ].join('\n');

  return { stack, faces };
}
