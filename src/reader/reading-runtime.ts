import config from '@/theme/config.json';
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

  // ── the book's page map ───────────────────────────────────────────
  // Built once per layout revision over the whole strip. Each page records the
  // chapter it belongs to and the chapter-local digest offset of its first
  // text, which is the same coordinate the AI and saved positions use.
  let pageChapter = [];
  let pageOffset = [];
  let chapterFirstPage = [];
  let chapterLengths = [];

  function chapterOf(node) {
    let current = node;
    while (current && current !== content) {
      if (current.nodeType === 1 && current.dataset && current.dataset.chapter != null) {
        return Number(current.dataset.chapter);
      }
      current = current.parentNode;
    }
    return -1;
  }

  function buildPageMap() {
    root.style.setProperty('--page-width', pageWidth() + 'px');
    const pages = pageCount();
    const chapters = new Array(pages).fill(-1);
    const offsets = new Array(pages).fill(0);
    chapterFirstPage = [];
    chapterLengths = [];
    const contentLeft = viewport.getBoundingClientRect().left;
    let chapter = -1;
    let state = digestState();

    walkSections(content);

    function walkSections(node) {
      for (const child of node.childNodes) {
        if (child.nodeType === 1 && child.dataset && child.dataset.chapter != null) {
          chapter = Number(child.dataset.chapter);
          state = digestState();
          collect(child);
          chapterLengths[chapter] = state.length;
          continue;
        }
        if (child.nodeType === 1 || child.nodeType === 9) walkSections(child);
      }
    }

    function markPage(index) {
      if (index < 0 || index >= pages) return;
      if (chapters[index] < 0) {
        chapters[index] = chapter;
        offsets[index] = state.length;
        if (chapterFirstPage[chapter] == null) chapterFirstPage[chapter] = index + 1;
      }
    }

    function collect(node) {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          const value = cleanText(child.nodeValue || '');
          if (value.trim()) {
            const range = document.createRange();
            range.selectNodeContents(child);
            for (const rect of range.getClientRects()) {
              if (!rect.width && !rect.height) continue;
              markPage(clamp(Math.floor((rect.left - contentLeft) / pageWidth()), 0, pages - 1));
            }
          }
          state.add(value);
        } else if (child.nodeType === 1) {
          const tag = (child.tagName || '').toLowerCase();
          if (DIGEST_SKIP.has(tag)) continue;
          if (DIGEST_BLOCK.has(tag)) state.separate();
          collect(child);
          if (DIGEST_BLOCK.has(tag)) state.separate();
        }
      }
    }

    // A page with no text of its own (an illustration, a gap) inherits the
    // next page's chapter and offset so every page maps to something readable.
    for (let i = pages - 1; i >= 0; i--) {
      if (chapters[i] < 0) {
        const next = i + 1 < pages ? { chapter: chapters[i + 1], offset: offsets[i + 1] } : null;
        chapters[i] = next ? next.chapter : chapter;
        offsets[i] = next ? next.offset : (chapterLengths[chapter] || 0);
      }
    }
    if (pages) { chapters[0] = chapters[0] < 0 ? 0 : chapters[0]; offsets[0] = 0; }

    pageChapter = chapters;
    pageOffset = offsets;
    post({
      type: 'pages',
      pages,
      chapters,
      offsets,
      chapterFirstPage,
      chapterLengths,
    });
  }

  function measure() {
    if (!paginated()) {
      const top = scrolling().scrollTop;
      const limit = scrollLimit();
      post({ type: 'scrollMetrics', top, limit, layout: true });
      post({ type: 'progress', progress: { mode: 'continuous', fraction: limit ? clamp(top / limit, 0, 1) : 1 } });
      return;
    }
    buildPageMap();
  }

  let fadeTimer;
  // Animate only when React Native says this command is a fresh user turn.
  let lastAnimKey = -1;
  function showPage(number, animKey, direction) {
    const left = (number - 1) * pageWidth();
    const key = Number.isFinite(Number(animKey)) ? Number(animKey) : -1;
    const animate = lastAnimKey !== -1 && key > lastAnimKey;
    if (lastAnimKey === -1) lastAnimKey = key;
    lastAnimKey = key;
    clearTimeout(fadeTimer);
    const place = () => {
      viewport.scrollLeft = left;
      reveal();
      postLocation();
    };
    const transition = root.dataset.pageTransition;
    if (!animate || reduceMotion.matches) {
      place();
      return;
    }
    if (transition === 'slide' && document.startViewTransition) {
      root.dataset.turnDirection = direction < 0 ? 'backward' : 'forward';
      const running = document.startViewTransition(place);
      running.ready.catch(() => {});
      running.finished.catch(() => {}).finally(() => { delete root.dataset.turnDirection; });
      return;
    }
    if (transition !== 'fade') {
      place();
      return;
    }
    content.style.transition = 'opacity ${Math.round(config.pagination.crossfadeMs / 2)}ms ease-out';
    content.style.opacity = '0';
    fadeTimer = setTimeout(() => {
      place();
      requestAnimationFrame(() => {
        content.style.transition = 'opacity ${Math.round(config.pagination.crossfadeMs / 2)}ms ease-in';
        content.style.opacity = '1';
      });
    }, ${Math.round(config.pagination.crossfadeMs / 2)});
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

  /** The chapter that owns the visible page. */
  function currentChapter() {
    if (!pageChapter.length) return 0;
    const index = clamp(Math.round(viewport.scrollLeft / pageWidth()), 0, pageChapter.length - 1);
    return pageChapter[index];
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
    root.dataset.pageTransition = next.pageTransition;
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
    if (rect && !paginated()) {
      post({ type: 'offsetScroll', top: scrolling().scrollTop + rect.top - parseFloat(getComputedStyle(document.body).paddingTop) });
    }
    // Paginated offsets are resolved by React Native from the page map.
    return Boolean(rect);
  }

  function resolveAnchor(anchor) {
    const target = document.getElementById(anchor) || document.getElementsByName(anchor)[0];
    if (!target) {
      if (paginated()) post({ type: 'anchorPage', page: 1 });
      else post({ type: 'anchorScroll', top: 0 });
      return false;
    }
    const rect = target.getBoundingClientRect();
    if (paginated()) {
      const left = rect.left - viewport.getBoundingClientRect().left;
      post({ type: 'anchorPage', page: Math.floor(left / pageWidth()) + 1, chapter: chapterOf(target) });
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

  // ── interactive page drag ──────────────────────────────────────────
  // Paginated pages follow the finger; releasing either settles on the next
  // page, settles back, or asks React Native to change chapter at an edge.
  let drag = null;
  let snapFrame;
  const SNAP_MS = ${config.pagination.slideMs};

  function settleTo(left, done) {
    cancelAnimationFrame(snapFrame);
    const from = viewport.scrollLeft;
    const distance = left - from;
    if (!distance) { done(); return; }
    const started = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - started) / SNAP_MS);
      const eased = 1 - Math.pow(1 - progress, 3);
      viewport.scrollLeft = from + distance * eased;
      if (progress < 1) snapFrame = requestAnimationFrame(step);
      else done();
    };
    snapFrame = requestAnimationFrame(step);
  }

  function pageAtLeft(left) {
    return clamp(Math.round(left / pageWidth()) + 1, 1, pageChapter.length || 1);
  }

  document.addEventListener('touchstart', (event) => {
    if (!paginated() || event.touches.length !== 1 || window.getSelection()?.isCollapsed === false) {
      drag = null;
      return;
    }
    cancelAnimationFrame(snapFrame);
    drag = {
      x: event.touches[0].clientX,
      y: event.touches[0].clientY,
      start: viewport.scrollLeft,
      moved: 0,
      // Seed the velocity sample with the touch origin, not with 0.
      lastX: event.touches[0].clientX,
      lastAt: performance.now(),
      velocity: 0,
    };
  }, { passive: true });

  document.addEventListener('touchmove', (event) => {
    if (!drag || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - drag.x;
    const dy = touch.clientY - drag.y;
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 12) { drag = null; return; }
    drag.moved = dx;
    const now = performance.now();
    drag.velocity = (touch.clientX - drag.lastX) / Math.max(1, now - drag.lastAt);
    drag.lastX = touch.clientX;
    drag.lastAt = now;
    viewport.scrollLeft = drag.start - dx;
    if (event.cancelable) event.preventDefault();
  }, { passive: false });

  function endDrag(cancelled) {
    const gesture = drag;
    drag = null;
    if (!gesture) return;
    const width = pageWidth();
    const distance = cancelled ? 0 : -gesture.moved;
    // Finger velocity becomes a scroll delta, capped so one fast flick cannot
    // skip more than a page.
    const momentum = clamp(-(gesture.velocity || 0) * width * 0.35, -width * 0.6, width * 0.6);
    const travel = distance + momentum;
    const from = pageAtLeft(gesture.start);
    if (Math.abs(travel) < width * 0.2 && Math.abs(gesture.moved) < width * 0.25) {
      settleTo((from - 1) * width, () => postLocation());
      return;
    }
    // travel is a scroll delta: positive means the strip moved forward.
    const forward = travel > 0;
    const target = forward ? from + 1 : from - 1;
    if (target < 1 || target > (pageChapter.length || 1)) {
      // Beyond the book: show the edge page and stop there.
      settleTo((clamp(target, 1, pageChapter.length || 1) - 1) * width, () => postLocation());
      return;
    }
    settleTo((target - 1) * width, () => {
      post({ type: 'turnIntent', direction: forward ? 1 : -1 });
      postLocation();
    });
  }

  document.addEventListener('touchend', () => endDrag(false));
  document.addEventListener('touchcancel', () => endDrag(true));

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
    setImages(entries) {
      for (const entry of entries) {
        for (const image of content.querySelectorAll('img[data-src="' + entry.path.replace(/"/g, '') + '"]')) {
          if (image.getAttribute('src') !== entry.dataUrl) image.setAttribute('src', entry.dataUrl);
        }
      }
    },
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
