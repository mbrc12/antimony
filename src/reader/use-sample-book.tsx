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
import type { ReadEntry } from '@/reader/content';
import { buildWholeBookAsync, type WholeBook } from '@/reader/book-html';
import { bookCover, type BookCover } from '@/reader/cover';
import { spineChapters } from '@/reader/chapters';
import { loadingWaitMs } from '@/reader/loading-timing';
import config from '@/theme/config.json';

const controls = config.readerControls;

/** A library EPUB stores its already-extracted cover beside the archive. */
async function readSavedCover(bookUri: string): Promise<BookCover | undefined> {
  if (!/\.epub$/i.test(bookUri)) return undefined;
  try {
    const file = new File(bookUri.replace(/\.epub$/i, '.cover.json'));
    if (!file.exists) return undefined;
    const value: unknown = JSON.parse(await file.text());
    if (typeof value !== 'object' || value === null) return undefined;
    const cover = value as Record<string, unknown>;
    if (cover.kind === 'svg' && typeof cover.xml === 'string') {
      return { kind: 'svg', xml: cover.xml };
    }
    if (cover.kind === 'raster' && typeof cover.uri === 'string') {
      return { kind: 'raster', uri: cover.uri };
    }
  } catch {
    // Missing or stale sidecar: the EPUB loader below will extract it again.
  }
  return undefined;
}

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
      /** the whole book as one document */
      book: WholeBook;
      readImage: ReadEntry;
      cover?: BookCover;
    };

export function useSampleBook(uri?: string): { phase: SampleBookPhase } {
  const [phase, setPhase] = useState<SampleBookPhase>({ status: 'loading', progress: 0 });

  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    let activeCover: BookCover | undefined;
    const step = (progress: number, cover?: BookCover) => {
      if (cover) activeCover = cover;
      if (!cancelled) setPhase({ status: 'loading', progress, cover: activeCover });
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
          if (cancelled) return;
          if (!asset.localUri) throw new Error('asset has no localUri after downloadAsync');
          bookUri = asset.localUri;
        }

        // Imported books keep the exact library cover next to the EPUB. Use
        // it immediately instead of waiting for the archive and OPF to parse.
        const savedCover = await readSavedCover(bookUri);
        let coverShownAt: number | undefined;
        if (savedCover) {
          step(0.1, savedCover);
          await paint();
          coverShownAt = Date.now();
        }

        step(0.18);
        const zipBytes = new Uint8Array(await new File(bookUri).arrayBuffer());
        if (cancelled) return;

        step(0.34);
        await paint();
        if (cancelled) return;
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
        if (cancelled) return;
        const meta = parseEpubFiles(files, zipBytes.byteLength);
        const cover = bookCover(meta, readImage) ?? savedCover;
        if (cover && coverShownAt === undefined) {
          step(0.5, cover);
          // Let React render the extracted cover before the whole-book build.
          await paint();
          coverShownAt = Date.now();
        }
        if (cancelled) return;

        // The whole book becomes one document: every chapter is a section in
        // a single strip, so chapter boundaries are ordinary page boundaries.
        // Images keep their zip path and reserved box; bytes arrive later.
        const book = await buildWholeBookAsync(
          { meta, files, readImage },
          {
            isCancelled: () => cancelled,
            onProgress: (completed, total) => {
              step(0.5 + 0.4 * completed / total, cover);
            },
          },
        );
        if (cancelled || !book) return;
        step(0.9, cover);
        await paint();
        if (cancelled) return;

        // Keep the cover on screen long enough to read. The initial work can
        // be slow, so measure its minimum display time from its first paint,
        // not from the start of loading.
        const remaining = loadingWaitMs(
          startedAt,
          coverShownAt,
          Date.now(),
          controls.loadingMinMs,
        );
        if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
        if (cancelled) return;

        setPhase({
          status: 'ready',
          meta,
          files,
          zipBytes,
          book,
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
