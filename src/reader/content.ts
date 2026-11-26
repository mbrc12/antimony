/**
 * Chapter HTML preparation — pure TS, no React Native imports.
 *
 * Takes one spine item's XHTML from the unzipped book and returns clean
 * body HTML for the reader WebView:
 *   - strips the book's stylesheets (the reader owns all typography)
 *   - rewrites <img src> to the rasterized cache files (as bare file names,
 *     resolved against the WebView baseUrl = the book's cache directory)
 */
import type { BookMeta } from '@/epub/types';
import { resolvePath } from '@/epub/parse';
import type { RawImageReport } from '@/images/import';

export interface ChapterBodyInput {
  meta: BookMeta;
  /** unzipped epub entries */
  files: Record<string, Uint8Array>;
  /** output of extractImages — raw cache file names */
  images: RawImageReport;
  /** spine index to render */
  spineIndex: number;
}

export interface ChapterBody {
  /** the prepared content of <body>, ready to drop into the reader document */
  bodyHtml: string;
  /** zip path of the source item (for debugging) */
  path: string;
}

export function chapterBody(input: ChapterBodyInput): ChapterBody {
  const { meta, files, images, spineIndex } = input;

  const item = meta.spine[spineIndex];
  if (!item) throw new Error(`no spine item at index ${spineIndex}`);
  const bytes = files[item.path];
  if (!bytes) throw new Error(`spine item missing from zip: ${item.path}`);
  const itemDir = dirOf(item.path);

  let html = new TextDecoder().decode(bytes);

  const bodyMatch = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html);
  if (!bodyMatch) throw new Error(`no <body> in ${item.path}`);
  let body = bodyMatch[1];

  // book styles out — the reader injects its own CSS
  body = body.replace(/<link\b[^>]*>/gi, '');
  body = body.replace(/<style\b[\s\S]*?<\/style>/gi, '');

  // <img src="../images/x.svg"> → "illustration-x.png" (cache file name)
  body = body.replace(
    /(<img\b[^>]*\bsrc\s*=\s*["'])([^"']+)(["'])/gi,
    (_m, open: string, src: string, close: string) =>
      `${open}${cachedImageName({ src, itemDir, meta, images })}${close}`,
  );

  return { bodyHtml: body, path: item.path };
}

function dirOf(path: string): string {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
}

/**
 * src as written in the chapter → resolved zip path → manifest id →
 * the cache file name from the import report. Falls back to the original
 * src when anything in that chain is missing.
 */
function cachedImageName(args: {
  src: string;
  itemDir: string;
  meta: BookMeta;
  images: RawImageReport;
}): string {
  const { src, itemDir, meta, images } = args;
  try {
    const zipPath = resolvePath(itemDir, src.split('#')[0]);
    const entry = Object.values(meta.manifest).find((r) => r.path === zipPath);
    if (!entry) return src;
    const result = images.byId[entry.id];
    if (!result || !result.cacheUri) return src;
    // cacheUri is "<dir>/illustration-x.png"; the WebView's baseUrl is <dir>,
    // so the bare name resolves correctly
    return result.cacheName;
  } catch {
    return src;
  }
}

/**
 * Spine index to start reading: the bodymatter landmark (chapter 1), else 0.
 */
export function bodyMatterIndex(meta: BookMeta): number {
  const landmark = meta.landmarks.find((l) => l.type.includes('bodymatter'));
  if (!landmark) return 0;
  const index = meta.spine.findIndex((s) => s.path === landmark.path);
  return index === -1 ? 0 : index;
}
