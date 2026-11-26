/**
 * Base64 → Uint8Array. Pure TS so it is testable under Bun and runs on Hermes
 * (no reliance on a global atob).
 */

const TABLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP: number[] = [];
for (let i = 0; i < TABLE.length; i++) LOOKUP[TABLE.charCodeAt(i)] = i;
LOOKUP['='.charCodeAt(0)] = 0; // padding tolerated anywhere

/** Decode base64 (data-URL prefixes must be stripped by the caller). */
export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const byteLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(byteLen);
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] === '=') break;
    acc = (acc << 6) | LOOKUP[clean.charCodeAt(i)];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  // trim: trailing padding artifacts
  return o === byteLen ? out : out.subarray(0, o);
}

/** Uint8Array → base64 (chunked to avoid call-stack limits). */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    out += String.fromCharCode(...slice);
  }
  // btoa-free base64
  let b64 = '';
  for (let i = 0; i < out.length; i += 3) {
    const b0 = out.charCodeAt(i);
    const b1 = i + 1 < out.length ? out.charCodeAt(i + 1) : 0;
    const b2 = i + 2 < out.length ? out.charCodeAt(i + 2) : 0;
    b64 +=
      TABLE[b0 >> 2] +
      TABLE[((b0 & 3) << 4) | (b1 >> 4)] +
      (i + 1 < out.length ? TABLE[((b1 & 15) << 2) | (b2 >> 6)] : '=') +
      (i + 2 < out.length ? TABLE[b2 & 63] : '=');
  }
  return b64;
}
