export interface DigestState {
length: number;
tail: string;
add(value: string): void;
separate(): void;
}

export const DIGEST_BLOCK = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'dt', 'dd', 'blockquote',
  'figure', 'figcaption', 'td', 'th', 'tr', 'table', 'ul', 'ol', 'dl', 'hr', 'pre',
  'section', 'header', 'footer', 'article', 'aside', 'nav',
]);
export const DIGEST_SKIP = new Set(['style', 'script', 'svg', 'template']);
export const cleanText = (value: string): string => value.replace(/\u00AD/g, '');

export function digestState(): DigestState {
  const state: DigestState = {
    length: 0,
    tail: '',
    add(value: string): void {
      if (!value) return;
      state.length += value.length;
      state.tail = (state.tail + value).slice(-2);
    },
    separate(): void {
      if (state.length > 0 && state.tail !== '\n\n') {
        state.length += 2;
        state.tail = '\n\n';
      }
    },
  };
  return state;
}

export function walkDigest(
  node: Node | null,
  state: DigestState,
  visitText: (node: Text, state: DigestState) => void,
): void {
  if (!node) return;
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      visitText(child as Text, state);
    } else if (child.nodeType === 1) {
      const tag = ((child as Element).tagName || '').toLowerCase();
      if (DIGEST_SKIP.has(tag)) continue;
      if (DIGEST_BLOCK.has(tag)) state.separate();
      walkDigest(child, state, visitText);
      if (DIGEST_BLOCK.has(tag)) state.separate();
    }
  }
}

export function domOffset(value: string, offset: number): number {
  let counted = 0;
  let index = 0;
  while (index < value.length && counted < offset) {
    if (value[index] !== '\u00AD') counted++;
    index++;
  }
  return index;
}
