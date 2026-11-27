/**
 * One document for the whole book.
 *
 * Every readable chapter becomes a `<section data-chapter="N">` in a single
 * strip, so a chapter boundary is an ordinary page boundary: the reader can
 * drag across it like any other turn.
 *
 * Images are NOT inlined. Each `<img>` keeps its zip path and its intrinsic
 * size, so layout reserves the exact box before any bytes arrive; the reader
 * fills in the source when the image's chapter comes near the visible page.
 */
import type { BookMeta } from '@/epub/types';
import type { ReadEntry } from './content';
import { chapterText } from './content';
import { imageDimensions } from '@/images/dimensions';

export interface WholeBookInput {
  meta: BookMeta;
  /** unzipped text entries */
  files: Record<string, Uint8Array>;
  /** lazily read image entries */
  readImage?: ReadEntry;
}

export interface WholeBook {
  /** chapter bodies joined into one strip, stylesheets hoisted once */
  body: string;
  /** zip path → the chapters whose markup references it */
  imageChapters: Map<string, Set<number>>;
}

export function buildWholeBook(input: WholeBookInput): WholeBook {
  const { meta, files, readImage } = input;
  const styles = new Set<string>();
  const sections: string[] = [];
  const imageChapters = new Map<string, Set<number>>();

  for (let spineIndex = 0; spineIndex < meta.spine.length; spineIndex++) {
    const item = meta.spine[spineIndex];
    if (!item || !files[item.path]) continue;
    let prepared: string;
    try {
      prepared = chapterText({ meta, files, spineIndex }).bodyHtml;
    } catch {
      continue;
    }
    // Hoist this chapter's stylesheet blocks; the union is written once.
    for (const match of prepared.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
      styles.add(match[1]);
    }
    const markup = prepared.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
    const body = reserveImages(markup, { meta, files, readImage, spineIndex, imageChapters });
    sections.push(`<section data-chapter="${spineIndex}" id="ch-${spineIndex}">${body}</section>`);
  }

  const css = [...styles].map((sheet) => `<style>${sheet}</style>`).join('');
  return { body: css + sections.join(''), imageChapters };
}

/** Replace image sources with a path and an exact box; bytes arrive later. */
function reserveImages(
  markup: string,
  context: {
    meta: BookMeta;
    files: Record<string, Uint8Array>;
    readImage?: ReadEntry;
    spineIndex: number;
    imageChapters: Map<string, Set<number>>;
  },
): string {
  const { meta, files, readImage, spineIndex, imageChapters } = context;
  const item = meta.spine[spineIndex];
  const base = item && item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : '';
  return markup.replace(/<img\b[^>]*>/gi, (tag) => {
    const source = /(?:^|\s)src\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!source || source.startsWith('data:')) return tag;
    const path = resolveRelative(base, source);
    const bytes = files[path] ?? readImage?.(path);
    const dims = bytes ? imageDimensions(bytes) : undefined;
    const owners = imageChapters.get(path) ?? new Set<number>();
    owners.add(spineIndex);
    imageChapters.set(path, owners);
    const attrs = tag
      .replace(/\s+src\s*=\s*["'][^"']+["']/i, '')
      .replace(/\s+srcset\s*=\s*["'][^"']+["']/i, '')
      .replace(/\s+data-src\s*=\s*["'][^"']+["']/i, '');
    const size = dims ? ` width="${dims.width}" height="${dims.height}"` : '';
    return attrs.replace(/^<img\b/i, `<img data-src="${path}"${size}`);
  });
}

function resolveRelative(base: string, target: string): string {
  if (/^[a-z]+:/i.test(target)) return target;
  const parts = `${base}/${target}`.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '..') stack.pop();
    else if (part !== '.' && part !== '') stack.push(part);
  }
  return stack.join('/');
}
