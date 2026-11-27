import config from '@/theme/config.json';
import type { ReadingFlow } from './preferences';

export type ReadingProgress =
  | { mode: 'continuous'; fraction: number }
  | { mode: 'paginated'; page: number; pages: number };

// This script runs inside the WebView. CSS columns lay out the same pages
// for both swipe directions; only the gesture axis changes.
export function readingRuntime(initialFlow: ReadingFlow): string {
  return `
(() => {
  const swipeThreshold = ${config.pagination.swipeThreshold};
  let flow = ${JSON.stringify(initialFlow)};
  const root = document.documentElement;
  const viewport = document.getElementById('reader-scroll');
  const content = document.getElementById('reader-content');
  const fontSheet = document.getElementById('reader-font');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const paginated = () => flow.readingMode === 'paginated';
  const pageWidth = () => Math.max(1, viewport.clientWidth);
  const pageCount = () => Math.max(1, Math.ceil(viewport.scrollWidth / pageWidth()));
  const scrolling = () => document.scrollingElement || root;
  const scrollLimit = () => Math.max(0, scrolling().scrollHeight - scrolling().clientHeight);
  let page = 1;
  let pageTransition;
  let touch;
  let ignoreClickUntil = 0;
  let flowFrame;
  let lastProgressKey = '';
  let appearanceApplied = false;
  // Chapter boundaries: the runtime asks the app for the neighbouring
  // document; the app swaps the WebView source and passes a start position.
  let chapterRequested = false;
  // A link target (chapter.xhtml#anchor) to scroll to once layout settles.
  let pendingAnchor = root.dataset.anchor || '';
  // Backwards navigation lands on the chapter's last page and stays there
  // until the reader interacts, even as fonts and images settle the layout.
  let pinToEnd = root.dataset.startAt === 'end';
  // An AI position link: keep re-applying the digest offset while fonts and
  // images settle the layout, until the reader touches the page.
  let pendingOffset = -1;

  function post(message) {
    window.ReactNativeWebView?.postMessage(JSON.stringify(message));
  }

  function reportProgress() {
    const progress = paginated()
      ? { mode: 'paginated', page, pages: pageCount() }
      : { mode: 'continuous', fraction: scrollLimit() ? clamp(scrolling().scrollTop / scrollLimit(), 0, 1) : 1 };
    // The footer displays whole percentages. Do not rerender the native
    // reader on every scroll frame when the displayed value has not changed.
    const key = progress.mode === 'paginated'
      ? 'page:' + progress.page + ':' + progress.pages
      : 'scroll:' + Math.round(progress.fraction * 100);
    if (key !== lastProgressKey) {
      lastProgressKey = key;
      post({ type: 'progress', progress });
    }
  }

  function showPage(number) {
    page = clamp(number, 1, pageCount());
    viewport.scrollLeft = (page - 1) * pageWidth();
    reportProgress();
    postLocation();
  }

  async function turn(delta) {
    if (!paginated() || pageTransition) return;
    pinToEnd = false;
    pendingOffset = -1;
    pendingAnchor = '';
    const pages = pageCount();
    if (page + delta > pages) return requestChapter(1);
    if (page + delta < 1) return requestChapter(-1);
    const target = page + delta;
    if (target === page) return;
    if (flow.pageTransition === 'instant' || reduceMotion.matches || !document.startViewTransition) {
      showPage(target);
      return;
    }

    // Capture both pages and blend them at once, without a blank frame.
    const transition = document.startViewTransition(() => {
      if (pageTransition === transition && paginated()) showPage(target);
    });
    pageTransition = transition;
    // A skipped transition rejects ready but can still apply the page change.
    transition.ready.catch(() => {});
    try {
      await transition.finished;
    } finally {
      if (pageTransition === transition) pageTransition = undefined;
    }
  }

  function setVars(vars) {
    for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
  }

  // Hyphenation is baked into the source as U+00AD. Engines disagree on
  // whether hyphens:none suppresses those characters (WebKit often does
  // not), so the toggle strips and restores them physically. Node values are
  // kept so toggling back costs one array pass, not a re-bake.
  let shyStripped = false;
  const shyOriginals = [];

  function applyHyphens(on) {
    if (on === !shyStripped) return;
    if (on) {
      for (const [node, value] of shyOriginals) node.nodeValue = value;
      shyOriginals.length = 0;
      shyStripped = false;
    } else {
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.nodeValue.indexOf('\u00AD') !== -1) {
          shyOriginals.push([node, node.nodeValue]);
          node.nodeValue = node.nodeValue.replace(/\u00AD/g, '');
        }
      }
      shyStripped = true;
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
    const themeChanged = appearanceApplied
      && vars['--page-bg'] != null
      && vars['--page-bg'] !== root.style.getPropertyValue('--page-bg');
    appearanceApplied = true;
    if (!themeChanged || reduceMotion.matches || !document.startViewTransition) {
      apply();
      return;
    }
    root.classList.add('theme-wipe');
    const transition = document.startViewTransition(apply);
    transition.ready.catch(() => {});
    transition.finished.finally(() => root.classList.remove('theme-wipe'));
  }

  function requestChapter(direction) {
    if (chapterRequested) return;
    chapterRequested = true;
    post({ type: 'chapter', direction });
    // A request that cannot be honoured (first or last chapter) must not
    // latch: allow another gesture shortly after.
    setTimeout(() => { chapterRequested = false; }, 600);
  }

  /** Arriving backwards opens on the chapter's last page. */
  function setStart(mode) {
    pinToEnd = mode === 'end';
    remeasure();
  }

  /** Scroll to the element a link pointed at; false when it is gone. */
  function applyAnchor() {
    if (!pendingAnchor) return false;
    const target = document.getElementById(pendingAnchor)
      || document.getElementsByName(pendingAnchor)[0];
    if (!target) {
      pendingAnchor = '';
      return false;
    }
    if (paginated()) {
      const left = target.getBoundingClientRect().left
        - viewport.getBoundingClientRect().left + viewport.scrollLeft;
      showPage(Math.floor(left / pageWidth()) + 1);
    } else {
      scrolling().scrollTop += target.getBoundingClientRect().top
        - parseFloat(getComputedStyle(document.body).paddingTop);
      reportProgress();
    }
    return true;
  }

  function remeasure() {
    if (applyAnchor()) return;
    if (pendingOffset >= 0 && applyOffset(pendingOffset)) return;
    if (paginated()) {
      if (pinToEnd) page = pageCount();
      showPage(page);
    } else {
      if (pinToEnd) scrolling().scrollTop = scrollLimit();
      reportProgress();
    }
  }

  let layoutFrame;
  function scheduleRemeasure() {
    cancelAnimationFrame(layoutFrame);
    layoutFrame = requestAnimationFrame(remeasure);
  }

  function reveal() {
    delete root.dataset.pending;
  }

  function setFont(font) {
    fontSheet.textContent = font.faces;
    setVars({ '--font-family': font.stack });
    // Trigger font loading before waiting for the new metrics.
    content.getBoundingClientRect();
    reveal();
    scheduleRemeasure();
    document.fonts.ready.then(scheduleRemeasure);
  }

  // Save the text nearest the top of the visible page before changing flow.
  function readingAnchor() {
    if (!document.caretRangeFromPoint) return null;
    const box = viewport.getBoundingClientRect();
    const x = innerWidth / 2;
    const start = Math.max(0, box.top);
    const end = Math.min(innerHeight, box.bottom, start + 120);
    for (let y = start + 8; y < end; y += 12) {
      const range = document.caretRangeFromPoint(x, y);
      if (!range || range.startContainer.nodeType !== Node.TEXT_NODE || !content.contains(range.startContainer)) continue;
      const rect = range.getBoundingClientRect();
      if (rect.height && rect.top >= start && rect.bottom <= innerHeight && rect.left >= 0 && rect.left <= innerWidth) return range;
    }
    return null;
  }

  function setFlow(next) {
    if (flow.readingMode === next.readingMode) {
      flow = next;
      return;
    }

    const anchor = readingAnchor();
    const fraction = paginated()
      ? (page - 1) / Math.max(1, pageCount() - 1)
      : scrolling().scrollTop / Math.max(1, scrollLimit());
    flow = next;
    pageTransition?.skipTransition();
    pageTransition = undefined;
    root.dataset.readingMode = flow.readingMode;
    cancelAnimationFrame(flowFrame);
    flowFrame = requestAnimationFrame(() => {
      // Read the new layout together, then update scrolling once. This avoids
      // forcing repeated synchronous layouts of the chapter's SVG figures.
      const rect = anchor?.getBoundingClientRect();
      if (paginated()) {
        const target = rect?.height
          ? Math.floor((rect.left - viewport.getBoundingClientRect().left + viewport.scrollLeft) / pageWidth()) + 1
          : Math.round(fraction * (pageCount() - 1)) + 1;
        scrolling().scrollTop = 0;
        showPage(target);
      } else {
        const target = rect?.height
          ? scrolling().scrollTop + rect.top - parseFloat(getComputedStyle(document.body).paddingTop)
          : fraction * scrollLimit();
        viewport.scrollLeft = 0;
        scrolling().scrollTop = target;
        reportProgress();
      }
    });
  }

  function hasSelection() {
    return window.getSelection()?.isCollapsed === false;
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
  let selectionPosted = false;
  function reportSelection() {
    const selection = window.getSelection();
    const range = selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const inside = range && content.contains(range.startContainer) && content.contains(range.endContainer);
    const digest = inside ? digestRange(range) : null;
    if (!digest) {
      if (selectionPosted) {
        selectionPosted = false;
        post({ type: 'selection', text: '', charStart: 0, charEnd: 0, rect: null });
      }
      return;
    }
    selectionPosted = true;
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

  /** Jump to a digest offset; the position sticks until the reader touches. */
  function applyOffset(offset) {
    const state = digestState();
    let found = null;
    walkDigest(content, state, (node, st) => {
      const value = cleanText(node.nodeValue || '');
      if (!found && offset <= st.length + value.length) {
        found = { node, local: Math.max(0, offset - st.length) };
      }
      st.add(value);
    });
    if (!found) return false;
    const range = document.createRange();
    try {
      range.setStart(found.node, Math.min(found.local, (found.node.nodeValue || '').length));
      range.collapse(true);
    } catch (error) {
      return false;
    }
    const rect = range.getBoundingClientRect();
    if (!rect.height && !rect.width) return false;
    if (paginated()) {
      const left = rect.left - viewport.getBoundingClientRect().left + viewport.scrollLeft;
      showPage(Math.floor(left / pageWidth()) + 1);
    } else {
      scrolling().scrollTop += rect.top - parseFloat(getComputedStyle(document.body).paddingTop);
      reportProgress();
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
        ? (page - 1) / Math.max(1, pageCount() - 1)
        : clamp(scrolling().scrollTop / Math.max(1, scrollLimit()), 0, 1);
      post({ type: 'location', charOffset: offset, visibleEnd: Math.max(offset, visibleEnd), fraction });
    }, 250);
  }

  function continuousEdges() {
    const limit = scrollLimit();
    const top = clamp(scrolling().scrollTop, 0, limit);
    const tolerance = 8;
    return { atTop: top <= tolerance, atEnd: limit - top <= tolerance };
  }

  document.addEventListener('touchstart', (event) => {
    // Let the reader move away from the landing position as layout settles.
    pinToEnd = false;
    pendingOffset = -1;
    pendingAnchor = '';
    touch = event.touches.length === 1
      ? { point: event.touches[0], edges: paginated() ? null : continuousEdges() }
      : null;
  }, { passive: true });
  document.addEventListener('touchcancel', () => { touch = null; });
  document.addEventListener('touchend', (event) => {
    const gesture = touch;
    touch = null;
    if (!gesture || event.touches.length || hasSelection()) return;
    const start = gesture.point;
    const end = Array.from(event.changedTouches).find((item) => item.identifier === start.identifier);
    if (!end) return;
    const dx = end.clientX - start.clientX;
    const dy = end.clientY - start.clientY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < swipeThreshold) return;
    ignoreClickUntil = Date.now() + 350;
    if (!paginated()) {
      // Reaching an edge is ordinary scrolling. Turn only on an outward
      // swipe that began at that edge. A chapter that fits has both edges.
      const vertical = Math.abs(dy) > Math.abs(dx) * 1.5;
      if (!vertical || Math.abs(dy) < swipeThreshold || !gesture.edges) return;
      const { atTop, atEnd } = continuousEdges();
      if (dy > 0 && gesture.edges.atTop && atTop) requestChapter(-1);
      else if (dy < 0 && gesture.edges.atEnd && atEnd) requestChapter(1);
      return;
    }
    const vertical = flow.pageDirection === 'vertical';
    const along = vertical ? dy : dx;
    const across = vertical ? dx : dy;
    if (Math.abs(along) >= swipeThreshold && Math.abs(along) > Math.abs(across)) {
      turn(along < 0 ? 1 : -1);
    }
  }, { passive: true });

  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a');
    if (link) {
      event.preventDefault();
      const href = link.getAttribute('href') || '';
      // The app knows the spine: it opens external links and resolves the rest.
      if (href && !href.startsWith('javascript:')) post({ type: 'link', href });
      return;
    }
    if (Date.now() < ignoreClickUntil || hasSelection()) return;
    if (paginated()) {
      const vertical = flow.pageDirection === 'vertical';
      const position = vertical ? event.clientY / innerHeight : event.clientX / innerWidth;
      if (position < 0.3) { turn(-1); return; }
      if (position > 0.7) { turn(1); return; }
    }
    post({ type: 'toggle' });
  });

  window.addEventListener('scroll', () => {
    // Opening at the end or following an anchor can also fire scroll.
    // This event reports position only. It never asks the app to turn.
    if (!paginated()) {
      reportProgress();
      postLocation();
    }
  }, { passive: true });
  window.addEventListener('resize', scheduleRemeasure);
  for (const image of document.images) {
    image.addEventListener('load', scheduleRemeasure);
    image.addEventListener('error', scheduleRemeasure);
  }

  window.__reader = {
    setFlow,
    setAppearance,
    setFont,
    setStart,
    setLayout(vars) {
      setVars(vars);
      if ('--hyphens' in vars) applyHyphens(vars['--hyphens'] !== 'none');
      scheduleRemeasure();
    },
    setOffset(target) {
      const offset = Math.max(0, Number(target) || 0);
      pendingOffset = offset;
      return applyOffset(offset);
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
  if (root.dataset.hyphenate === 'false') applyHyphens(false);
  remeasure();
  // If the app never sends a font (or fails to), do not stay blank.
  setTimeout(reveal, 900);
  post({ type: 'ready' });
})();
`;
}
