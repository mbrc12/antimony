/**
 * Loads the bundled or imported EPUB and prepares it for reading.
 *
 * Only text entries are unzipped up front; illustrations stay in the archive.
 * SVG illustrations are rendered to PNG on demand for nearby chapters and
 * cached per book.
 *
 * Work happens in stages so the loading screen shows real progress:
 *   asset → bytes → unzip → metadata → book document
 */
import { useEffect, useState } from 'react';
import { Asset } from 'expo-asset';
import { Directory, File, Paths } from 'expo-file-system';
import { unzipSync } from 'fflate';
import { parseEpubFiles } from '@/epub';
import type { BookMeta } from '@/epub/types';
import type { ReadEntry } from '@/reader/content';
import { buildWholeBookAsync, type WholeBook } from '@/reader/book-html';
import { bookCover, type BookCover } from '@/reader/cover';
import { loadingWaitMs } from '@/reader/loading-timing';
import { archiveHash, rasterCacheKey, rasterSize, svgLogicalSize, svgPaths, type RasterJob } from '@/images/raster';
import { isValidCachedPng, runWhileCurrent } from './chapter-image-scheduler';
import config from '@/theme/config.json';

const controls = config.readerControls;

/** Renders one SVG to PNG bytes. Supplied by a hidden WebView in the reader. */
export type SvgRenderer = (job: RasterJob, size: { width: number; height: number }) => Promise<Uint8Array>;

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
  | { status: 'loading'; progress: number; detail?: string; cover?: BookCover }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      meta: BookMeta;
      files: Record<string, Uint8Array>;
      zipBytes: Uint8Array;
      book: WholeBook;
      readImage: ReadEntry;
      prepareChapterImages(
        chapters: readonly number[],
        imageChapters: ReadonlyMap<string, ReadonlySet<number>>,
        shouldContinue?: () => boolean,
      ): Promise<void>;
      cover?: BookCover;
    };

export function useSampleBook(
  uri: string | undefined,
  renderSvg: SvgRenderer | undefined,
  waitForRenderer?: () => Promise<boolean>,
): { phase: SampleBookPhase } {
  const [phase, setPhase] = useState<SampleBookPhase>({ status: 'loading', progress: 0 });

  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    let activeCover: BookCover | undefined;
    const step = (progress: number, detail?: string, cover?: BookCover) => {
      if (cover) activeCover = cover;
      if (!cancelled) setPhase({ status: 'loading', progress, detail, cover: activeCover });
    };
    const paint = () => new Promise((resolve) => setTimeout(resolve, 0));

    (async () => {
      try {
        step(0.06, 'Opening the book');
        let bookUri = uri;
        if (!bookUri) {
          const asset = Asset.fromModule(require('../../sample_books/alice-in-wonderland.epub') as number);
          await asset.downloadAsync();
          if (cancelled) return;
          if (!asset.localUri) throw new Error('asset has no localUri after downloadAsync');
          bookUri = asset.localUri;
        }

        const savedCover = await readSavedCover(bookUri);
        let coverShownAt: number | undefined;
        if (savedCover) {
          step(0.1, 'Reading the cover', savedCover);
          await paint();
          coverShownAt = Date.now();
        }

        step(0.18, 'Loading the file');
        const zipBytes = new Uint8Array(await new File(bookUri).arrayBuffer());
        if (cancelled) return;

        step(0.3, 'Unpacking the text');
        await paint();
        if (cancelled) return;
        const files = unzipSync(zipBytes, { filter: (entry) => !MEDIA_ENTRY.test(entry.name) });

        // Images are inflated on demand; each costs a few ms and is cached.
        const archiveImages = new Map<string, Uint8Array | undefined>();
        const readArchiveImage: ReadEntry = (path) => {
          if (archiveImages.has(path)) return archiveImages.get(path);
          const bytes = unzipSync(zipBytes, { filter: (entry) => entry.name === path })[path];
          archiveImages.set(path, bytes);
          return bytes;
        };

        step(0.38, 'Reading the contents');
        await paint();
        if (cancelled) return;
        const meta = parseEpubFiles(files, zipBytes.byteLength);
        const cover = bookCover(meta, readArchiveImage) ?? savedCover;
        if (cover && coverShownAt === undefined) {
          step(0.42, 'Reading the cover', cover);
          await paint();
          coverShownAt = Date.now();
        }
        if (cancelled) return;

        const rerendered = new Map<string, Uint8Array>();
        const readImage: ReadEntry = (path) => rerendered.get(path) ?? readArchiveImage(path);
        const prepareChapterImages = createChapterImagePreparer({
          meta, zipBytes, bookUri, renderSvg, waitForRenderer, rendered: rerendered,
        });

        step(0.82, 'Building pages', cover);
        await paint();
        if (cancelled) return;
        const book = await buildWholeBookAsync(
          { meta, files, readImage },
          {
            isCancelled: () => cancelled,
            onProgress: (done, total) => step(
              0.82 + 0.12 * done / total,
              `Typesetting chapter ${done} of ${total}`,
              cover,
            ),
          },
        );
        if (cancelled || !book) return;
        step(0.96, 'Almost ready', cover);
        await paint();
        if (cancelled) return;

        const remaining = loadingWaitMs(startedAt, coverShownAt, Date.now(), controls.loadingMinMs);
        if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
        if (cancelled) return;

        setPhase({ status: 'ready', meta, files, zipBytes, book, readImage, prepareChapterImages, cover });
      } catch (e) {
        if (!cancelled) {
          setPhase({ status: 'error', message: e instanceof Error ? e.message : String(e) });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [uri, renderSvg, waitForRenderer]);

  return { phase };
}

/** Lazily converts only SVGs owned by chapters requested by image delivery. */
function createChapterImagePreparer(input: {
  meta: BookMeta;
  zipBytes: Uint8Array;
  bookUri: string;
  renderSvg: SvgRenderer | undefined;
  waitForRenderer?: () => Promise<boolean>;
  rendered: Map<string, Uint8Array>;
}): (chapters: readonly number[], imageChapters: ReadonlyMap<string, ReadonlySet<number>>, shouldContinue?: () => boolean) => Promise<void> {
  const { meta, zipBytes, bookUri, renderSvg, rendered } = input;
  const svgSet = new Set(svgPaths(meta));
  const attempted = new Set<string>();
  let queue = Promise.resolve();
  let rendererReady: Promise<boolean> | undefined;
  let failures = 0;
  let cacheAvailable: boolean | undefined;
  const directory = new Directory(Paths.document, 'illustrations', rasterCacheKey(archiveHash(bookUri)));

  return (chapters, imageChapters, shouldContinue = () => true) => {
    const wanted = new Set<string>();
    for (const [path, owners] of imageChapters) {
      if (svgSet.has(path) && chapters.some((chapter) => owners.has(chapter))) wanted.add(path);
    }
    queue = queue.catch(() => undefined).then(async () => {
      if (!wanted.size || !renderSvg || !shouldContinue()) return;
      if (cacheAvailable === undefined) {
        try {
          directory.create({ intermediates: true, idempotent: true });
          cacheAvailable = true;
        } catch (error) {
          cacheAvailable = false;
          console.warn(`Illustration cache unavailable: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      await runWhileCurrent([...wanted], shouldContinue, async (path) => {
        if (rendered.has(path) || attempted.has(path)) return;
        const file = cacheAvailable ? new File(directory, `${fileKey(path)}.png`) : undefined;
        let cached: Uint8Array | undefined;
        if (file) {
          try {
            if (file.exists) cached = await file.bytes();
          } catch (error) {
            console.warn(`Could not read cached illustration ${path}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (cached && isValidCachedPng(cached)) {
          attempted.add(path);
          rendered.set(path, cached);
          return;
        }
        if (!shouldContinue() || failures >= 3) return;
        try {
          if (input.waitForRenderer) {
            rendererReady ??= input.waitForRenderer();
            if (!await rendererReady) return;
          }
          if (!shouldContinue()) return;
          attempted.add(path);
          const bytes = unzipSync(zipBytes, { filter: (entry) => entry.name === path })[path];
          if (!bytes) throw new Error('missing from the archive');
          const logical = svgLogicalSize(bytes) ?? { width: 1024, height: 1024 };
          const png = await renderSvg({ path, bytes, width: logical.width, height: logical.height }, rasterSize(logical));
          if (!isValidCachedPng(png)) throw new Error('the renderer returned an invalid PNG');
          rendered.set(path, png);
          if (file) {
            try {
              file.write(png);
            } catch (error) {
              console.warn(`Could not cache illustration ${path}: ${error instanceof Error ? error.message : String(error)}`);
            }
          }
        } catch (error) {
          failures++;
          const reason = error instanceof Error ? error.message : String(error);
          console.warn(`Illustration ${path} was not converted: ${reason}`);
        }
      });
    });
    return queue;
  };
}

/** Stable per-file cache name, safe on every filesystem. */
function fileKey(path: string): string {
  let hash = 5381;
  for (let index = 0; index < path.length; index++) {
    hash = ((hash << 5) + hash + path.charCodeAt(index)) >>> 0;
  }
  return hash.toString(16);
}
