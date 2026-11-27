/**
 * Book digest — the plain text the AI addresses, in stable coordinates.
 *
 * The digest is built from the same prepared chapter HTML the WebView
 * renders (`chapterText` output), so the reader, the runtime's offset
 * reporting, and the AI can never disagree. The walk rules live here and are
 * mirrored EXACTLY in `readingRuntime`'s `digestState`/`walkDigest`:
 *
 *   - Text nodes emit their value with U+00AD (baked soft hyphens) removed.
 *   - Entering or leaving a block element ensures a "\n\n" separator.
 *   - `style`, `script`, `svg`, `template` subtrees are skipped entirely.
 *
 * Both sides must change together.
 */
import { parseFragment } from 'parse5';
import { fromByteArray } from 'base64-js';
import { resolvePath } from '@/epub/parse';
import { imageDimensions } from '@/images/dimensions';
import { dirOf } from '@/reader/content';
import type { BookMeta } from '@/epub/types';
import type { ReadEntry } from '@/reader/content';

const BLOCK_TAGS = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'dt', 'dd',
  'blockquote', 'figure', 'figcaption', 'td', 'th', 'tr', 'table',
  'ul', 'ol', 'dl', 'hr', 'pre', 'section', 'header', 'footer', 'article', 'aside', 'nav',
]);
const SKIP_TAGS = new Set(['style', 'script', 'svg', 'template']);

export interface DigestImage {
  /** 0-based within the chapter, in document order */
  index: number;
  /** digest character offset of the image's position */
  charOffset: number;
  /** zip path of the source entry */
  zipPath: string;
  caption?: string;
  width?: number;
  height?: number;
}

export interface ChapterDigest {
  spineIndex: number;
  text: string;
  images: DigestImage[];
}

interface WalkState {
  parts: string[];
  length: number;
  tail: string;
}

interface ElementNode {
  nodeName: string;
  childNodes: FragmentNode[];
  attrs?: { name: string; value: string }[];
}
interface TextNode {
  nodeName: '#text';
  value: string;
}
type FragmentNode = ElementNode | TextNode;

interface ImageDraft {
  charOffset: number;
  zipPath: string | undefined;
  alt?: string;
}

interface FigureDraft {
  images: ImageDraft[];
  caption?: string;
}

function createState(): WalkState {
  return { parts: [], length: 0, tail: '' };
}

function addText(state: WalkState, value: string): void {
  const clean = value.replace(/\u00AD/g, '');
  if (!clean) return;
  state.parts.push(clean);
  state.length += clean.length;
  state.tail = (state.tail + clean).slice(-2);
}

function ensureSeparator(state: WalkState): void {
  if (state.length > 0 && state.tail !== '\n\n') {
    state.parts.push('\n\n');
    state.length += 2;
    state.tail = '\n\n';
  }
}

function isElement(node: FragmentNode): node is ElementNode {
  return node.nodeName !== '#text';
}

function tagOf(node: ElementNode): string {
  return node.nodeName.toLowerCase();
}

function attrOf(node: ElementNode, name: string): string | undefined {
  return node.attrs?.find((attr) => attr.name === name)?.value;
}

function walk(node: { childNodes?: FragmentNode[] }, state: WalkState, images: ImageDraft[], figures: FigureDraft[]): void {
  for (const child of node.childNodes ?? []) {
    if (!isElement(child)) {
      addText(state, child.value);
      continue;
    }
    const tag = tagOf(child);
    if (SKIP_TAGS.has(tag)) continue;

    if (tag === 'figure') figures.push({ images: [] });
    if (tag === 'img') {
      const draft: ImageDraft = { charOffset: state.length, zipPath: attrOf(child, 'src'), alt: attrOf(child, 'alt') };
      images.push(draft);
      figures.at(-1)?.images.push(draft);
    }
    if (tag === 'figcaption' && figures.length) {
      // The caption is also digest text (the element walks normally below);
      // this side pass only collects it for the image index.
      const captionState = createState();
      walk(child, captionState, [], []);
      figures.at(-1)!.caption = captionState.parts.join('').trim().slice(0, 300) || undefined;
    }

    if (BLOCK_TAGS.has(tag)) ensureSeparator(state);
    walk(child, state, images, figures);
    if (BLOCK_TAGS.has(tag)) ensureSeparator(state);
    if (tag === 'figure') figures.pop();
  }
}

export interface DigestInput {
  /** prepared chapter HTML (chapterText output, images not inlined) */
  bodyHtml: string;
  meta: BookMeta;
  spineIndex: number;
  files: Record<string, Uint8Array>;
  readImage?: ReadEntry;
}

export function buildChapterDigest(input: DigestInput): ChapterDigest {
  const { bodyHtml, meta, spineIndex, files, readImage } = input;
  const item = meta.spine[spineIndex];
  const itemDir = item ? dirOf(item.path) : '';
  const fragment = parseFragment(bodyHtml);
  const state = createState();
  const drafts: ImageDraft[] = [];
  const figures: FigureDraft[] = [];
  walk(fragment as unknown as { childNodes: FragmentNode[] }, state, drafts, figures);

  let figureCursor = 0;
  const images: DigestImage[] = drafts.map((draft, index) => {
    // Assign captions by replaying the same figure order the walk saw.
    const owner = figures.slice(figureCursor).find((figure) => figure.images.includes(draft));
    if (owner) figureCursor = figures.indexOf(owner);
    const zipPath = draft.zipPath ? resolvePath(itemDir, draft.zipPath) : '';
    const bytes = zipPath ? files[zipPath] ?? readImage?.(zipPath) : undefined;
    const dims = bytes ? imageDimensions(bytes) : undefined;
    return {
      index,
      charOffset: draft.charOffset,
      zipPath,
      caption: owner?.caption ?? (draft.alt?.trim() || undefined),
      width: dims?.width,
      height: dims?.height,
    };
  });

  return { spineIndex, text: state.parts.join(''), images };
}

/** A digest window, clipped to the chapter. */

/** A data URL for a digest image, straight from the archive. */
export function digestImageDataUrl(
  meta: BookMeta,
  files: Record<string, Uint8Array>,
  readImage: ReadEntry | undefined,
  zipPath: string,
): string | null {
  const entry = Object.values(meta.manifest).find((resource) => resource.path === zipPath);
  if (!entry?.mediaType.startsWith('image/')) return null;
  const bytes = files[zipPath] ?? readImage?.(zipPath);
  if (!bytes) return null;
  return `data:${entry.mediaType};base64,${fromByteArray(bytes)}`;
}
