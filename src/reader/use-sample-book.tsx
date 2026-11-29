/**
 * Loads the bundled or imported EPUB and prepares it for reading.
 *
 * Only text entries are unzipped up front; illustrations stay in the archive.
 * SVG illustrations are expensive for the WebView to draw as vectors, so they
 * are rendered to PNG once, before the reader opens, and cached per book.
 *
 * Work happens in stages so the loading screen shows real progress:
 *   asset → bytes → unzip → metadata → render illustrations → book document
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
import { archiveHash, isPng, rasterCacheKey, rasterSize, svgLogicalSize, svgPaths, type RasterJob } from '@/images/raster';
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

        const rerendered = await prerenderIllustrations({
          meta, zipBytes, bookUri, renderSvg, waitForRenderer, step, paint, isCancelled: () => cancelled,
        });
        if (cancelled) return;

        const readImage: ReadEntry = (path) => rerendered.get(path) ?? readArchiveImage(path);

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

        setPhase({ status: 'ready', meta, files, zipBytes, book, readImage, cover });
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

/**
 * Render every SVG illustration to a validated PNG cache entry. Cached files
 * are reused (and still reported, so progress moves), and a failed render
 * leaves the original SVG in place rather than blocking the book.
 */
async function prerenderIllustrations(input: {
  meta: BookMeta;
  zipBytes: Uint8Array;
  bookUri: string;
  renderSvg: SvgRenderer | undefined;
  waitForRenderer?: () => Promise<boolean>;
  step: (progress: number, detail?: string, cover?: BookCover) => void;
  paint: () => Promise<unknown>;
  isCancelled: () => boolean;
}): Promise<Map<string, Uint8Array>> {
  const { meta, zipBytes, bookUri, renderSvg, step, paint, isCancelled } = input;
  const rendered = new Map<string, Uint8Array>();
  const paths = svgPaths(meta);
  if (!paths.length || !renderSvg) return rendered;

  // Durable, not `Paths.cache`: the OS may purge caches at any time, and
  // books are reopened constantly. Keyed by archive and renderer version.
  const directory = new Directory(Paths.document, 'illustrations', rasterCacheKey(archiveHash(bookUri)));
  directory.create({ intermediates: true, idempotent: true });
  // A broken renderer would otherwise cost one timeout per illustration.
  let failures = 0;
  let rendererChecked = false;

  for (let index = 0; index < paths.length; index++) {
    if (isCancelled()) return rendered;
    const path = paths[index];
    const label = `Illustration ${index + 1} of ${paths.length}`;
    const file = new File(directory, `${fileKey(path)}.png`);
    const cached = file.exists ? await file.bytes() : undefined;
    if (cached && isPng(cached)) {
      rendered.set(path, cached);
      step(0.42 + 0.4 * (index + 1) / paths.length, `${label} · cached`);
      await paint();
      continue;
    }

    if (!rendererChecked && input.waitForRenderer) {
      if (!await input.waitForRenderer() || isCancelled()) return rendered;
      rendererChecked = true;
    }
    let state = 'converted';
    try {
      // Inflate only what is actually converted: cached illustrations cost
      // no decompression, and one image at a time keeps the UI responsive.
      const bytes = unzipSync(zipBytes, { filter: (entry) => entry.name === path })[path];
      if (!bytes) throw new Error('missing from the archive');
      const logical = svgLogicalSize(bytes) ?? { width: 1024, height: 1024 };
      const png = await renderSvg({ path, bytes, width: logical.width, height: logical.height }, rasterSize(logical));
      if (!isPng(png)) throw new Error('the renderer returned no PNG');
      file.write(png);
      rendered.set(path, png);
    } catch (error) {
      failures++;
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(`Illustration ${path} was not converted: ${reason}`);
      state = `using original (${reason})`;
      if (failures >= 3) {
        step(0.42 + 0.4 * (index + 1) / paths.length, 'Illustrations left as SVG');
        return rendered;
      }
    }
    step(0.42 + 0.4 * (index + 1) / paths.length, `${label} · ${state}`);
    await paint();
  }
  return rendered;
}

/** Stable per-file cache name, safe on every filesystem. */
function fileKey(path: string): string {
  let hash = 5381;
  for (let index = 0; index < path.length; index++) {
    hash = ((hash << 5) + hash + path.charCodeAt(index)) >>> 0;
  }
  return hash.toString(16);
}
