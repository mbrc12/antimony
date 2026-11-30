/** Select chapters before the browser's first layout. */
export function initialChapterWindow(
  body: string,
  chapter: number | undefined,
  mode: 'continuous' | 'paginated',
): string {
  const section = /<section data-chapter="(\d+)" id="ch-\1">/g;
  const indices = [...body.matchAll(section)].map((match) => Number(match[1]));
  const position = chapter == null ? 0 : Math.max(0, indices.indexOf(chapter));
  const selected = new Set(mode === 'continuous'
    ? indices.slice(position, position + 1)
    : indices.slice(Math.max(0, position - 1), position + 2));
  return body.replace(section, (tag, index: string) =>
    selected.has(Number(index)) ? tag : tag.replace(/>$/, ' hidden>'),
  );
}
