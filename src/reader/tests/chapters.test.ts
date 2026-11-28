import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chapterNavigationTarget, contentsEntries, type ChapterRef } from '../chapters';
import type { BookMeta, TocNode } from '@/epub/types';

function tocNode(overrides: Partial<TocNode> & Pick<TocNode, 'label' | 'path'>): TocNode {
  return {
    label: overrides.label,
    href: overrides.href ?? '',
    path: overrides.path,
    ...(overrides.fragment === undefined ? {} : { fragment: overrides.fragment }),
    children: overrides.children ?? [],
  };
}

const chapters: ChapterRef[] = [
  { index: 2, path: 'text/chapter.xhtml', label: 'Chapter' },
  { index: 5, path: 'text/appendix.xhtml', label: 'Appendix' },
];

function entries(toc: TocNode[]) {
  return contentsEntries({ toc } as BookMeta, chapters);
}

test('contents entries retain decoded TOC fragments and spine indices', () => {
  const result = entries([
    tocNode({ label: 'Chapter start', path: 'text/chapter.xhtml' }),
    tocNode({ label: 'A section', path: 'text/chapter.xhtml', fragment: 'sec%20one' }),
    tocNode({
      label: 'Appendix note',
      path: 'text/appendix.xhtml',
      fragment: 'note-2',
      children: [tocNode({ label: 'Nested section', path: 'text/chapter.xhtml', fragment: 'nested' })],
    }),
  ]);

  assert.deepEqual(result, [
    { label: 'Chapter start', index: 2, depth: 0 },
    { label: 'A section', index: 2, fragment: 'sec one', depth: 0 },
    { label: 'Appendix note', index: 5, fragment: 'note-2', depth: 0 },
    { label: 'Nested section', index: 2, fragment: 'nested', depth: 1 },
  ]);
});

test('chapter navigation routes fragments to anchors in either reading mode', () => {
  assert.deepEqual(chapterNavigationTarget(5, 'note', 'continuous', 12), {
    type: 'anchor', chapterIndex: 5, fragment: 'note',
  });
  assert.deepEqual(chapterNavigationTarget(5, 'note', 'paginated', 12), {
    type: 'anchor', chapterIndex: 5, fragment: 'note',
  });
});

test('continuous chapter navigation resolves a whole-book offset, not a page number', () => {
  assert.deepEqual(chapterNavigationTarget(5, undefined, 'continuous', 12), {
    type: 'offset', chapterIndex: 5,
  });
});

test('paginated chapter navigation uses its mapped first page, with offset fallback', () => {
  assert.deepEqual(chapterNavigationTarget(5, undefined, 'paginated', 12), {
    type: 'page', page: 12,
  });
  assert.deepEqual(chapterNavigationTarget(5, undefined, 'paginated', null), {
    type: 'offset', chapterIndex: 5,
  });
});

test('malformed percent escapes remain available as exact identifiers', () => {
  assert.equal(entries([
    tocNode({ label: 'Section', path: 'text/chapter.xhtml', fragment: 'bad%escape' }),
  ])[0]?.fragment, 'bad%escape');
});

test('entries for documents outside the readable spine are omitted', () => {
  assert.deepEqual(entries([
    tocNode({ label: 'Missing', path: 'text/missing.xhtml', fragment: 'target' }),
  ]), []);
});
