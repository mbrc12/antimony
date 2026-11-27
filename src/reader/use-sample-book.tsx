/**
 * Loads the bundled sample EPUB and prepares it for reading.
 *
 * Only the book's text entries (xhtml, css, opf) are unzipped up front —
 * 235 KB instead of the archive's 37.5 MB, which makes opening fast and
 * keeps the illustrations out of memory until a chapter needs them.
 * Image entries are inflated one at a time and cached.
 *
 * Work happens in stages so the loading screen can show real progress:
 *   asset → bytes → unzip → metadata → chapter text (styles + hyphenation)
 */
import { useEffect, useState } from 'react';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { unzipSync } from 'fflate';
import { parseEpubFiles } from '@/epub';
import type { BookMeta } from '@/epub/types';
import { bodyMatterIndex, chapterText, inlineChapterImages, type ReadEntry } from '@/reader/content';
import { bookCover, type BookCover } from '@/reader/cover';
import { spineChapters } from '@/reader/chapters';
import config from '@/theme/config.json';

const controls = config.readerControls;

/** Archive entries the loader keeps in memory up front (text only). */
const MEDIA_ENTRY = /\.(png|jpe?g|gif|webp|svg|mp3|mp4|m4a|otf|ttf|woff2?|pdf)$/i;

export type SampleBookPhase =
  | { status: 'loading'; progress: number; cover?: BookCover }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      meta: BookMeta;
      /** unzipped text entries */
      files: Record<string, Uint8Array>;
      /** archive bytes, used to inflate images one entry at a time */
      zipBytes: Uint8Array;
      /** prepared chapter text, keyed by spine index */
      texts: Map<number, string>;
      /** opening chapter with images already embedded */
      initial: { index: number; body: string };

      readImage: ReadEntry;
      cover?: BookCover;
    };

export function useSampleBook(uri?: string): { phase: SampleBookPhase } {
  const [phase, setPhase] = useState<SampleBookPhase>({ status: 'loading', progress: 0 });

  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    const step = (progress: number, cover?: BookCover) => {
      if (!cancelled) setPhase({ status: 'loading', progress, cover });
    };
    // Let the progress bar paint between stages.
    const paint = () => new Promise((resolve) => setTimeout(resolve, 0));

    (async () => {
      try {
        step(0.06);
        let bookUri = uri;
        if (!bookUri) {
          const asset = Asset.fromModule(
            require('../../sample_books/alice-in-wonderland.epub') as number,
          );
          await asset.downloadAsync();
          if (!asset.localUri) throw new Error('asset has no localUri after downloadAsync');
          bookUri = asset.localUri;
        }

        step(0.18);
        const zipBytes = new Uint8Array(await new File(bookUri).arrayBuffer());

        step(0.34);
        await paint();
        const files = unzipSync(zipBytes, { filter: (entry) => !MEDIA_ENTRY.test(entry.name) });

        // Images are inflated on demand; each costs a few ms and is cached.
        const images = new Map<string, Uint8Array | undefined>();
        const readImage: ReadEntry = (path) => {
          if (images.has(path)) return images.get(path);
          const bytes = unzipSync(zipBytes, { filter: (entry) => entry.name === path })[path];
          images.set(path, bytes);
          return bytes;
        };

        step(0.46);
        await paint();
        const meta = parseEpubFiles(files, zipBytes.byteLength);
        const cover = bookCover(meta, readImage);
        if (cover) step(0.5, cover);
        if (cancelled) return;

        // Warm prepared text for every chapter: styles and hyphenation are
        // the per-chapter work that must not happen on a chapter turn.
        const texts = new Map<number, string>();
        const chapters = spineChapters(meta, files);
        for (let i = 0; i < chapters.length; i++) {
          const chapter = chapters[i];
          try {
            texts.set(chapter.index, chapterText({ meta, files, spineIndex: chapter.index }).bodyHtml);
          } catch {
            // A document that cannot be prepared is simply not offered.
          }
          step(0.5 + (0.45 * (i + 1)) / chapters.length, cover);
          await paint();
          if (cancelled) return;
        }

        step(0.97, cover);

        // The opening chapter gets its images embedded now, so the first
        // page paints without a second pass.
        const startIndex = bodyMatterIndex(meta);
        const initial = {
          index: startIndex,
          body: inlineChapterImages({
            text: texts.get(startIndex) ?? '',
            meta,
            files,
            readImage,
            spineIndex: startIndex,
          }),
        };

        // Keep the cover on screen long enough to read when loading is fast.
        const elapsed = Date.now() - startedAt;
        if (elapsed < controls.loadingMinMs) {
          await new Promise((resolve) => setTimeout(resolve, controls.loadingMinMs - elapsed));
        }

        setPhase({
          status: 'ready',
          meta,
          files,
          zipBytes,
          texts,
          initial,
          readImage,
          cover,
        });
      } catch (e) {
        if (!cancelled) {
          setPhase({
            status: 'error',
            message: e instanceof Error ? e.message : String(e),
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [uri]);

  return { phase };
}
