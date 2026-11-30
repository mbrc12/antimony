import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ImageBatchDelivery } from '../image-batch';
import { isValidCachedPng, prepareNextImageChapter, runWhileCurrent } from '../chapter-image-scheduler';

test('prepares one current chapter at a time before neighboring chapters', async () => {
  const paths = ['current-a.svg', 'current-b.svg', 'next.svg', 'previous.svg'];
  const imageChapters = new Map<string, Set<number>>([
    [paths[0], new Set([4])], [paths[1], new Set([4])],
    [paths[2], new Set([5])], [paths[3], new Set([3])],
  ]);
  const delivery = new ImageBatchDelivery();
  const prepared: number[][] = [];
  let release!: () => void;
  const prepareChapterImages = (chapters: readonly number[]) => {
    prepared.push([...chapters]);
    if (prepared.length === 1) return new Promise<void>((resolve) => { release = resolve; });
    return Promise.resolve();
  };

  const first = prepareNextImageChapter({
    chapters: [4, 5, 3], imageChapters, delivery, prepareChapterImages,
  });
  await Promise.resolve();
  assert.deepEqual(prepared, [[4]]);
  release();
  assert.equal(await first, 4);

  delivery.markDelivered([{ path: paths[0], dataUrl: '' }]);
  assert.equal(await prepareNextImageChapter({ chapters: [4, 5, 3], imageChapters, delivery, prepareChapterImages }), 4);
  delivery.markDelivered([{ path: paths[1], dataUrl: '' }]);
  assert.equal(await prepareNextImageChapter({ chapters: [4, 5, 3], imageChapters, delivery, prepareChapterImages }), 5);
  assert.deepEqual(prepared, [[4], [4], [5]]);
});

test('stops stale work between serial renderer jobs without overlapping the active job', async () => {
  const started: number[] = [];
  let current = true;
  let release!: () => void;
  const work = runWhileCurrent([1, 2, 3], () => current, async (item) => {
    started.push(item);
    if (item === 1) {
      await new Promise<void>((resolve) => { release = resolve; });
      current = false;
    }
  });
  await Promise.resolve();
  assert.deepEqual(started, [1]);
  release();
  await work;
  assert.deepEqual(started, [1]);
});

test('accepts complete PNG chunks and rejects truncated cache entries', () => {
  const valid = minimalPng();
  assert.equal(isValidCachedPng(valid), true);
  assert.equal(isValidCachedPng(valid.slice(0, -2)), false);
  assert.equal(isValidCachedPng(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), false);
});

test('returns no target when every requested chapter is complete', async () => {
  const delivery = new ImageBatchDelivery();
  const imageChapters = new Map<string, Set<number>>();
  let called = false;
  const chapter = await prepareNextImageChapter({
    chapters: [4, 5], imageChapters, delivery,
    prepareChapterImages: async () => { called = true; },
  });
  assert.equal(chapter, undefined);
  assert.equal(called, false);
});

function minimalPng(): Uint8Array {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const chunk = (type: string, data: number[]) => {
    const typeBytes = [...type].map((char) => char.charCodeAt(0));
    const content = [...typeBytes, ...data];
    const length = data.length;
    const crc = crc32(content);
    return [length >>> 24, length >>> 16 & 255, length >>> 8 & 255, length & 255, ...content,
      crc >>> 24, crc >>> 16 & 255, crc >>> 8 & 255, crc & 255];
  };
  return Uint8Array.from([
    ...signature,
    ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]),
    ...chunk('IDAT', [1]),
    ...chunk('IEND', []),
  ]);
}

function crc32(bytes: number[]): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
