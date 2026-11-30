/**
 * One document for the whole book.
 *
 * Every readable chapter becomes a `<section data-chapter="N">` in a single
 * strip, so a chapter boundary is an ordinary page boundary: the reader can
 * drag across it like any other turn.
 *
 * Images are NOT inlined. Each `<img>` keeps its zip path and dimension hints;
 * the browser may still change its rendered box once image data arrives. The
 * reader fills in the source when the image's chapter comes near the viewport.
 */
import type { BookMeta } from '@/epub/types';
import type { ReadEntry } from './content';
import { chapterText } from './content';
import { imageDimensions } from '@/images/dimensions';

export interface WholeBookInput {
  meta: BookMeta;
  /** unzipped text entries */
  files: Record<string, Uint8Array>;
  /** Retained for callers; book preparation does not read images from the archive. */
  readImage?: ReadEntry;
}

export interface WholeBook {
  /** chapter bodies joined into one strip, stylesheets hoisted once */
  body: string;
  /** zip path → the chapters whose markup references it */
  imageChapters: Map<string, Set<number>>;
}

export function buildWholeBook(input: WholeBookInput): WholeBook {
  const state = createBuilderState();
  for (let spineIndex = 0; spineIndex < input.meta.spine.length; spineIndex++) {
    appendChapter(input, state, spineIndex);
  }
  return finishBook(state);
}

export interface BuildWholeBookAsyncOptions {
  /** Called once per eligible chapter after its markup has been prepared. */
  onProgress?: (completed: number, total: number) => void;
  /** Stop preparing chapters when the owning load has been cancelled. */
  isCancelled?: () => boolean;
  /** Yield to the event loop between chapters so UI updates can paint. */
  yieldControl?: () => Promise<void>;
}

/** Async counterpart to buildWholeBook; output is byte-for-byte equivalent. */
export async function buildWholeBookAsync(
  input: WholeBookInput,
  options: BuildWholeBookAsyncOptions = {},
): Promise<WholeBook | undefined> {
  const { onProgress, isCancelled, yieldControl = yieldToEventLoop } = options;
  const state = createBuilderState();
  const total = input.meta.spine.reduce((count, item) =>
    count + Number(Boolean(item && item.linear && item.resolved && /html/i.test(item.mediaType) && input.files[item.path])), 0);
  let completed = 0;

  for (let spineIndex = 0; spineIndex < input.meta.spine.length; spineIndex++) {
    if (isCancelled?.()) return undefined;
    const item = input.meta.spine[spineIndex];
    if (!item || !item.linear || !item.resolved || !/html/i.test(item.mediaType) || !input.files[item.path]) continue;
    appendChapter(input, state, spineIndex);
    completed++;
    onProgress?.(completed, total);
    await yieldControl();
    if (isCancelled?.()) return undefined;
  }
  return finishBook(state);
}

interface BookBuilderState {
  styles: Set<string>;
  sections: string[];
  imageChapters: Map<string, Set<number>>;
}

function createBuilderState(): BookBuilderState {
  return { styles: new Set(), sections: [], imageChapters: new Map() };
}

function appendChapter(input: WholeBookInput, state: BookBuilderState, spineIndex: number): void {
  const { meta, files } = input;
  const item = meta.spine[spineIndex];
  if (!item || !item.linear || !item.resolved || !/html/i.test(item.mediaType) || !files[item.path]) return;
  let prepared: string;
  try {
    prepared = chapterText({ meta, files, spineIndex }).bodyHtml;
  } catch {
    return;
  }
  for (const match of prepared.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) state.styles.add(match[1]);
  const markup = prepared.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
  const body = reserveImages(markup, { meta, files, spineIndex, imageChapters: state.imageChapters });
  state.sections.push(`<section data-chapter="${spineIndex}" id="ch-${spineIndex}">${body}</section>`);
}

function finishBook(state: BookBuilderState): WholeBook {
  const css = [...state.styles].map((sheet) => `<style>${sheet}</style>`).join('');
  return { body: css + state.sections.join(''), imageChapters: state.imageChapters };
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Replace image sources with a path and available size hints; bytes arrive later. */
function reserveImages(
  markup: string,
  context: {
    meta: BookMeta;
    files: Record<string, Uint8Array>;
    spineIndex: number;
    imageChapters: Map<string, Set<number>>;
  },
): string {
  const { meta, files, spineIndex, imageChapters } = context;
  const item = meta.spine[spineIndex];
  const base = item && item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : '';
  return markup.replace(/<img\b[^>]*>/gi, (tag) => {
    // Chapter delivery controls loading. Browser lazy loading can otherwise
    // wait for a hidden chapter that is itself waiting for its images.
    tag = tag.replace(/\s+loading\s*=\s*(?:["'][^"']*["']|[^\s>]+)/gi, '');
    const source = /(?:^|\s)src\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!source || source.startsWith('data:')) return tag;
    const path = resolveRelative(base, source);
    // Only inspect image bytes already in the in-memory file map. Reading a
    // missing image here would decompress every referenced image up front.
    const bytes = files[path];
    const dims = bytes ? imageDimensions(bytes) : undefined;
    const owners = imageChapters.get(path) ?? new Set<number>();
    owners.add(spineIndex);
    imageChapters.set(path, owners);
    const attrs = tag
      .replace(/\s+src\s*=\s*["'][^"']+["']/i, '')
      .replace(/\s+srcset\s*=\s*["'][^"']+["']/i, '')
      .replace(/\s+data-src\s*=\s*["'][^"']+["']/i, '');
    const declaredWidth = /(?:^|\s)width\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    const declaredHeight = /(?:^|\s)height\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    const explicitWidth = declaredWidth && Number(declaredWidth) > 0 ? Number(declaredWidth) : undefined;
    const explicitHeight = declaredHeight && Number(declaredHeight) > 0 ? Number(declaredHeight) : undefined;
    // Use the publisher's pair only when both are valid numeric dimensions;
    // otherwise reserve from the image's natural dimensions as a matched pair.
    const ratioWidth = explicitWidth && explicitHeight ? explicitWidth : dims?.width;
    const ratioHeight = explicitWidth && explicitHeight ? explicitHeight : dims?.height;
    let reservedAttrs = attrs;
    if (ratioWidth && ratioHeight && ratioWidth > 0 && ratioHeight > 0) {
      const styleMatch = /\s+style\s*=\s*(["'])([\s\S]*?)\1/i.exec(reservedAttrs);
      const styleText = styleMatch?.[2] ?? '';
      if (!/(?:^|;)\s*aspect-ratio\s*:/i.test(styleText)) {
        const ratio = `aspect-ratio: ${ratioWidth} / ${ratioHeight}`;
        if (styleMatch) {
          const existingStyle = styleText.trim().replace(/;?\s*$/, '');
          reservedAttrs = reservedAttrs.replace(styleMatch[0], ` style=${styleMatch[1]}${existingStyle ? `${existingStyle}; ` : ''}${ratio}${styleMatch[1]}`);
        } else {
          reservedAttrs = reservedAttrs.replace(/\s*\/?\s*>$/, ` style="${ratio}"$&`);
        }
      }
    }
    const addWidth = declaredWidth === undefined && dims ? ` width="${dims.width}"` : '';
    const addHeight = declaredHeight === undefined && dims ? ` height="${dims.height}"` : '';
    return reservedAttrs.replace(/^<img\b/i, `<img data-image-loading="true" data-src="${path}"${addWidth}${addHeight}`);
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
