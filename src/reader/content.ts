/**
 * Chapter HTML preparation — pure TS, no React Native imports.
 *
 * Takes one spine item's XHTML from the unzipped book and returns body HTML
 * for the reader WebView:
 *   - inlines the book's own stylesheets (the reader's CSS overrides them
 *     where it defines values, so unstyled details survive from the book)
 *   - embeds referenced image bytes as data URLs so WebView loading does not
 *     depend on local-file URL access or a baseUrl
 *   - bakes soft hyphens into the prose. WKWebView's `hyphens: auto` is
 *     unreliable (dictionaries are often unavailable), but every engine
 *     breaks lines at U+00AD under the default `hyphens: manual`. The
 *     Hyphenation toggle is pure CSS either way: `none` hides the baked
 *     breaks, `auto`/`manual` reveals them.
 */
import { fromByteArray } from 'base64-js';
import Hypher from 'hypher';
import enGB from 'hyphenation.en-gb';
import type { BookMeta } from '@/epub/types';
import { resolvePath } from '@/epub/parse';

/** Reads one zip entry, used for image bytes on demand. */
export type ReadEntry = (path: string) => Uint8Array | undefined;

export interface ChapterBodyInput {
  meta: BookMeta;
  /** unzipped epub text entries */
  files: Record<string, Uint8Array>;
  /** lazily read image entries; falls back to `files` when present */
  readImage?: ReadEntry;
  /** spine index to render */
  spineIndex: number;
}

export interface ChapterBody {
  /** the prepared content of <body>, ready to drop into the reader document */
  bodyHtml: string;
  /** zip path of the source item (for debugging) */
  path: string;
}

export function chapterText(input: ChapterBodyInput): ChapterBody {
  const { meta, files, spineIndex } = input;

  const item = meta.spine[spineIndex];
  if (!item) throw new Error(`no spine item at index ${spineIndex}`);
  const bytes = files[item.path];
  if (!bytes) throw new Error(`spine item missing from zip: ${item.path}`);
  const itemDir = dirOf(item.path);

  let html = new TextDecoder().decode(bytes);

  const bodyMatch = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html);
  if (!bodyMatch) throw new Error(`no <body> in ${item.path}`);
  const headHtml = html.slice(0, bodyMatch.index);
  let body = bodyMatch[1];

  // The book's stylesheets stay in play: head <link>s are resolved from the
  // zip and inlined, head <style>s are kept, and body <style>s stay in place.
  // The reader's own sheet (in <head>) loses ties on order but wins on
  // specificity (#reader-content), so everything the reader does not define
  // renders as the publisher intended.
  const bookStyles: string[] = [];
  for (const tag of headHtml.matchAll(/<link\b[^>]*>/gi)) {
    if (!/rel\s*=\s*["']?stylesheet/i.test(tag[0])) continue;
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag[0])?.[1];
    if (!href) continue;
    try {
      const bytes = files[resolvePath(itemDir, href)];
      if (bytes) bookStyles.push(inlineBookCss(new TextDecoder().decode(bytes)));
    } catch {
      // stylesheet missing from the zip — skip it
    }
  }
  for (const block of headHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    bookStyles.push(inlineBookCss(block[1]));
  }
  const bookCss = bookStyles.map((css) => `<style>${css}</style>`).join('');

  // Soft hyphens are baked once per chapter. The toggle is applied to the
  // loaded document, so baking stays independent of the current setting.
  body = body.replace(/<link\b[^>]*>/gi, '');
  const hyphenator = hyphenatorFor(meta.languages[0]);
  if (hyphenator) body = bakeSoftHyphens(body, hyphenator);

  return { bodyHtml: bookCss + body, path: item.path };
}

interface InlineImagesInput {
  /** prepared chapter text from chapterText */
  text: string;
  meta: BookMeta;
  files: Record<string, Uint8Array>;
  readImage?: ReadEntry;
  spineIndex: number;
}

/**
 * Embed a prepared chapter's images as data URLs. WebViews can reject
 * relative/file:// URLs even when the same cache path works in the native
 * image component. Callers cache the result per chapter.
 */
export function inlineChapterImages(input: InlineImagesInput): string {
  const { text, meta, files, readImage, spineIndex } = input;
  const item = meta.spine[spineIndex];
  if (!item) return text;
  const itemDir = dirOf(item.path);
  const encoded = new Map<string, string>();
  const inline = (src: string): string => {
    let dataUrl = encoded.get(src);
    if (dataUrl === undefined) {
      dataUrl = chapterImageDataUrl({ src, itemDir, meta, files, readImage });
      encoded.set(src, dataUrl);
    }
    return dataUrl;
  };
  return text.replace(/<img\b[^>]*>/gi, (tag) => tag
    .replace(/(\s+src\s*=\s*["'])([^"']+)(["'])/i,
      (_match, open: string, src: string, close: string) => `${open}${inline(src)}${close}`)
    .replace(/(\s+srcset\s*=\s*["'])([^"']+)(["'])/i,
      (_match, open: string, srcset: string, close: string) => {
        // Data URLs can contain commas; leave an already embedded srcset alone.
        if (/\bdata:/i.test(srcset)) return `${open}${srcset}${close}`;
        const candidates = srcset.split(',').map((candidate) => candidate.replace(
          /^(\s*)(\S+)/, (_part, whitespace: string, src: string) => `${whitespace}${inline(src)}`,
        ));
        return `${open}${candidates.join(',')}${close}`;
      }));
}

/** Prepared text plus embedded images, for one-shot rendering and tests. */
export function chapterBody(input: ChapterBodyInput): ChapterBody {
  const prepared = chapterText(input);
  return {
    bodyHtml: inlineChapterImages({
      text: prepared.bodyHtml,
      meta: input.meta,
      files: input.files,
      spineIndex: input.spineIndex,
    }),
    path: prepared.path,
  };
}

/** Pattern packs the reader bundles, keyed by normalized book language. */
const hyphenationPacks: Record<string, () => Hypher> = {
  'en-gb': () => new Hypher(enGB),
};

function hyphenatorFor(language: string | undefined): Hypher | undefined {
  const pack = hyphenationPacks[(language ?? '').toLowerCase()];
  return pack?.();
}

/** Words worth hyphenating: letters, digits never, apostrophes/hyphens kept. */
const wordPattern = /[\p{L}\p{M}]+(?:['\u2019\u00AD-][\p{L}\p{M}]+)*/gu;

/**
 * Insert U+00AD at dictionary break points in the chapter's text nodes.
 * Style/script contents and title blocks (h1-h6, hgroup, header) are left
 * alone: the book's heading CSS sets `hyphens: none`, and unhyphenated
 * titles read better anyway.
 */
function bakeSoftHyphens(html: string, hyphenator: Hypher): string {
  const parts = html.split(/(<[^>]+>)/);
  const skipStack: string[] = [];
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (i % 2 === 1) {
      const tag = /^<\s*(\/?)([a-zA-Z][^\s>/]*)/.exec(part);
      if (tag && !part.endsWith('/>')) {
        const name = tag[2].toLowerCase();
        if (tag[1] === '/') {
          if (skipStack[skipStack.length - 1] === name) skipStack.pop();
        } else if (name === 'style' || name === 'script' || /^h[1-6]$/.test(name)
          || name === 'hgroup' || name === 'header') {
          skipStack.push(name);
        }
      }
      out += part;
      continue;
    }
    if (skipStack.length) {
      out += part;
      continue;
    }
    out += part.replace(wordPattern, (word) => {
      if (word.includes('\u00AD')) return word; // already marked by the publisher
      if (word.length < 5) return word;
      const pieces = hyphenator.hyphenate(word);
      let baked = pieces[0];
      for (let i = 1; i < pieces.length; i++) {
        // A piece ending in its own break character (hard hyphen, slash)
        // already offers a line break; adding U+00AD next to it would render
        // a double hyphen when the line breaks there.
        if (!/[\u2010\/-]$/.test(pieces[i - 1])) baked += '\u00AD';
        baked += pieces[i];
      }
      return baked;
    });
  }
  return out;
}

export function dirOf(path: string): string {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
}

/**
 * Adapt a book stylesheet to the reader's HTML context. The WebView parses
 * the chapter as HTML, not XML: attributes keep their literal "epub:type"
 * name instead of entering the EPUB namespace, so `epub|type` selectors
 * never match and `@charset`/`@namespace` headers are dead syntax.
 */
function inlineBookCss(css: string): string {
  return css
    .replace(/@charset[^;]*;/gi, '')
    .replace(/@namespace[^;]*;/gi, '')
    .replace(/epub\|/g, 'epub\\:');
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
  readImage?: ReadEntry;
}): string {
  const { src, itemDir, meta, files, readImage } = args;
  try {
    const zipPath = resolvePath(itemDir, src);
    const entry = Object.values(meta.manifest).find((resource) => resource.path === zipPath);
    const bytes = files[zipPath] ?? readImage?.(zipPath);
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
