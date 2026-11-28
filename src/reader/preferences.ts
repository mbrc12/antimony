import config from '@/theme/config.json';
import { pageThemes, type PageThemeName } from '@/theme/colors';
import { defaultReaderFont, readerFonts, type ReaderFontId } from './fonts';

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

/** Restore known, in-range values while ignoring stale or malformed persisted data. */
export function normalizeReaderPreferences(value: unknown): ReaderPreferences {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return defaultReaderPreferences;
  const input = value as Record<string, unknown>;
  const validTheme = Object.keys(pageThemes).includes(String(input.theme));
  const validFont = readerFonts.some(({ id }) => id === input.font);
  const numberInRange = (key: string, min: number, max: number, fallback: number) => {
    const candidate = input[key];
    return typeof candidate === 'number' && Number.isFinite(candidate)
      ? Math.min(max, Math.max(min, candidate))
      : fallback;
  };
  const stepOrDefault = (key: string, steps: number[], fallback: number) =>
    typeof input[key] === 'number' && steps.includes(input[key] as number) ? input[key] as number : fallback;
  const booleanOrDefault = (key: 'indentParagraphs' | 'justify' | 'hyphenate' | 'tintImages'): boolean =>
    typeof input[key] === 'boolean' ? input[key] as boolean : defaultReaderPreferences[key] as boolean;

  return {
    theme: validTheme ? input.theme as PageThemeName : defaultReaderPreferences.theme,
    font: validFont ? input.font as ReaderFontId : defaultReaderPreferences.font,
    fontSize: numberInRange('fontSize', defaults.minFontSize, defaults.maxFontSize, defaultReaderPreferences.fontSize),
    lineHeight: stepOrDefault('lineHeight', defaults.lineHeightSteps, defaultReaderPreferences.lineHeight),
    margin: stepOrDefault('margin', defaults.marginSteps, defaultReaderPreferences.margin),
    pageVerticalMargin: stepOrDefault('pageVerticalMargin', defaults.pageVerticalMarginSteps, defaultReaderPreferences.pageVerticalMargin),
    indentParagraphs: booleanOrDefault('indentParagraphs'),
    justify: booleanOrDefault('justify'),
    hyphenate: booleanOrDefault('hyphenate'),
    tintImages: booleanOrDefault('tintImages'),
    readingMode: input.readingMode === 'continuous' || input.readingMode === 'paginated'
      ? input.readingMode : defaultReaderPreferences.readingMode,
    pageDirection: input.pageDirection === 'horizontal' || input.pageDirection === 'vertical'
      ? input.pageDirection : defaultReaderPreferences.pageDirection,
    pageTransition: input.pageTransition === 'fade' || input.pageTransition === 'instant' || input.pageTransition === 'slide'
      ? input.pageTransition : defaultReaderPreferences.pageTransition,
  };
}
