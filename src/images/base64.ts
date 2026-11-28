/** Base64 → bytes, pure TS so it runs on Hermes and under Bun. */
const TABLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP: number[] = [];
for (let i = 0; i < TABLE.length; i++) LOOKUP[TABLE.charCodeAt(i)] = i;

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let offset = 0;
  let accumulator = 0;
  let bits = 0;
  for (let index = 0; index < clean.length; index++) {
    accumulator = (accumulator << 6) | LOOKUP[clean.charCodeAt(index)];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[offset++] = (accumulator >> bits) & 0xff;
    }
  }
  return out.subarray(0, offset);
}

const ENCODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Bytes → base64. Kept pure so it works on Hermes, which lacks btoa. */
export function bytesToBase64(bytes: Uint8Array): string {
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = bytes[index + 1] ?? 0;
    const c = bytes[index + 2] ?? 0;
    output += ENCODE[a >> 2];
    output += ENCODE[((a & 0b11) << 4) | (b >> 4)];
    output += index + 1 < bytes.length ? ENCODE[((b & 0b1111) << 2) | (c >> 6)] : '=';
    output += index + 2 < bytes.length ? ENCODE[c & 0b111111] : '=';
  }
  return output;
}
