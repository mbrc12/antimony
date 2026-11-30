import type { ImageBatchDelivery } from './image-batch';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Check PNG chunk framing before trusting a durable cache entry. */
export function isValidCachedPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) return false;
  let offset = 8;
  let sawHeader = false;
  let sawData = false;
  while (offset + 12 <= bytes.length) {
    const length = readU32(bytes, offset);
    const typeOffset = offset + 4;
    const dataOffset = offset + 8;
    const end = dataOffset + length;
    if (end + 4 > bytes.length) return false;
    const type = String.fromCharCode(bytes[typeOffset], bytes[typeOffset + 1], bytes[typeOffset + 2], bytes[typeOffset + 3]);
    if (!sawHeader) {
      if (type !== 'IHDR' || length !== 13 || readU32(bytes, dataOffset) === 0 || readU32(bytes, dataOffset + 4) === 0) return false;
      sawHeader = true;
    }
    if (type === 'IDAT') sawData = true;
    offset = end + 4;
    if (type === 'IEND') return length === 0 && sawData && offset === bytes.length;
  }
  return false;
}

function readU32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] * 0x1000000) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]) >>> 0;
}

/** Run jobs serially and stop between jobs when the requested target changes. */
export async function runWhileCurrent<T>(items: readonly T[], shouldContinue: () => boolean, work: (item: T) => Promise<void>): Promise<void> {
  for (const item of items) {
    if (!shouldContinue()) return;
    await work(item);
  }
}

/** Prepare only the highest-priority chapter that still has undelivered images. */
export async function prepareNextImageChapter(args: {
  chapters: readonly number[];
  imageChapters: ReadonlyMap<string, ReadonlySet<number>>;
  delivery: ImageBatchDelivery;
  prepareChapterImages(chapters: readonly number[], imageChapters: ReadonlyMap<string, ReadonlySet<number>>, shouldContinue?: () => boolean): Promise<void>;
  shouldContinue?: () => boolean;
}): Promise<number | undefined> {
  const chapter = args.chapters.find((index) => !args.delivery.isChapterComplete(args.imageChapters, index));
  if (chapter === undefined) return undefined;
  await args.prepareChapterImages([chapter], args.imageChapters, args.shouldContinue);
  return chapter;
}
