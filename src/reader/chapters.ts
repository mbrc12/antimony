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
  /** nesting for display; 0 is top level */
  depth: number;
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
    if (index !== undefined) entries.push({ label: node.label, index, depth });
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

function labelFromPath(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.x?html?$/i, '');
  return name.replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}
