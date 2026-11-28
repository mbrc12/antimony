import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync } from 'fflate';
import { parseEpubFiles } from '@/epub';
import { chapterText } from '@/reader/content';
import { spineChapters } from '@/reader/chapters';
import { buildChapterDigest, digestImageDataUrl } from '../digest';

const { readFile } = await import('node:fs/promises');
const zip = new Uint8Array(await readFile('sample_books/alice-in-wonderland.epub'));
const media = /\.(png|jpe?g|gif|webp|svg|mp3|mp4|m4a|otf|ttf|woff2?|pdf)$/i;
const files = unzipSync(zip, { filter: (entry) => !media.test(entry.name) });
const readImage = (path: string) => unzipSync(zip, { filter: (entry) => entry.name === path })[path];
const meta = parseEpubFiles(files, zip.length);
const chapters = spineChapters(meta, files);

function digestOf(spineIndex: number) {
  return buildChapterDigest({
    bodyHtml: chapterText({ meta, files, spineIndex }).bodyHtml,
    meta, spineIndex, files, readImage,
  });
}

test('digest text is clean and internally consistent', () => {
  const digest = digestOf(5); // Down the Rabbit-Hole
  assert.ok(digest.text.length > 8_000, `chapter 5 is long (${digest.text.length})`);
  assert.ok(!digest.text.includes('\u00AD'), 'no baked soft hyphens remain');
  assert.ok(digest.text.includes('Down, down, down'), 'prose survived the walk');
  assert.ok(!digest.text.includes('text/css'), 'book stylesheets are skipped');
});

test('chapter images are indexed with positions and captions', () => {
  const digest = digestOf(5);
  assert.equal(digest.images.length, 3, 'chapter 5 has three illustrations');
  for (const image of digest.images) {
    assert.ok(image.charOffset <= digest.text.length, 'image offset inside the chapter');
    // The sample book's illustrations are SVG, which carries no intrinsic size.
    assert.ok(image.zipPath, 'zip path resolved');
  }
  const dataUrl = digestImageDataUrl(meta, files, readImage, digest.images[0].zipPath);
  assert.match(dataUrl ?? '', /^data:image\/svg\+xml;base64,/);
  assert.ok(digest.images[0].caption, 'caption collected from the figure');
});

test('the outline covers every readable chapter', () => {
  const outline = chapters.map((chapter) => {
    const digest = digestOf(chapter.index);
    return { index: chapter.index, label: chapter.label, charCount: digest.text.length };
  });
  assert.equal(outline.length, chapters.length);
  assert.ok(outline.every((entry) => entry.charCount > 0));
});
