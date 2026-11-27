import config from '@/theme/config.json';
import { pageThemes, type PageThemeName } from '@/theme/colors';
import { defaultReaderFont, type ReaderFontId } from './fonts';

export interface ReadingFlow {
  readingMode: 'continuous' | 'paginated';
  pageDirection: 'horizontal' | 'vertical';
  pageTransition: 'fade' | 'instant' | 'slide';
}

export interface ReaderPreferences extends ReadingFlow {
  theme: PageThemeName;
  font: ReaderFontId;
  fontSize: number;
  lineHeight: number;
  margin: number;
  pageVerticalMargin: number;
  indentParagraphs: boolean;
  justify: boolean;
  hyphenate: boolean;
  tintImages: boolean;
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
  pageVerticalMargin: defaults.pageVerticalMargin,
  indentParagraphs: defaults.indentParagraphs,
  justify: defaults.justify,
  hyphenate: defaults.hyphenate,
  tintImages: defaults.tintImages,
  readingMode: defaults.readingMode === 'continuous' ? 'continuous' : 'paginated',
  pageDirection: defaults.pageDirection === 'vertical' ? 'vertical' : 'horizontal',
  pageTransition: defaults.pageTransition === 'instant' || defaults.pageTransition === 'slide'
    ? defaults.pageTransition
    : 'fade',
};
