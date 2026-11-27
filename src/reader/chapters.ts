/**
 * Chapter model — pure TS, no React Native imports.
 *
 * The reader shows one spine document at a time. `spineChapters` lists the
 * readable documents in book order with a label taken from the TOC, and
 * `contentsEntries` flattens the TOC for the contents drawer.
 */
import type { BookMeta, TocNode } from '@/epub/types';

export interface ChapterRef {
  /** spine index */
  index: number;
  path: string;
  label: string;
}

export interface ContentsEntry {
  label: string;
  /** spine index of the target document */
  index: number;
  /** Fragment identifier within the target document, without `#`. */
  fragment?: string;
  /** nesting for display; 0 is top level */
  depth: number;
}

export type ChapterNavigationTarget =
  | { type: 'anchor'; chapterIndex: number; fragment: string }
  | { type: 'offset'; chapterIndex: number }
  | { type: 'page'; page: number };

/** Choose a whole-book navigation target for a chapter or TOC entry. */
export function chapterNavigationTarget(
  chapterIndex: number,
  fragment: string | undefined,
  readingMode: 'continuous' | 'paginated',
  firstPage: number | null,
): ChapterNavigationTarget {
  if (fragment) return { type: 'anchor', chapterIndex, fragment };
  if (readingMode === 'continuous' || firstPage === null) return { type: 'offset', chapterIndex };
  return { type: 'page', page: firstPage };
}

/** Readable spine documents, in reading order. */
export function spineChapters(
  meta: BookMeta,
  files: Record<string, Uint8Array>,
): ChapterRef[] {
  const labels = new Map<string, string>();
  walkToc(meta.toc, 0, (node) => {
    if (node.path && !labels.has(node.path)) labels.set(node.path, node.label);
  });

  return meta.spine
    .filter((item) => item.linear && item.resolved && /html/i.test(item.mediaType) && files[item.path])
    .map((item) => ({
      index: item.index,
      path: item.path,
      label: labels.get(item.path) ?? labelFromPath(item.path),
    }));
}

/** TOC flattened for display, restricted to documents the reader can show. */
export function contentsEntries(meta: BookMeta, chapters: ChapterRef[]): ContentsEntry[] {
  const byPath = new Map(chapters.map((chapter) => [chapter.path, chapter.index]));
  const entries: ContentsEntry[] = [];
  walkToc(meta.toc, 0, (node, depth) => {
    const index = byPath.get(node.path);
    if (index !== undefined) {
      entries.push({
        label: node.label,
        index,
        ...(node.fragment ? { fragment: decodeFragment(node.fragment) } : {}),
        depth,
      });
    }
  });
  return entries;
}

function walkToc(
  nodes: TocNode[],
  depth: number,
  visit: (node: TocNode, depth: number) => void,
): void {
  for (const node of nodes) {
    visit(node, depth);
    if (node.children.length) walkToc(node.children, depth + 1, visit);
  }
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    // Keep malformed source identifiers intact; the reader can still attempt
    // an exact lookup rather than dropping the TOC destination.
    return fragment;
  }
}

function labelFromPath(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.x?html?$/i, '');
  return name.replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}
