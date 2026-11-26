import type { PageTheme } from '@/theme/colors';

function rgb(hex: string): number[] | null {
  if (!/^#[\da-f]{3}([\da-f]{3})?$/i.test(hex)) return null;
  const digits = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  return [0, 2, 4].map((i) => Number.parseInt(digits.slice(i, i + 2), 16) / 255);
}

/** Map black to illustration ink and white to paper. Leave alpha alone. */
export function imageTintMatrix({ background, artTint }: PageTheme): string | null {
  const paper = rgb(background);
  const ink = rgb(artTint);
  if (!paper || !ink) return null;

  const colors = ink.map((offset, channel) => {
    const row = [0, 0, 0, 0, offset];
    row[channel] = paper[channel] - offset;
    return row.join(' ');
  });
  return [...colors, '0 0 0 1 0'].join(' ');
}
