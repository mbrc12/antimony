/**
 * Chapter HTML preparation — pure TS, no React Native imports.
 *
 * Takes one spine item's XHTML from the unzipped book and returns clean
 * body HTML for the reader WebView:
 *   - strips the book's stylesheets (the reader owns all typography)
 *   - embeds referenced image bytes as data URLs so WebView loading does not
 *     depend on local-file URL access or a baseUrl
 */
import { fromByteArray } from 'base64-js';
import type { BookMeta } from '@/epub/types';
import { resolvePath } from '@/epub/parse';

export interface ChapterBodyInput {
  meta: BookMeta;
  /** unzipped epub entries */
  files: Record<string, Uint8Array>;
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
  const { meta, files, spineIndex } = input;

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

  // Inline image bytes: WebViews can reject relative/file:// URLs even when
  // the same cache path works in the native image component. Reuse the encoded
  // result if the chapter references the same image more than once.
  const encodedImages = new Map<string, string>();
  body = body.replace(
    /(<img\b[^>]*\bsrc\s*=\s*["'])([^"']+)(["'])/gi,
    (_m, open: string, src: string, close: string) => {
      let dataUrl = encodedImages.get(src);
      if (dataUrl === undefined) {
        dataUrl = chapterImageDataUrl({ src, itemDir, meta, files });
        encodedImages.set(src, dataUrl);
      }
      return `${open}${dataUrl}${close}`;
    },
  );

  return { bodyHtml: body, path: item.path };
}

function dirOf(path: string): string {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
}

/**
 * Resolve a chapter image to its original EPUB bytes and embed them. The
 * image cache is intentionally not used here: a local file URI is not a
 * reliable resource URL for the reader WebView across platforms.
 */
function chapterImageDataUrl(args: {
  src: string;
  itemDir: string;
  meta: BookMeta;
  files: Record<string, Uint8Array>;
}): string {
  const { src, itemDir, meta, files } = args;
  try {
    const zipPath = resolvePath(itemDir, src);
    const entry = Object.values(meta.manifest).find((resource) => resource.path === zipPath);
    const bytes = files[zipPath];
    if (!entry?.mediaType.startsWith('image/') || !bytes) return src;
    return `data:${entry.mediaType};base64,${fromByteArray(bytes)}`;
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
