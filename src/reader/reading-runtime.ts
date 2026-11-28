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
  root.dataset.pageDirection = ${JSON.stringify(_initialFlow.pageDirection)};
  const fontSheet = document.getElementById('reader-font');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const paginated = () => root.dataset.readingMode === 'paginated';
  const pageWidth = () => Math.max(1, viewport.getBoundingClientRect().width);
  const pageCount = () => Math.max(1, Math.ceil((viewport.scrollWidth - 1) / pageWidth()));
  const scrolling = () => document.scrollingElement || root;
  const scrollLimit = () => Math.max(0, scrolling().scrollHeight - scrolling().clientHeight);

  function post(message) {
    window.ReactNativeWebView?.postMessage(JSON.stringify({ navigationRevision, ...message, documentId: ${JSON.stringify(documentId)} }));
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

  function chapterRoot(chapter) {
    for (const section of content.querySelectorAll('[data-chapter]')) {
      if (Number(section.dataset.chapter) === Number(chapter)) return section;
    }
    return null;
  }

  function findChapterTarget(rootNode, anchor) {
    if (!rootNode) return null;
    const pending = [rootNode];
    while (pending.length) {
      const node = pending.shift();
      if (node.nodeType === 1 && node.getAttribute
        && (node.getAttribute('id') === anchor || node.getAttribute('name') === anchor)) return node;
      for (const child of node.childNodes || []) pending.push(child);
    }
    return null;
  }

  function buildPageMap() {
    root.style.setProperty('--page-width', pageWidth() + 'px');
    const pages = pageCount();
    const chapters = new Array(pages).fill(-1);
    const offsets = new Array(pages).fill(0);
    const hasTextOffset = new Array(pages).fill(false);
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

    function collect(node) {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          const raw = child.nodeValue || '';
          const value = cleanText(raw);
          if (value.trim()) {
            // Measure the whole node once to discover its columns, then binary
            // search for the first character on each column. This avoids one
            // DOM Range query per code unit on long text nodes.
            const range = document.createRange();
            range.selectNodeContents(child);
            const touchedPages = new Set();
            for (const rect of range.getClientRects()) {
              if (!rect.width && !rect.height) continue;
              touchedPages.add(clamp(Math.floor((rect.left + viewport.scrollLeft - contentLeft) / pageWidth()), 0, pages - 1));
            }
            const nextTextIndex = (from) => {
              let index = from;
              while (index < raw.length && (raw[index] === '\\u00AD' || (raw.charCodeAt(index) >= 0xdc00 && raw.charCodeAt(index) <= 0xdfff))) index++;
              return index;
            };
            const codePointLength = (index) => {
              const first = raw.charCodeAt(index);
              return first >= 0xd800 && first <= 0xdbff && index + 1 < raw.length
                && raw.charCodeAt(index + 1) >= 0xdc00 && raw.charCodeAt(index + 1) <= 0xdfff ? 2 : 1;
            };
            const characterPage = (index) => {
              const end = Math.min(raw.length, index + codePointLength(index));
              range.setStart(child, index);
              range.setEnd(child, end);
              for (const rect of range.getClientRects()) {
                if (rect.width || rect.height) {
                  return clamp(Math.floor((rect.left + viewport.scrollLeft - contentLeft) / pageWidth()), 0, pages - 1);
                }
              }
              return null;
            };
            for (const page of touchedPages) {
              let low = 0;
              let high = raw.length;
              while (low < high) {
                const mid = Math.floor((low + high) / 2);
                const probe = nextTextIndex(mid);
                if (probe >= raw.length) {
                  high = mid;
                  continue;
                }
                const foundPage = characterPage(probe);
                if (foundPage == null || foundPage >= page) high = mid;
                else low = probe + codePointLength(probe);
              }
              const first = nextTextIndex(low);
              if (first >= raw.length || characterPage(first) !== page) continue;
              if (chapters[page] < 0) chapters[page] = chapter;
              if (!hasTextOffset[page]) {
                offsets[page] = state.length + cleanText(raw.slice(0, first)).length;
                hasTextOffset[page] = true;
              }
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

    // A chapter may begin on a page already owned by the previous one, so its
    // first page is measured from the section element itself.
    for (const section of content.querySelectorAll('[data-chapter]')) {
      const index = Number(section.dataset.chapter);
      const rects = section.getClientRects();
      if (!rects.length) continue;
      let left = Infinity;
      for (const rect of rects) if (rect.width || rect.height) left = Math.min(left, rect.left);
      if (!Number.isFinite(left)) continue;
      const firstPage = clamp(Math.floor((left + viewport.scrollLeft - contentLeft) / pageWidth()), 0, pages - 1);
      chapterFirstPage[index] = firstPage + 1;
      // Section geometry owns image-only and otherwise textless pages too.
      for (const rect of rects) {
        if (!rect.width && !rect.height) continue;
        const first = clamp(Math.floor((rect.left + viewport.scrollLeft - contentLeft) / pageWidth()), 0, pages - 1);
        const last = clamp(Math.floor((rect.right + viewport.scrollLeft - contentLeft - 1) / pageWidth()), first, pages - 1);
        for (let page = first; page <= last; page++) {
          if (chapters[page] < 0) chapters[page] = index;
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
    if (pages && chapters[0] < 0) { chapters[0] = 0; offsets[0] = 0; }

    // Image-only pages still need a chapter-local coordinate. Use the nearest
    // prior text position within that chapter, or the next one for leading
    // image pages. This keeps page offsets ordered for pageOfOffset lookups.
    const hasNeighborOffset = new Array(pages).fill(false);
    let previousChapter = -1;
    let previousOffset = 0;
    for (let i = 0; i < pages; i++) {
      if (hasTextOffset[i]) {
        previousChapter = chapters[i];
        previousOffset = offsets[i];
      } else if (chapters[i] === previousChapter) {
        offsets[i] = previousOffset;
        hasNeighborOffset[i] = true;
      }
    }
    let nextChapter = -1;
    let nextOffset = 0;
    for (let i = pages - 1; i >= 0; i--) {
      if (hasTextOffset[i]) {
        nextChapter = chapters[i];
        nextOffset = offsets[i];
        continue;
      }
      if (!hasNeighborOffset[i] && chapters[i] === nextChapter) {
        offsets[i] = nextOffset;
        hasNeighborOffset[i] = true;
      }
      if (!hasNeighborOffset[i]) offsets[i] = chapterLengths[chapters[i]] || 0;
    }

    pageChapter = chapters;
    pageOffset = offsets;
    post({
      type: 'pages',
      pages,
      chapters,
      offsets,
      textPages: hasTextOffset,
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
  let lastPreviewPage = null;
  let operationToken = 0;
  let activeMotion = null;
  // Animate only when React Native says this command is a fresh user turn.
  let lastAnimKey = -1;
  // Native navigation identity fences delayed gesture and target results.
  let navigationRevision = 0;

  function acceptNavigation(revision) {
    if (revision == null) return true;
    const next = Number(revision);
    if (!Number.isSafeInteger(next) || next < navigationRevision) return false;
    navigationRevision = next;
    return true;
  }

  function invalidateMotion(commitTarget = false) {
    const motion = activeMotion;
    operationToken++;
    clearTimeout(fadeTimer);
    cancelAnimationFrame(snapFrame);
    if (motion?.transition?.skipTransition) {
      try { motion.transition.skipTransition(); } catch (error) { /* A finished transition is already inert. */ }
    }
    activeMotion = null;
    content.style.opacity = '1';
    content.style.transition = '';
    delete root.dataset.turnDirection;
    if (commitTarget && motion) {
      viewport.scrollLeft = (motion.target - 1) * pageWidth();
      postPagePreview(motion.target);
    }
    return motion;
  }

  function cancelForExplicitResolution() {
    const page = drag?.startPage ?? activeMotion?.target ?? pageAtLeft(viewport.scrollLeft);
    drag = null;
    invalidateMotion();
    if (paginated()) {
      viewport.scrollLeft = (page - 1) * pageWidth();
      postPagePreview(page);
    }
    flushDeferredMeasure();
  }

  function showPage(number, animKey, direction, revision) {
    const page = Math.max(1, Number(number) || 1);
    const key = Number.isFinite(Number(animKey)) ? Number(animKey) : -1;
    const explicitNavigation = revision != null ? Number(revision) > navigationRevision : lastAnimKey !== -1 && key > lastAnimKey;
    if (!acceptNavigation(revision)) return;
    // A fresh navigation that actually moves the page animates. Taps, swipes
    // and keyboard turns all land here, so none of them depends on a key
    // having arrived before the page did.
    const animatedNavigation = explicitNavigation
      ? page !== pageAtLeft(viewport.scrollLeft)
      : lastAnimKey !== -1 && key > lastAnimKey;
    const ownedTarget = drag ? drag.startPage : activeMotion?.target;
    const ownedOrigin = drag ? drag.originPage : activeMotion?.originPage;
    if ((drag || activeMotion)
      && !explicitNavigation
      && (page === ownedTarget || page === ownedOrigin)) return;
    if (drag || activeMotion) {
      const cancelledGesture = Boolean(drag || activeMotion?.kind === 'gesture');
      drag = null;
      invalidateMotion();
      if (cancelledGesture) flushDeferredMeasure();
    }

    const left = (page - 1) * pageWidth();
    const animate = animatedNavigation;
    lastAnimKey = key;
    content.style.opacity = '1';
    content.style.transition = '';
    const place = () => {
      viewport.scrollLeft = left;
      lastPreviewPage = Math.max(1, Math.min(page, pageChapter.length || 1));
      reveal();
      postLocation();
    };
    const transition = root.dataset.pageTransition;
    // The first command positions the book; there is no page to slide from.
    if (!animate || reduceMotion.matches || root.dataset.pending != null) {
      place();
      return;
    }
    const motion = { token: ++operationToken, target: page, originPage: pageAtLeft(viewport.scrollLeft), kind: 'native' };
    activeMotion = motion;
    if (transition === 'slide' && document.startViewTransition) {
      root.dataset.turnDirection = direction < 0 ? 'backward' : 'forward';
      const running = document.startViewTransition(() => {
        if (activeMotion === motion && operationToken === motion.token) place();
      });
      motion.transition = running;
      running.ready.catch(() => {});
      running.finished.catch(() => {}).finally(() => {
        if (activeMotion !== motion) return;
        delete root.dataset.turnDirection;
        activeMotion = null;
      });
      return;
    }
    if (transition === 'fade' && document.startViewTransition) {
      // A crossfade snapshot: old and new pages dissolve into each other, so
      // the page never flashes the bare paper colour.
      const running = document.startViewTransition(() => {
        if (activeMotion === motion && operationToken === motion.token) place();
      });
      motion.transition = running;
      running.ready.catch(() => {});
      running.finished.catch(() => {}).finally(() => {
        if (activeMotion !== motion) return;
        activeMotion = null;
      });
      return;
    }
    if (transition !== 'fade') {
      activeMotion = null;
      place();
      return;
    }
    // Without view transitions there is no second layer to cross-dissolve, so
    // dip only slightly: enough to signal the turn, not enough to flash.
    const half = ${Math.round(config.pagination.crossfadeMs / 2)};
    content.style.transition = 'opacity ' + half + 'ms ease-in-out';
    content.style.opacity = '0.75';
    fadeTimer = setTimeout(() => {
      if (activeMotion !== motion || operationToken !== motion.token) return;
      place();
      requestAnimationFrame(() => {
        if (activeMotion !== motion || operationToken !== motion.token) return;
        content.style.transition = 'opacity ' + half + 'ms ease-in-out';
        content.style.opacity = '1';
        fadeTimer = setTimeout(() => {
          if (activeMotion !== motion || operationToken !== motion.token) return;
          content.style.transition = '';
          activeMotion = null;
        }, half);
      });
    }, half);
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

  let measureFrame = null;
  let measureDeferred = false;
  function scheduleMeasure() {
    if (drag || activeMotion?.kind === 'gesture') {
      measureDeferred = true;
      return;
    }
    if (measureFrame !== null) return;
    measureFrame = requestAnimationFrame(() => {
      measureFrame = null;
      if (drag || activeMotion?.kind === 'gesture') {
        measureDeferred = true;
        return;
      }
      measure();
    });
  }

  function flushDeferredMeasure() {
    if (!measureDeferred) return;
    measureDeferred = false;
    scheduleMeasure();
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

  function setFlow(next, revision) {
    if (!acceptNavigation(revision)) return;
    const page = drag?.startPage
      ?? (activeMotion?.kind === 'gesture' ? activeMotion.originPage : activeMotion?.target)
      ?? pageAtLeft(viewport.scrollLeft);
    drag = null;
    invalidateMotion();
    root.dataset.readingMode = next.readingMode;
    root.dataset.pageDirection = next.pageDirection;
    root.dataset.pageTransition = next.pageTransition;
    if (next.readingMode === 'paginated') {
      viewport.scrollLeft = (page - 1) * pageWidth();
      postPagePreview(page);
    }
    measureDeferred = false;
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
    const chapter = chapterOf(start.node);
    walkDigest(chapterRoot(chapter), state, (node, st) => {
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
      chapter: chapterOf(range.startContainer),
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
      const chapter = chapterOf(target.node);
      walkDigest(chapterRoot(chapter), state, (node, st) => {
        const value = cleanText(node.nodeValue || '');
        if (offset < 0 && node === target.node) offset = st.length + cleanText(node.nodeValue.slice(0, target.offset)).length;
        st.add(value);
      });
      if (offset >= 0) return { offset, chapter };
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
  function resolveOffset(offset, chapter, revision) {
    // Native state resolves paginated offsets and sends an absolute page.
    if (paginated()) return true;
    if (!acceptNavigation(revision)) return false;
    const targetChapter = Number(chapter);
    const section = chapterRoot(targetChapter);
    if (!section) return false;
    cancelForExplicitResolution();
    if (!paginated() && offset === 0) {
      // Offset zero names the section start, including any opening artwork
      // before its first text node.
      const sectionRect = section.getBoundingClientRect();
      post({ type: 'offsetScroll', top: scrolling().scrollTop + sectionRect.top - parseFloat(getComputedStyle(document.body).paddingTop), chapter: targetChapter });
      return true;
    }
    const state = digestState();
    let rect = null;
    let lastTextNode = null;
    walkDigest(section, state, (node, st) => {
      const value = cleanText(node.nodeValue || '');
      if (value.trim()) lastTextNode = node;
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
    if (!paginated()) {
      // Saved text offsets can outlive a changed chapter. Clamp past-end
      // positions to its final text, or to the section for image-only chapters.
      if (!rect && lastTextNode) {
        try {
          const range = document.createRange();
          range.setStart(lastTextNode, Math.max(0, (lastTextNode.nodeValue || '').length - 1));
          range.collapse(true);
          const candidate = range.getBoundingClientRect();
          if (candidate.height || candidate.width) rect = candidate;
        } catch (error) { /* Fall back to the section. */ }
      }
      rect ||= section.getBoundingClientRect();
      post({ type: 'offsetScroll', top: scrolling().scrollTop + rect.top - parseFloat(getComputedStyle(document.body).paddingTop), chapter: targetChapter });
    }
    // Paginated offsets are resolved by React Native from the page map.
    return Boolean(rect);
  }

  function resolveAnchor(anchor, chapter, revision) {
    if (!acceptNavigation(revision)) return false;
    cancelForExplicitResolution();
    const section = chapterRoot(chapter);
    const target = findChapterTarget(section, anchor);
    if (!target) {
      if (section) {
        const sectionRect = section.getBoundingClientRect();
        if (paginated()) {
          const left = sectionRect.left + viewport.scrollLeft - viewport.getBoundingClientRect().left;
          post({ type: 'anchorPage', page: Math.floor(left / pageWidth()) + 1, chapter: Number(chapter) });
        } else {
          post({ type: 'anchorScroll', top: scrolling().scrollTop + sectionRect.top - parseFloat(getComputedStyle(document.body).paddingTop), chapter: Number(chapter) });
        }
      } else if (paginated()) post({ type: 'anchorPage', page: 1, chapter: Number(chapter) });
      else post({ type: 'anchorScroll', top: 0, chapter: Number(chapter) });
      return false;
    }
    const rect = target.getBoundingClientRect();
    if (paginated()) {
      const left = rect.left + viewport.scrollLeft - viewport.getBoundingClientRect().left;
      post({ type: 'anchorPage', page: Math.floor(left / pageWidth()) + 1, chapter: chapterOf(target) });
    } else {
      post({ type: 'anchorScroll', top: scrolling().scrollTop + rect.top - parseFloat(getComputedStyle(document.body).paddingTop) });
    }
    return true;
  }

  let locationTimer;
  function visibleSectionLocation() {
    const box = viewport.getBoundingClientRect();
    const top = Math.max(0, box.top);
    const bottom = Math.min(innerHeight, box.bottom);
    if (bottom <= top) return null;
    const center = (top + bottom) / 2;
    let best = null;
    let bestOverlap = 0;
    for (const section of content.querySelectorAll('[data-chapter]')) {
      const chapter = Number(section.dataset.chapter);
      const rect = section.getBoundingClientRect();
      const overlap = Math.max(0, Math.min(bottom, rect.bottom) - Math.max(top, rect.top));
      if (overlap <= 0) continue;
      if (rect.top <= center && rect.bottom >= center) return { chapter, offset: 0 };
      if (overlap > bestOverlap) {
        best = { chapter, offset: 0 };
        bestOverlap = overlap;
      }
    }
    return best;
  }

  function postLocation() {
    clearTimeout(locationTimer);
    const locationRevision = navigationRevision;
    locationTimer = setTimeout(() => {
      // A drag preview is not a committed native position. Settlement will
      // schedule a fresh report after the final page has been selected.
      if (paginated() && (drag || activeMotion?.kind === 'gesture')) return;
      const caretLocation = viewportOffset();
      let location;
      let visibleEnd;
      if (paginated()) {
        const index = clamp(Math.round(viewport.scrollLeft / pageWidth()), 0, pageChapter.length - 1);
        const mapped = pageChapter.length ? { chapter: pageChapter[index], offset: pageOffset[index] || 0 } : null;
        // The page map is authoritative when the visible column has no text,
        // and prevents a caret probe from borrowing text in an adjacent section.
        location = caretLocation && (!mapped || caretLocation.chapter === mapped.chapter) ? caretLocation : mapped;
        if (!location) return;
        const endLocation = viewportOffset(true);
        visibleEnd = caretLocation === location && endLocation && endLocation.chapter === location.chapter
          ? endLocation.offset : location.offset;
      } else {
        const sectionLocation = visibleSectionLocation();
        location = caretLocation && (!sectionLocation || caretLocation.chapter === sectionLocation.chapter)
          ? caretLocation : sectionLocation;
        if (!location) return;
        const endLocation = viewportOffset(true);
        visibleEnd = caretLocation === location && endLocation && endLocation.chapter === location.chapter
          ? endLocation.offset : location.offset;
      }
      const fraction = paginated()
        ? clamp(viewport.scrollLeft / Math.max(1, viewport.scrollWidth - pageWidth()), 0, 1)
        : clamp(scrolling().scrollTop / Math.max(1, scrollLimit()), 0, 1);
      post({ type: 'location', chapter: location.chapter, charOffset: location.offset, visibleEnd: Math.max(location.offset, visibleEnd), fraction, navigationRevision: locationRevision });
    }, 250);
  }

  // ── interactive page drag ──────────────────────────────────────────
  // Paginated pages follow the finger; releasing either settles on the next
  // page, settles back, or asks React Native to change chapter at an edge.
  let drag = null;
  let snapFrame;
  const SNAP_MS = ${config.pagination.slideMs};

  function settleTo(page, done, originPage) {
    cancelAnimationFrame(snapFrame);
    const left = (page - 1) * pageWidth();
    const from = viewport.scrollLeft;
    const distance = left - from;
    const motion = { token: ++operationToken, target: page, originPage, kind: 'gesture' };
    activeMotion = motion;
    const finish = () => {
      if (activeMotion !== motion || operationToken !== motion.token) return;
      viewport.scrollLeft = left;
      postPagePreview(page);
      activeMotion = null;
      content.style.opacity = '1';
      content.style.transition = '';
      done();
      flushDeferredMeasure();
    };
    postPagePreview(page);
    if (!distance || root.dataset.pageTransition === 'instant' || reduceMotion.matches) { finish(); return; }
    if (root.dataset.pageTransition === 'fade') {
      const halfFade = ${Math.round(config.pagination.crossfadeMs / 2)};
      content.style.transition = 'opacity ' + halfFade + 'ms ease-out';
      content.style.opacity = '0';
      fadeTimer = setTimeout(() => {
        if (activeMotion !== motion || operationToken !== motion.token) return;
        viewport.scrollLeft = left;
        requestAnimationFrame(() => {
          if (activeMotion !== motion || operationToken !== motion.token) return;
          content.style.transition = 'opacity ' + halfFade + 'ms ease-in';
          content.style.opacity = '1';
          fadeTimer = setTimeout(() => {
            if (activeMotion !== motion || operationToken !== motion.token) return;
            content.style.transition = '';
            finish();
          }, halfFade);
        });
      }, halfFade);
      return;
    }
    const started = performance.now();
    const step = (now) => {
      if (activeMotion !== motion || operationToken !== motion.token) return;
      const progress = Math.max(0, Math.min(1, (now - started) / SNAP_MS));
      // Smoothstep: zero velocity at both ends, so the snap eases out of the
      // finger and settles instead of stopping abruptly.
      const eased = progress * progress * (3 - 2 * progress);
      viewport.scrollLeft = from + distance * eased;
      postPagePreview(pageAtLeft(viewport.scrollLeft));
      if (progress < 1) snapFrame = requestAnimationFrame(step);
      else finish();
    };
    snapFrame = requestAnimationFrame(step);
  }

  function pageAtLeft(left) {
    return clamp(Math.round(left / pageWidth()) + 1, 1, pageChapter.length || 1);
  }

  function postPagePreview(page) {
    const pages = pageChapter.length || 1;
    const normalized = clamp(page, 1, pages);
    if (lastPreviewPage === normalized) return;
    lastPreviewPage = normalized;
    post({ type: 'pagePreview', page: normalized, pages, navigationRevision });
  }

  function cancelGestureToOrigin() {
    const page = drag?.startPage ?? activeMotion?.originPage ?? pageAtLeft(viewport.scrollLeft);
    const hadGesture = Boolean(drag || activeMotion?.kind === 'gesture');
    drag = null;
    invalidateMotion();
    if (paginated()) {
      viewport.scrollLeft = (page - 1) * pageWidth();
      postPagePreview(page);
      if (hadGesture) post({ type: 'pageSettled', page, navigationRevision });
      flushDeferredMeasure();
    }
  }

  document.addEventListener('touchstart', (event) => {
    if (!paginated() || event.touches.length !== 1 || window.getSelection()?.isCollapsed === false) {
      if (drag) cancelGestureToOrigin();
      else if (activeMotion?.kind === 'gesture') cancelGestureToOrigin();
      return;
    }
    if (drag) cancelGestureToOrigin();
    suppressedClick = null;
    // A new gesture starts from the interrupted snap's destination, never its
    // transient scroll position. Invalidation fences its pending frame/timer.
    const startPage = activeMotion?.target ?? pageAtLeft(viewport.scrollLeft);
    const originPage = activeMotion?.originPage ?? startPage;
    if (activeMotion) invalidateMotion(true);
    drag = {
      navigationRevision,
      x: event.touches[0].clientX,
      y: event.touches[0].clientY,
      start: viewport.scrollLeft,
      startPage,
      originPage,
      moved: 0,
      lastPrimary: root.dataset.pageDirection === 'vertical' ? event.touches[0].clientY : event.touches[0].clientX,
      lastX: event.touches[0].clientX,
      lastY: event.touches[0].clientY,
      lastAt: performance.now(),
      velocity: 0,
    };
  }, { passive: true });

  document.addEventListener('touchmove', (event) => {
    if (!drag) return;
    if (event.touches.length !== 1) { cancelGestureToOrigin(); return; }
    const touch = event.touches[0];
    const dx = touch.clientX - drag.x;
    const dy = touch.clientY - drag.y;
    const vertical = root.dataset.pageDirection === 'vertical';
    const primary = vertical ? dy : dx;
    const cross = vertical ? dx : dy;
    if (Math.abs(cross) > Math.abs(primary) && Math.abs(cross) > 12) {
      cancelGestureToOrigin();
      return;
    }
    drag.moved = primary;
    const primaryPosition = vertical ? touch.clientY : touch.clientX;
    const now = performance.now();
    drag.velocity = (primaryPosition - drag.lastPrimary) / Math.max(1, now - drag.lastAt);
    drag.lastPrimary = primaryPosition;
    drag.lastX = touch.clientX;
    drag.lastY = touch.clientY;
    drag.lastAt = now;
    if (root.dataset.pageTransition === 'slide') {
      viewport.scrollLeft = drag.start - primary;
      postPagePreview(pageAtLeft(viewport.scrollLeft));
    }
    if (event.cancelable) event.preventDefault();
  }, { passive: false });

  let suppressedClick = null;
  function endDrag(cancelled, releaseTouch) {
    const gesture = drag;
    drag = null;
    if (!gesture) return;
    const width = pageWidth();
    const distance = cancelled ? 0 : -gesture.moved;
    // Finger velocity becomes a scroll delta, capped so one fast flick cannot
    // skip more than a page.
    const velocityAge = Math.max(0, performance.now() - gesture.lastAt);
    const recentVelocity = velocityAge < 100
      ? gesture.velocity * (1 - velocityAge / 100)
      : 0;
    const momentum = cancelled ? 0 : clamp(-recentVelocity * width * 0.35, -width * 0.6, width * 0.6);
    const travel = distance + momentum;
    const from = gesture.startPage;
    if (cancelled || (Math.abs(travel) < width * 0.2 && Math.abs(gesture.moved) < width * 0.25)) {
      settleTo(from, () => {
        post({ type: 'pageSettled', page: from, navigationRevision: gesture.navigationRevision });
        postLocation();
      }, from);
      return;
    }
    // A turn accepted by either distance or recent momentum also generates a
    // synthetic click on some WebKit versions, even for a short finger travel.
    suppressedClick = {
      x: releaseTouch?.clientX ?? gesture.lastX,
      y: releaseTouch?.clientY ?? gesture.lastY,
      expires: performance.now() + 450,
    };
    // travel is a scroll delta: positive means the strip moved forward.
    const forward = travel > 0;
    const target = forward ? from + 1 : from - 1;
    if (target < 1 || target > (pageChapter.length || 1)) {
      // Beyond the book: show the edge page and stop there.
      const edgePage = clamp(target, 1, pageChapter.length || 1);
      settleTo(edgePage, () => post({ type: 'pageSettled', page: edgePage, navigationRevision: gesture.navigationRevision }), from);
      return;
    }
    settleTo(target, () => {
      post({ type: 'pageSettled', page: target, navigationRevision: gesture.navigationRevision });
      postLocation();
    }, from);
  }

  document.addEventListener('touchend', (event) => endDrag(false, event.changedTouches?.[0]));
  document.addEventListener('touchcancel', (event) => endDrag(true, event.changedTouches?.[0]));

  // Report document events without interpreting them as navigation.
  document.addEventListener('click', (event) => {
    if (suppressedClick) {
      const suppression = suppressedClick;
      suppressedClick = null;
      const closeToRelease = Math.abs(event.clientX - suppression.x) < 36
        && Math.abs(event.clientY - suppression.y) < 36;
      if (performance.now() <= suppression.expires && closeToRelease) {
        event.preventDefault();
        event.stopImmediatePropagation?.();
        return;
      }
    }
    const link = event.target.closest?.('a');
    if (link) {
      event.preventDefault();
      const href = link.getAttribute('href') || '';
      if (href && !href.startsWith('javascript:')) post({ type: 'link', href, chapter: chapterOf(link) });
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
    resolveOffset(target, chapter, revision) {
      return resolveOffset(Math.max(0, Number(target) || 0), chapter, revision);
    },
    showScroll(top, revision, commandRevision) {
      if (paginated() || !acceptNavigation(revision)) return;
      scrolling().scrollTop = Math.max(0, Number(top) || 0);
      reveal();
      if (commandRevision != null) post({ type: 'scrollApplied', commandRevision });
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
