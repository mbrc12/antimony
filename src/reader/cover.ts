/**
 * Cover extraction for the loading screen. Pure TS.
 *
 * SVG covers are returned as markup (WKWebView images cannot render SVG from
 * a data URL), raster covers as data URLs. Books without a cover get
 * `undefined` until generated covers land.
 */
import type { BookMeta } from '@/epub/types';
import { inlineSvgStyleCss } from './svg-inline-css';

export type BookCover =
  | { kind: 'svg'; xml: string }
  | { kind: 'raster'; uri: string };

export function bookCover(
  meta: BookMeta,
  read: (path: string) => Uint8Array | undefined,
): BookCover | undefined {
  const cover = meta.cover;
  if (!cover) return undefined;
  const bytes = read(cover.path);
  if (!bytes) return undefined;

  if (/svg/i.test(cover.mediaType)) {
    // Style-driven fills must become attributes: the SVG renderer ignores CSS.
    return { kind: 'svg', xml: inlineSvgStyleCss(new TextDecoder().decode(bytes)) };
  }
  return { kind: 'raster', uri: `data:${cover.mediaType};base64,${base64(bytes)}` };
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 for the cover bytes; covers are small enough for a plain loop. */
function base64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    out += alphabet[a >> 2];
    out += alphabet[((a & 0b11) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? alphabet[((b & 0b1111) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? alphabet[c & 0b111111] : '=';
  }
  return out;
}
