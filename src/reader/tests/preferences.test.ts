import assert from 'node:assert/strict';
import { pageThemes } from '@/theme/colors';
// @ts-ignore Bun supplies this test-only module; the app uses Expo's TypeScript types.
import { mock, test } from 'bun:test';

mock.module('@/reader/fonts', () => ({
  defaultReaderFont: { id: 'test-font' },
  readerFonts: [{ id: 'test-font' }],
}));
const { defaultReaderPreferences, normalizeReaderPreferences } = await import('../preferences');

test('normalizes malformed and obsolete reader preferences to safe values', () => {
  const restored = normalizeReaderPreferences({
    theme: 'missing',
    font: 'missing',
    fontSize: 999,
    lineHeight: 1.7,
    margin: 'wide',
    pageVerticalMargin: -1,
    indentParagraphs: 'yes',
    justify: false,
    hyphenate: true,
    tintImages: false,
    readingMode: 'unknown',
    pageDirection: 'diagonal',
    pageTransition: 'flip',
  });

  assert.deepEqual(restored, {
    ...defaultReaderPreferences,
    fontSize: 24,
    justify: false,
    hyphenate: true,
    tintImages: false,
  });
});

test('preserves valid shared reader preference values', () => {
  const restored = normalizeReaderPreferences({
    ...defaultReaderPreferences,
    theme: Object.keys(pageThemes).find((name) => name !== defaultReaderPreferences.theme)!,
    fontSize: 18,
    readingMode: 'continuous',
    pageDirection: 'vertical',
    pageTransition: 'slide',
  });
  assert.notEqual(restored.theme, defaultReaderPreferences.theme);
  assert.equal(restored.fontSize, 18);
  assert.equal(restored.readingMode, 'continuous');
  assert.equal(restored.pageDirection, 'vertical');
  assert.equal(restored.pageTransition, 'slide');
});
