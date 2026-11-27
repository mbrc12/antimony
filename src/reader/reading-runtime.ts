import type { ReadingFlow } from './preferences';

export type ReadingProgress =
  | { mode: 'continuous'; fraction: number }
  | { mode: 'paginated'; page: number; pages: number };

// The document renders and measures pages. React Native owns navigation state.
export function readingRuntime(_initialFlow: ReadingFlow, documentId = ''): string {
  return `
(() => {
  const root = document.documentElement;
  const viewport = document.getElementById('reader-scroll');
  const content = document.getElementById('reader-content');
  const fontSheet = document.getElementById('reader-font');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const paginated = () => root.dataset.readingMode === 'paginated';
  const pageWidth = () => Math.max(1, viewport.getBoundingClientRect().width);
  const pageCount = () => Math.max(1, Math.ceil((viewport.scrollWidth - 1) / pageWidth()));
  const scrolling = () => document.scrollingElement || root;
  const scrollLimit = () => Math.max(0, scrolling().scrollHeight - scrolling().clientHeight);

  function post(message) {
    window.ReactNativeWebView?.postMessage(JSON.stringify({ ...message, documentId: ${JSON.stringify(documentId)} }));
  }

  function measure() {
    if (!paginated()) {
      const top = scrolling().scrollTop;
      const limit = scrollLimit();
      post({ type: 'scrollMetrics', top, limit, layout: true });
      post({ type: 'progress', progress: { mode: 'continuous', fraction: limit ? clamp(top / limit, 0, 1) : 1 } });
      return;
    }
    root.style.setProperty('--page-width', pageWidth() + 'px');
    post({ type: 'layout', pages: pageCount() });
  }

  function showPage(number) {
    viewport.scrollLeft = (number - 1) * pageWidth();
    reveal();
    postLocation();
  }

  function setVars(vars) {
    for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
  }

  // The source is rebuilt when this setting changes, so no text snapshots
  // or hyphenation state are kept in the document.
  function stripHyphens() {
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      node.nodeValue = node.nodeValue.replace(/\u00AD/g, '');
    }
  }

  function setAppearance({ vars, tintMatrix }) {
    const apply = () => {
      setVars(vars);
      root.dataset.tintImages = String(tintMatrix != null);
      if (tintMatrix != null) {
        document.getElementById('reader-image-tint-matrix').setAttribute('values', tintMatrix);
      }
    };
    // Wipe the screen for theme changes (new page background), but not for
    // the first apply and not for tint-only changes. The class names the
    // root element only while the transition runs so page turns keep their
    // own snapshot scope.
    const previousBackground = root.style.getPropertyValue('--page-bg');
    const themeChanged = previousBackground && vars['--page-bg'] != null
      && vars['--page-bg'] !== previousBackground;
    if (!themeChanged || reduceMotion.matches || !document.startViewTransition) {
      apply();
      return;
    }
    root.classList.add('theme-wipe');
    const transition = document.startViewTransition(apply);
    transition.ready.catch(() => {});
    transition.finished.finally(() => root.classList.remove('theme-wipe'));
  }

  function scheduleMeasure() {
    requestAnimationFrame(measure);
  }

  function reveal() {
    delete root.dataset.pending;
  }

  function setFont(font) {
    fontSheet.textContent = font.faces;
    setVars({ '--font-family': font.stack });
    content.getBoundingClientRect();
    document.fonts.ready.then(() => {
      measure();
      post({ type: 'fontReady' });
    });
  }

  function setFlow(next) {
    root.dataset.readingMode = next.readingMode;
    scheduleMeasure();
  }

  // ── digest coordinates ─────────────────────────────────────────────
  // Mirrors src/ai/digest.ts exactly (block set, skipped tags, U+00AD
  // removal, NL-NL separators). Change both sides together.
  const DIGEST_BLOCK = new Set(['p','div','h1','h2','h3','h4','h5','h6','li','dt','dd','blockquote','figure','figcaption','td','th','tr','table','ul','ol','dl','hr','pre','section','header','footer','article','aside','nav']);
  const DIGEST_SKIP = new Set(['style','script','svg','template']);
  const cleanText = (value) => value.replace(/\\u00AD/g, '');

  function digestState() {
    const state = { length: 0, tail: '' };
    state.add = (value) => {
      if (!value) return;
      state.length += value.length;
      state.tail = (state.tail + value).slice(-2);
    };
    state.separate = () => {
      if (state.length > 0 && state.tail !== '\\n\\n') {
        state.length += 2;
        state.tail = '\\n\\n';
      }
    };
    return state;
  }

  function walkDigest(node, state, visitText) {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        visitText(child, state);
      } else if (child.nodeType === 1) {
        const tag = (child.tagName || '').toLowerCase();
        if (DIGEST_SKIP.has(tag)) continue;
        if (DIGEST_BLOCK.has(tag)) state.separate();
        walkDigest(child, state, visitText);
        if (DIGEST_BLOCK.has(tag)) state.separate();
      }
    }
  }

  /** First text node at or after (container, offset); element-safe. */
  function textTarget(container, offset) {
    if (container.nodeType === 3) return { node: container, offset };
    let node = container.childNodes && container.childNodes[offset] ? container.childNodes[offset] : container;
    while (node && node.nodeType !== 3) node = node.childNodes && node.childNodes[0];
    return node && node.nodeType === 3 ? { node, offset: 0 } : null;
  }

  /** Digest offsets of a live range, or null when it holds no text. */
  function digestRange(range) {
    const start = textTarget(range.startContainer, range.startOffset);
    const end = textTarget(range.endContainer, range.endOffset);
    if (!start || !end) return null;
    const state = digestState();
    let charStart = -1;
    let charEnd = -1;
    walkDigest(content, state, (node, st) => {
      const value = cleanText(node.nodeValue || '');
      if (node === start.node) charStart = st.length + cleanText(node.nodeValue.slice(0, start.offset)).length;
      if (node === end.node) charEnd = st.length + cleanText(node.nodeValue.slice(0, end.offset)).length;
      st.add(value);
    });
    if (charStart < 0 || charEnd < 0 || charEnd < charStart) return null;
    return { charStart, charEnd };
  }

  let selectionTimer;
  function reportSelection() {
    const selection = window.getSelection();
    const range = selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const inside = range && content.contains(range.startContainer) && content.contains(range.endContainer);
    const digest = inside ? digestRange(range) : null;
    if (!digest) {
      post({ type: 'selection', text: '', charStart: 0, charEnd: 0, rect: null });
      return;
    }
    const rect = range.getBoundingClientRect();
    post({
      type: 'selection',
      text: range.toString(),
      charStart: digest.charStart,
      charEnd: digest.charEnd,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    });
  }
  document.addEventListener('selectionchange', () => {
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(reportSelection, 120);
  });

  /** Digest offset of the first visible text near the viewport top. */
  /** Digest offset of the first visible text, or of the last visible text. */
  function viewportOffset(fromBottom = false) {
    if (!document.caretRangeFromPoint) return null;
    const box = viewport.getBoundingClientRect();
    const x = innerWidth / 2;
    const top = Math.max(0, box.top);
    const bottom = Math.min(innerHeight, box.bottom);
    const end = fromBottom ? bottom : Math.min(bottom, top + 120);
    const start = fromBottom ? Math.max(top, bottom - 120) + (bottom - Math.max(top, bottom - 120)) % 12 : top + 8;
    for (let y = fromBottom ? end - 4 : start; fromBottom ? y > start : y < end; y += fromBottom ? -12 : 12) {
      const range = document.caretRangeFromPoint(x, y);
      if (!range || range.startContainer.nodeType !== 3 || !content.contains(range.startContainer)) continue;
      const target = textTarget(range.startContainer, range.startOffset);
      if (!target) continue;
      const state = digestState();
      let offset = -1;
      walkDigest(content, state, (node, st) => {
        const value = cleanText(node.nodeValue || '');
        if (offset < 0 && node === target.node) offset = st.length + cleanText(node.nodeValue.slice(0, target.offset)).length;
        st.add(value);
      });
      if (offset >= 0) return offset;
    }
    return null;
  }

  /** Digest offsets ignore soft hyphens; DOM offsets must skip them. */
  function domOffset(value, offset) {
    let counted = 0;
    let index = 0;
    while (index < value.length && counted < offset) {
      if (value[index] !== '\u00AD') counted++;
      index++;
    }
    return index;
  }

  /** Convert a digest offset into a page or continuous scroll coordinate. */
  function resolveOffset(offset) {
    const state = digestState();
    let rect = null;
    walkDigest(content, state, (node, st) => {
      const value = cleanText(node.nodeValue || '');
      if (!rect && offset <= st.length + value.length) {
        const local = Math.max(0, offset - st.length);
        try {
          const range = document.createRange();
          const value = node.nodeValue || '';
          range.setStart(node, Math.min(domOffset(value, local), value.length));
          range.collapse(true);
          const candidate = range.getBoundingClientRect();
          if (candidate.height || candidate.width) rect = candidate;
        } catch (error) { /* Try the next text node. */ }
      }
      st.add(value);
    });
    if (!rect) {
      post(paginated() ? { type: 'offsetPage', page: 1 } : { type: 'offsetScroll', top: 0 });
      return false;
    }
    if (paginated()) {
      const left = rect.left - viewport.getBoundingClientRect().left + viewport.scrollLeft;
      post({ type: 'offsetPage', page: Math.floor(left / pageWidth()) + 1 });
    } else {
      post({ type: 'offsetScroll', top: scrolling().scrollTop + rect.top - parseFloat(getComputedStyle(document.body).paddingTop) });
    }
    return true;
  }

  function resolveAnchor(anchor) {
    const target = document.getElementById(anchor) || document.getElementsByName(anchor)[0];
    if (!target) {
      post(paginated() ? { type: 'anchorPage', page: 1 } : { type: 'anchorScroll', top: 0 });
      return false;
    }
    const rect = target.getBoundingClientRect();
    if (paginated()) {
      const left = rect.left - viewport.getBoundingClientRect().left + viewport.scrollLeft;
      post({ type: 'anchorPage', page: Math.floor(left / pageWidth()) + 1 });
    } else {
      post({ type: 'anchorScroll', top: scrolling().scrollTop + rect.top - parseFloat(getComputedStyle(document.body).paddingTop) });
    }
    return true;
  }

  let locationTimer;
  function postLocation() {
    clearTimeout(locationTimer);
    locationTimer = setTimeout(() => {
      const offset = viewportOffset();
      if (offset == null) return;
      // Spoiler-free mode needs the far edge of the page the reader can see,
      // not just where the page starts.
      const visibleEnd = viewportOffset(true) ?? offset;
      const fraction = paginated()
        ? clamp(viewport.scrollLeft / Math.max(1, viewport.scrollWidth - pageWidth()), 0, 1)
        : clamp(scrolling().scrollTop / Math.max(1, scrollLimit()), 0, 1);
      post({ type: 'location', charOffset: offset, visibleEnd: Math.max(offset, visibleEnd), fraction });
    }, 250);
  }

  // Report document events without interpreting them as navigation.
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a');
    if (link) {
      event.preventDefault();
      const href = link.getAttribute('href') || '';
      if (href && !href.startsWith('javascript:')) post({ type: 'link', href });
    } else if (window.getSelection()?.isCollapsed !== false) {
      post({ type: 'tap', x: event.clientX / innerWidth, y: event.clientY / innerHeight });
    }
  });

  window.addEventListener('scroll', () => {
    if (!paginated()) {
      const top = scrolling().scrollTop;
      const limit = scrollLimit();
      post({ type: 'scrollMetrics', top, limit });
      post({ type: 'progress', progress: { mode: 'continuous', fraction: limit ? clamp(top / limit, 0, 1) : 1 } });
      postLocation();
    }
  }, { passive: true });
  window.addEventListener('resize', scheduleMeasure);
  for (const image of document.images) {
    image.addEventListener('load', scheduleMeasure);
    image.addEventListener('error', scheduleMeasure);
  }

  window.__reader = {
    setFlow,
    setAppearance,
    setFont,
    measure,
    showPage,
    resolveAnchor,
    resolveOffset(target) {
      return resolveOffset(Math.max(0, Number(target) || 0));
    },
    showScroll(top) {
      scrolling().scrollTop = Math.max(0, Number(top) || 0);
      reveal();
      postLocation();
    },
    setLayout(vars) {
      setVars(vars);
      scheduleMeasure();
    },
    digestLength() {
      const state = digestState();
      walkDigest(content, state, (node, st) => st.add(cleanText(node.nodeValue || '')));
      return state.length;
    },
    selectionDigest() {
      const selection = window.getSelection();
      const range = selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      return range && content.contains(range.startContainer) ? digestRange(range) : null;
    },
  };
  if (root.dataset.hyphenate === 'false') stripHyphens();
  measure();
  post({ type: 'ready' });
})();
`;
}
