import config from '@/theme/config.json';
import { pageThemes, type PageThemeName } from '@/theme/colors';
import { defaultReaderFont, type ReaderFontId } from './fonts';

export interface ReaderPreferences {
  theme: PageThemeName;
  font: ReaderFontId;
  fontSize: number;
  lineHeight: number;
  margin: number;
  indentParagraphs: boolean;
  justify: boolean;
  hyphenate: boolean;
}

const defaults = config.reader;
const theme = Object.keys(pageThemes).find(
  (key): key is PageThemeName => key === defaults.defaultTheme,
) ?? (Object.keys(pageThemes) as PageThemeName[])[0];

export const defaultReaderPreferences: ReaderPreferences = {
  theme,
  font: defaultReaderFont.id,
  fontSize: defaults.fontSize,
  lineHeight: defaults.lineHeight,
  margin: defaults.margin,
  indentParagraphs: defaults.indentParagraphs,
  justify: defaults.justify,
  hyphenate: defaults.hyphenate,
};
