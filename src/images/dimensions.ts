/**
 * Intrinsic image dimensions from raw bytes — PNG, JPEG, GIF, BMP, WebP, SVG.
 * Pure TS, no dependencies. Header parsing only; no decode.
 */

export interface Dimensions {
  width: number;
  height: number;
}

const u16be = (b: Uint8Array, i: number): number => (b[i] << 8) | b[i + 1];
const u32be = (b: Uint8Array, i: number): number =>
  ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u16le = (b: Uint8Array, i: number): number => b[i] | (b[i + 1] << 8);
const u32le = (b: Uint8Array, i: number): number =>
  (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

function pngDims(b: Uint8Array): Dimensions | undefined {
  // 8-byte signature, then IHDR: length(4) + "IHDR" + width(4) + height(4)
  if (b.length < 24) return undefined;
  if (
    b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47 ||
    b[4] !== 0x0d || b[5] !== 0x0a || b[6] !== 0x1a || b[7] !== 0x0a
  ) {
    return undefined;
  }
  return { width: u32be(b, 16), height: u32be(b, 20) };
}

function gifDims(b: Uint8Array): Dimensions | undefined {
  // "GIF8" … logical screen descriptor: width(u16le) height(u16le)
  if (b.length < 10) return undefined;
  if (b[0] !== 0x47 || b[1] !== 0x49 || b[2] !== 0x46) return undefined; // "GIF"
  return { width: u16le(b, 6), height: u16le(b, 8) };
}

function bmpDims(b: Uint8Array): Dimensions | undefined {
  // "BM" … DIB header: width at byte 18 and height at byte 22.
  if (b.length < 26) return undefined;
  if (b[0] !== 0x42 || b[1] !== 0x4d) return undefined;
  const width = u32le(b, 18);
  const height = u32le(b, 22);
  return { width, height: Math.abs(height) };
}

function jpegDims(b: Uint8Array): Dimensions | undefined {
  // Walk the segment list until an SOFn marker.
  if (b.length < 4) return undefined;
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = b[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2; // no payload
      continue;
    }
    const segLen = u16be(b, i + 2);
    // SOF0..SOF15 excluding DHT(0xc4), JPG(0xc8), DAC(0xcc)
    if (
      marker >= 0xc0 && marker <= 0xcf &&
      marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    ) {
      return { height: u16be(b, i + 5), width: u16be(b, i + 7) };
    }
    if (segLen < 2) return undefined; // corrupt segment length
    i += 2 + segLen;
  }
  return undefined;
}

function webpDims(b: Uint8Array): Dimensions | undefined {
  // "RIFF" <len> "WEBP" then a chunk: "VP8 " | "VP8L" | "VP8X"
  if (b.length < 30) return undefined;
  if (
    b[0] !== 0x52 || b[1] !== 0x49 || b[2] !== 0x46 || b[3] !== 0x46 || // "RIFF"
    b[8] !== 0x57 || b[9] !== 0x45 || b[10] !== 0x42 || b[11] !== 0x50   // "WEBP"
  ) {
    return undefined;
  }
  const fourcc = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (fourcc === 'VP8X') {
    // extended format: 24-bit canvas w-1 / h-1 at chunk offset 4
    const w = 1 + ((b[20] | (b[21] << 8) | (b[22] << 16)) >>> 0);
    const h = 1 + ((b[23] | (b[24] << 8) | (b[25] << 16)) >>> 0);
    return { width: w, height: h };
  }
  if (fourcc === 'VP8 ') {
    // lossy: frame tag at 20; dims at 26 (u16le, low 14 bits)
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (fourcc === 'VP8L') {
    // lossless: signature byte at 20, then 14-bit w-1 / h-1
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return undefined;
}

/** SVG carries its size in markup: width/height, else the viewBox extent. */
function svgDims(b: Uint8Array): Dimensions | undefined {
  if (b.length < 8) return undefined;
  const head = new TextDecoder().decode(b.subarray(0, 2048));
  if (!/<svg\b/i.test(head)) return undefined;
  const tag = /<svg\b[^>]*>/i.exec(head)?.[0] ?? '';
  const length = (value: string | undefined): number | undefined => {
    if (!value) return undefined;
    const match = /^\s*([\d.]+)\s*(px)?\s*$/.exec(value);
    const number = match ? Number(match[1]) : Number.NaN;
    return Number.isFinite(number) && number > 0 ? number : undefined;
  };
  const width = length(/\swidth\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  const height = length(/\sheight\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  if (width && height) return { width, height };
  const viewBox = /\sviewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(tag);
  if (viewBox) {
    const viewBoxWidth = Number(viewBox[1]);
    const viewBoxHeight = Number(viewBox[2]);
    if (viewBoxWidth > 0 && viewBoxHeight > 0) {
      return { width: viewBoxWidth, height: viewBoxHeight };
    }
  }
  return undefined;
}

/** Sniff the format and return intrinsic dimensions, or undefined. */
export function imageDimensions(bytes: Uint8Array): Dimensions | undefined {
  return (
    pngDims(bytes) ??
    jpegDims(bytes) ??
    gifDims(bytes) ??
    bmpDims(bytes) ??
    webpDims(bytes) ??
    svgDims(bytes)
  );
}
