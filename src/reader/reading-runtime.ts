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
  // The WebView's scroll container can be taller than its visible native frame.
  // Use the same screen-clipped viewport convention as viewportOffset().
  // In continuous flow #reader-scroll grows to the whole book and its rect
  // moves as the document scrolls. The visible WebView frame does not.
  const visibleViewportMidpoint = () => innerHeight / 2;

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


  function buildPageMap() {
    root.style.setProperty('--page-width', pageWidth() + 'px');
    const pages = pageCount();
    const textRanges = Array.from({ length: pages }, () => []);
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
            const pageCache = new Map();
            const characterPage = (index) => {
              if (pageCache.has(index)) return pageCache.get(index);
              const end = Math.min(raw.length, index + codePointLength(index));
              range.setStart(child, index);
              range.setEnd(child, end);
              for (const rect of range.getClientRects()) {
                if (rect.width || rect.height) {
                  const page = clamp(Math.floor((rect.left + viewport.scrollLeft - contentLeft) / pageWidth()), 0, pages - 1);
                  pageCache.set(index, page);
                  return page;
                }
              }
              pageCache.set(index, null);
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
              let endLow = first;
              let endHigh = raw.length;
              while (endLow < endHigh) {
                const mid = Math.floor((endLow + endHigh) / 2);
                const probe = nextTextIndex(mid);
                if (probe >= raw.length || characterPage(probe) > page) endHigh = mid;
                else endLow = probe + codePointLength(probe);
              }
              const after = Math.min(raw.length, endLow);
              textRanges[page].push({ chapterIndex: chapter, startOffset: state.length + cleanText(raw.slice(0, first)).length, endOffset: state.length + cleanText(raw.slice(0, after)).length });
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
    const pageAtRect = (rect) => clamp(Math.floor((rect.left + viewport.scrollLeft - contentLeft) / pageWidth()), 0, pages - 1);
    const images = [];
    for (const section of content.querySelectorAll('[data-chapter]')) {
      const chapterIndex = Number(section.dataset.chapter);
      const chapterImages = section.querySelectorAll ? Array.from(section.querySelectorAll('img')) : [];
      const idCounts = new Map();
      for (const image of chapterImages) if (image.id) idCounts.set(image.id, (idCounts.get(image.id) || 0) + 1);
      for (let ordinal = 0; ordinal < chapterImages.length; ordinal++) {
        const image = chapterImages[ordinal];
        const identity = image.id && idCounts.get(image.id) === 1
          ? { kind: 'id', id: image.id }
          : { kind: 'ordinal', ordinal };
        const rects = Array.from(image.getClientRects()).filter((rect) => rect.width || rect.height);
        const totalHeight = rects.reduce((sum, rect) => sum + rect.height, 0);
        let consumedHeight = 0;
        for (const rect of rects) {
          const fragmentStart = totalHeight > 0 ? consumedHeight / totalHeight : 0;
          consumedHeight += rect.height;
          const fragmentEnd = totalHeight > 0 ? consumedHeight / totalHeight : 1;
          const first = pageAtRect(rect);
          const last = clamp(Math.floor((rect.right + viewport.scrollLeft - contentLeft - 1) / pageWidth()), first, pages - 1);
          // A horizontal overflow fragment repeats the same vertical interval;
          // publish that interval once, on the first page, rather than counting
          // it repeatedly as progress through the image.
          images.push({ chapterIndex, identity, startFraction: clamp(fragmentStart, 0, 1), endFraction: clamp(fragmentEnd, 0, 1), page: first + 1 });
          for (let page = first + 1; page <= last; page++) {
            images.push({ chapterIndex, identity, startFraction: clamp(fragmentStart, 0, 1), endFraction: clamp(fragmentEnd, 0, 1), page: page + 1 });
          }
        }
      }
    }
    const anchors = [];
    for (const section of content.querySelectorAll('[data-chapter]')) {
      const chapterIndex = Number(section.dataset.chapter);
      const seen = new Set();
      const elements = [
        ...(section.matches?.('[id], [name]') ? [section] : []),
        ...(section.querySelectorAll ? Array.from(section.querySelectorAll('[id], [name]')) : []),
      ];
      for (const element of elements) {
        for (const value of [element.getAttribute('id'), element.getAttribute('name')]) {
          if (!value || seen.has(value)) continue;
          const rect = Array.from(element.getClientRects()).find((candidate) => candidate.width || candidate.height);
          if (!rect) continue;
          seen.add(value);
          anchors.push({ chapterIndex, name: value, page: pageAtRect(rect) + 1 });
        }
      }
    }
    const measuredPages = textRanges.map((ranges, page) => ({
      textRanges: ranges,
      imageOccurrences: images.filter((image) => image.page === page + 1).map(({ page: _page, ...image }) => image),
    }));
    post({
      type: 'pages', layoutRevision, pages, chapters, offsets,
      measuredPages, anchors, textPages: hasTextOffset, chapterFirstPage, chapterLengths,
    });
  }

  function measureContinuousLayout() {
    const sections = Array.from(content.querySelectorAll('[data-chapter]'));
    const chapterCount = sections.reduce((count, section) => Math.max(count, Number(section.dataset.chapter) + 1), 0);
    const chapterStarts = new Array(chapterCount).fill(null);
    const chapterLengths = new Array(chapterCount).fill(0);
    const anchors = [];
    const topPadding = parseFloat(getComputedStyle(document.body).paddingTop) || 0;
    const scrollTop = scrolling().scrollTop;
    for (const section of sections) {
      const chapterIndex = Number(section.dataset.chapter);
      const sectionRects = Array.from(section.getClientRects()).filter((rect) => rect.width || rect.height);
      const sectionRect = sectionRects[0] || section.getBoundingClientRect();
      if (sectionRect.width || sectionRect.height) {
        chapterStarts[chapterIndex] = Math.max(0, scrollTop + sectionRect.top - topPadding);
      }
      const digest = digestState();
      walkDigest(section, digest, (node, state) => state.add(cleanText(node.nodeValue || '')));
      chapterLengths[chapterIndex] = digest.length;

      const seen = new Set();
      const elements = [
        ...(section.matches?.('[id], [name]') ? [section] : []),
        ...(section.querySelectorAll ? Array.from(section.querySelectorAll('[id], [name]')) : []),
      ];
      for (const element of elements) {
        for (const name of [element.getAttribute('id'), element.getAttribute('name')]) {
          if (!name || seen.has(name)) continue;
          // Empty legacy named anchors can have zero dimensions but still
          // expose a valid vertical coordinate in their client rect.
          const rect = Array.from(element.getClientRects())[0];
          if (!rect || !Number.isFinite(rect.top)) continue;
          seen.add(name);
          anchors.push({ chapterIndex, name, top: Math.max(0, scrollTop + rect.top - topPadding) });
        }
      }
    }
    post({ type: 'continuousLayout', layoutRevision, measurement: {
      chapterStarts, chapterLengths, anchors, scrollTop, scrollLimit: scrollLimit(),
    } });
  }

  let fontLayoutPending = false;
  function measure() {
    if (fontLayoutPending) return;
    if (!paginated()) {
      const top = scrolling().scrollTop;
      const limit = scrollLimit();
      measureContinuousLayout();
      post({ type: 'progress', progress: { mode: 'continuous', fraction: limit ? clamp(top / limit, 0, 1) : 1 } });
      return;
    }
    buildPageMap();
  }

  let fadeTimer;
  let operationToken = 0;
  let lastCommandedPage = 1;
  let gestureAwaitingCommand = false;
  let activeMotion = null;
  // Animate only when React Native says this command is a fresh user turn.
  let lastAnimKey = -1;
  // Native navigation identity fences delayed gesture and target results.
  let navigationRevision = 0;
  let layoutRevision = 0;
  let lastPageRevision = 0;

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
    if (motion?.transition?.skipTransition) {
      try { motion.transition.skipTransition(); } catch (error) { /* A finished transition is already inert. */ }
    }
    activeMotion = null;
    content.style.opacity = '1';
    content.style.transition = '';
    delete root.dataset.turnDirection;
    if (commitTarget && motion) viewport.scrollLeft = (motion.target - 1) * pageWidth();
    return motion;
  }

  function completeActiveMotion() {
    const motion = activeMotion;
    if (!motion) return;
    invalidateMotion(true);
    viewport.scrollLeft = (motion.target - 1) * pageWidth();
    lastCommandedPage = motion.target;
    reveal();
    post({ type: 'pageApplied', page: pageAtLeft(viewport.scrollLeft), pages: pageChapter.length, layoutRevision });
    if (!drag) postLocation();
    flushDeferredMeasure();
  }

  function cancelForExplicitResolution() {
    drag = null;
    invalidateMotion();
    flushDeferredMeasure();
  }

  function showPage(number, animKey, direction, revision, activeGestureInputRevision, activeGesturePreviewOffset) {
    const page = Math.max(1, Number(number) || 1);
    const key = Number.isFinite(Number(animKey)) ? Number(animKey) : -1;
    const explicitNavigation = revision != null ? Number(revision) > lastPageRevision : lastAnimKey !== -1 && key > lastAnimKey;
    if (!acceptNavigation(revision)) return;
    if (revision != null) lastPageRevision = Number(revision);
    // Navigation revisions fence stale commands; only the animation key
    // requests a transition. TOC and location jumps leave the key unchanged.
    const animatedNavigation = lastAnimKey !== -1 && key > lastAnimKey;
    const precedingGestureAck = Boolean(drag && activeGestureInputRevision === drag.navigationRevision
      && revision === drag.navigationRevision + 1 && revision === navigationRevision);
    if (gestureAwaitingCommand && gestureDecisions.length > 0) {
      const decision = gestureDecisions.shift();
      const turned = !decision.cancelled && page !== decision.originPage;
      decision.resolved = true;
      decision.turned = turned;
      if (turned && !decision.pendingClick) {
        suppressedClicks.push({ x: decision.x, y: decision.y, expires: decision.expires });
      } else if (!turned && decision.pendingClick) {
        forwardClick(decision.pendingClick);
      }
      gestureAwaitingCommand = gestureDecisions.length > 0;
    }
    const ownedTarget = drag ? drag.startPage : activeMotion?.target;
    const ownedOrigin = drag ? drag.startPage : activeMotion?.originPage;
    if ((drag || activeMotion)
      && !gestureAwaitingCommand
      && !explicitNavigation
      && (page === ownedTarget || page === ownedOrigin)) return;
    if (precedingGestureAck) {
      // This command acknowledges the immediately preceding native turn. Keep
      // the already-started follow-up gesture alive and reapply its commanded
      // preview after acknowledging the committed page.
      if (activeMotion) invalidateMotion(true);
      const left = (page - 1) * pageWidth();
      viewport.scrollLeft = left;
      lastCommandedPage = page;
      gestureAwaitingCommand = gestureDecisions.length > 0;
      reveal();
      post({ type: 'pageApplied', page: pageAtLeft(viewport.scrollLeft), pages: pageChapter.length, layoutRevision });
      if (activeGesturePreviewOffset != null) viewport.scrollLeft = clamp(Number(activeGesturePreviewOffset) || 0, 0, Math.max(0, viewport.scrollWidth - pageWidth()));
      flushDeferredMeasure();
      return;
    }
    if (drag || activeMotion) {
      const cancelledGesture = Boolean(drag);
      drag = null;
      invalidateMotion();
      if (cancelledGesture) flushDeferredMeasure();
    }

    const left = (page - 1) * pageWidth();
    const originPage = lastCommandedPage;
    lastCommandedPage = page;
    const animate = animatedNavigation;
    lastAnimKey = key;
    content.style.opacity = '1';
    content.style.transition = '';
    const place = () => {
      viewport.scrollLeft = left;
      gestureAwaitingCommand = false;
      reveal();
      post({ type: 'pageApplied', page: pageAtLeft(viewport.scrollLeft), pages: pageChapter.length, layoutRevision });
      postLocation();
      flushDeferredMeasure();
    };
    const transition = root.dataset.pageTransition;
    // The first command positions the book; there is no page to slide from.
    if (!animate || reduceMotion.matches || root.dataset.pending != null) {
      place();
      return;
    }
    const motion = { token: ++operationToken, target: page, originPage, kind: 'native' };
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
    if (transition === 'slide') {
      const from = viewport.scrollLeft;
      const distance = left - from;
      const startedAt = performance.now();
      const duration = ${config.pagination.slideMs};
      const motion = { token: ++operationToken, target: page, originPage: pageAtLeft(from), kind: 'native' };
      activeMotion = motion;
      const animateSlide = (time) => {
        if (activeMotion !== motion || operationToken !== motion.token) return;
        const progress = clamp((time - startedAt) / duration, 0, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        viewport.scrollLeft = from + distance * eased;
        if (progress >= 1) {
          activeMotion = null;
          place();
        } else {
          snapFrame = requestAnimationFrame(animateSlide);
        }
      };
      snapFrame = requestAnimationFrame(animateSlide);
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
    if (drag || gestureAwaitingCommand) {
      measureDeferred = true;
      return;
    }
    if (measureFrame !== null) return;
    measureFrame = requestAnimationFrame(() => {
      measureFrame = null;
      if (drag || gestureAwaitingCommand) {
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

  function setFont(font, revision = font.layoutRevision ?? layoutRevision) {
    if (revision < layoutRevision) return;
    layoutRevision = revision;
    fontSheet.textContent = font.faces;
    setVars({ '--font-family': font.stack });
    content.getBoundingClientRect();
    document.fonts.ready.then(() => {
      if (revision !== layoutRevision) return;
      fontLayoutPending = false;
      measure();
      post({ type: 'fontReady' });
    });
  }

  function syncNavigation(revision) {
    acceptNavigation(revision);
  }

  function start(revision) {
    acceptNavigation(revision);
    scheduleMeasure();
    post({ type: 'fontReady' });
  }

  function setFlow(next, revision, measurementRevision = layoutRevision) {
    if (!acceptNavigation(revision) || measurementRevision < layoutRevision) return;
    layoutRevision = measurementRevision;
    drag = null;
    invalidateMotion();
    root.dataset.readingMode = next.readingMode;
    root.dataset.pageDirection = next.pageDirection;
    root.dataset.pageTransition = next.pageTransition;
    measureDeferred = false;
    gestureAwaitingCommand = false;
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

  /** Digest offset at the viewport midpoint, or at the last visible text from the bottom edge. */
  function viewportOffset(fromBottom = false) {
    if (!document.caretRangeFromPoint) return null;
    const box = viewport.getBoundingClientRect();
    const left = Math.max(0, box.left);
    const right = Math.min(innerWidth, box.right);
    const x = (left + right) / 2;
    // #reader-scroll is auto-height in continuous mode; its vertical rect is
    // the book, not the visible native WebView frame.
    const top = 0;
    const bottom = innerHeight;
    if (right <= left || bottom <= top) return null;
    const middle = (top + bottom) / 2;
    const start = fromBottom ? Math.max(top, bottom - 120) : Math.max(top, middle - 60);
    const end = fromBottom ? bottom : Math.min(bottom, middle + 60);
    for (let step = 0; step <= Math.ceil((end - start) / 12); step += 1) {
      const y = fromBottom ? bottom - 4 - step * 12 : middle + (step === 0 ? 0 : (step % 2 ? -1 : 1) * Math.ceil(step / 2) * 12);
      if (y < start || y >= end) continue;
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
  function resolveOffset(offset, chapter, revision, alignment = 'top') {
    const alignmentOffset = alignment === 'center' ? visibleViewportMidpoint() : 0;
    const topPadding = alignment === 'center' ? 0 : parseFloat(getComputedStyle(document.body).paddingTop);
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
      post({ type: 'offsetScroll', top: scrolling().scrollTop + sectionRect.top - topPadding - alignmentOffset, chapter: targetChapter });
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
      const targetY = alignment === 'center' && rect.height > 0 ? rect.top + rect.height / 2 : rect.top;
      post({ type: 'offsetScroll', top: scrolling().scrollTop + targetY - topPadding - alignmentOffset, chapter: targetChapter });
    }
    // Paginated offsets are resolved by React Native from the page map.
    return Boolean(rect);
  }

  function resolveImage(location, revision) {
    if (!acceptNavigation(revision) || paginated()) return false;
    const section = chapterRoot(location.chapterIndex);
    if (!section) return false;
    const images = Array.from(section.querySelectorAll('img'));
    const image = location.image.kind === 'id'
      ? images.find((candidate) => candidate.id === location.image.id)
      : images[location.image.ordinal];
    const postSectionStart = () => {
      if (revision !== navigationRevision) return;
      const rect = section.getBoundingClientRect();
      post({ type: 'imageScroll', top: scrolling().scrollTop + rect.top - parseFloat(getComputedStyle(document.body).paddingTop) });
    };
    if (!image) {
      postSectionStart();
      return false;
    }
    const apply = () => {
      if (revision !== navigationRevision) return;
      const rect = image.getBoundingClientRect();
      if (!(rect.height > 0)) {
        postSectionStart();
        return;
      }
      const rects = Array.from(image.getClientRects()).filter((fragment) => fragment.width || fragment.height);
      const totalHeight = rects.reduce((sum, fragment) => sum + fragment.height, 0);
      let targetY = clamp(location.imagePosition, 0, 1) * totalHeight;
      let fragment = rects[rects.length - 1] || rect;
      for (const candidate of rects) {
        if (targetY <= candidate.height) { fragment = candidate; break; }
        targetY -= candidate.height;
      }
      const top = scrolling().scrollTop + fragment.top + targetY - visibleViewportMidpoint();
      post({ type: 'imageScroll', top });
    };
    const rect = image.getBoundingClientRect();
    if (rect.height > 0) apply();
    else if (image.addEventListener) {
      image.addEventListener('load', apply, { once: true });
      image.addEventListener('error', apply, { once: true });
    }
    return true;
  }


  let locationTimer;
  function visibleSectionLocation() {
    const top = 0;
    const bottom = innerHeight;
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

  function visibleImageLocation(atViewportEnd = false) {
    const box = viewport.getBoundingClientRect();
    const left = Math.max(0, box.left);
    const right = Math.min(innerWidth, box.right);
    const top = 0;
    const bottom = innerHeight;
    if (right <= left || bottom <= top) return null;
    const midpointX = (left + right) / 2;
    const midpointY = atViewportEnd ? Math.max(top, bottom - 1) : innerHeight / 2;
    for (const image of content.querySelectorAll('img')) {
      const chapterIndex = chapterOf(image);
      if (chapterIndex < 0) continue;
      const allRects = Array.from(image.getClientRects());
      const rects = allRects.filter((rect) => rect.width > 0 && rect.height > 0
        && rect.right > left && rect.left < right && rect.bottom > top && rect.top < bottom);
      const rect = rects.find((candidate) => candidate.left <= midpointX && midpointX <= candidate.right
        && candidate.top <= midpointY && midpointY <= candidate.bottom);
      if (!rect) continue;
      const chapterImages = Array.from(chapterRoot(chapterIndex)?.querySelectorAll('img') ?? []);
      const ids = new Map();
      for (const candidate of chapterImages) if (candidate.id) ids.set(candidate.id, (ids.get(candidate.id) || 0) + 1);
      const ordinal = chapterImages.indexOf(image);
      const identity = image.id && ids.get(image.id) === 1 ? { kind: 'id', id: image.id } : { kind: 'ordinal', ordinal };
      let consumedHeight = 0;
      let position = 0;
      for (const fragment of allRects) {
        if (!(fragment.width > 0 && fragment.height > 0)) continue;
        if (fragment === rect) {
          position = (consumedHeight + clamp(midpointY - fragment.top, 0, fragment.height))
            / Math.max(1, allRects.reduce((sum, item) => sum + (item.width > 0 && item.height > 0 ? item.height : 0), 0));
          break;
        }
        consumedHeight += fragment.height;
      }
      return { kind: 'image', chapterIndex, image: identity, imagePosition: clamp(position, 0, 1) };
    }
    return null;
  }

  /** Digest insertion point before an image, after the preceding chapter text. */
  function digestOffsetBeforeImage(location) {
    const section = chapterRoot(location.chapterIndex);
    if (!section) return null;
    const images = Array.from(section.querySelectorAll('img'));
    const image = location.image.kind === 'id'
      ? images.find((candidate) => candidate.id === location.image.id)
      : images[location.image.ordinal];
    if (!image) return null;
    const state = digestState();
    function visit(node) {
      for (const child of node.childNodes || []) {
        if (child === image) return true;
        if (child.nodeType === 3) {
          state.add(cleanText(child.nodeValue || ''));
        } else if (child.nodeType === 1) {
          const tag = (child.tagName || '').toLowerCase();
          if (DIGEST_SKIP.has(tag)) continue;
          if (DIGEST_BLOCK.has(tag)) state.separate();
          if (visit(child)) return true;
          if (DIGEST_BLOCK.has(tag)) state.separate();
        }
      }
      return false;
    }
    visit(section);
    return { chapter: location.chapterIndex, offset: state.length };
  }

  function postLocation() {
    clearTimeout(locationTimer);
    const locationRevision = navigationRevision;
    locationTimer = setTimeout(() => {
      // Gesture settlement remains provisional until the native page command arrives.
      if (gestureAwaitingCommand) return;
      // A drag preview is not a committed native position. Settlement will
      // schedule a fresh report after the final page has been selected.
      if (paginated() && drag) return;
      const caretLocation = viewportOffset();
      const imageLocation = visibleImageLocation();
      const viewportImageEnd = visibleImageLocation(true);
      const imageEnd = (viewportImageEnd ?? imageLocation) ? digestOffsetBeforeImage(viewportImageEnd ?? imageLocation) : null;
      let location;
      let visibleEnd;
      let visibleEndChapter;
      if (paginated()) {
        const index = clamp(Math.round(viewport.scrollLeft / pageWidth()), 0, pageChapter.length - 1);
        const mapped = pageChapter.length ? { chapter: pageChapter[index], offset: pageOffset[index] || 0 } : null;
        // The page map is authoritative when the visible column has no text,
        // and prevents a caret probe from borrowing text in an adjacent section.
        location = caretLocation && (!mapped || caretLocation.chapter === mapped.chapter) ? caretLocation : mapped;
        if (!location) return;
        const endLocation = viewportOffset(true);
        visibleEndChapter = endLocation?.chapter ?? imageEnd?.chapter ?? location.chapter;
        visibleEnd = endLocation && endLocation.chapter === location.chapter
          ? Math.max(location.offset, endLocation.offset) : endLocation?.offset ?? imageEnd?.offset ?? location.offset;
      } else {
        const sectionLocation = visibleSectionLocation();
        location = caretLocation && (!sectionLocation || caretLocation.chapter === sectionLocation.chapter)
          ? caretLocation : sectionLocation;
        if (!location) return;
        const endLocation = viewportOffset(true);
        visibleEndChapter = endLocation?.chapter ?? imageEnd?.chapter ?? location.chapter;
        visibleEnd = endLocation && endLocation.chapter === location.chapter
          ? Math.max(location.offset, endLocation.offset) : endLocation?.offset ?? imageEnd?.offset ?? location.offset;
      }
      const fraction = paginated()
        ? clamp(viewport.scrollLeft / Math.max(1, viewport.scrollWidth - pageWidth()), 0, 1)
        : clamp(scrolling().scrollTop / Math.max(1, scrollLimit()), 0, 1);
      const logicalLocation = imageLocation ?? { kind: 'text', chapterIndex: location.chapter, charOffset: location.offset };
      const viewportEnd = viewportImageEnd ?? { kind: 'text', chapterIndex: visibleEndChapter, charOffset: visibleEnd };
      post({ type: 'location', chapter: location.chapter, charOffset: location.offset, visibleEnd, visibleEndChapter, fraction, location: logicalLocation, viewportEnd, navigationRevision: locationRevision });
    }, 250);
  }

  // ── transient paginated gesture input ───────────────────────────────
  // React Native owns page decisions. This runtime reports input and renders
  // only the bridge-commanded preview or committed page.
  let drag = null;

  function pageAtLeft(left) {
    return clamp(Math.round(left / pageWidth()) + 1, 1, pageChapter.length || 1);
  }

  function cancelGestureToOrigin() {
    const gesture = drag;
    drag = null;
    invalidateMotion();
    if (paginated()) {
      if (gesture) post({ type: 'pageGestureEnd', width: gesture.width, displacement: gesture.moved,
        crossDisplacement: gesture.crossMoved, velocity: gesture.velocity, velocityAgeMs: 0, cancelled: true,
        navigationRevision: gesture.navigationRevision });
      if (gesture) gestureAwaitingCommand = true;
      flushDeferredMeasure();
    }
  }

  document.addEventListener('touchstart', (event) => {
    if (!paginated() || pageChapter.length === 0 || event.touches.length !== 1 || window.getSelection()?.isCollapsed === false) {
      if (drag) cancelGestureToOrigin();
      else if (activeMotion) completeActiveMotion();
      return;
    }
    if (drag) cancelGestureToOrigin();
    // Keep suppression records until their matching synthetic click arrives;
    // a new touch must not expose a delayed click from the previous turn.
    // Native state owns the committed page. This is only the visual starting
    // offset for the transient finger-follow preview.
    if (activeMotion) completeActiveMotion();
    const primary = root.dataset.pageDirection === 'vertical' ? event.touches[0].clientY : event.touches[0].clientX;
    drag = {
      navigationRevision,
      x: event.touches[0].clientX,
      y: event.touches[0].clientY,
      startPage: lastCommandedPage,
      moved: 0,
      crossMoved: 0,
      lastPrimary: primary,
      lastX: event.touches[0].clientX,
      lastY: event.touches[0].clientY,
      lastAt: performance.now(),
      velocity: 0,
      width: pageWidth(),
    };
    post({ type: 'pageGestureStart', width: drag.width, navigationRevision });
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
    drag.moved = primary;
    drag.crossMoved = cross;
    const primaryPosition = vertical ? touch.clientY : touch.clientX;
    const now = performance.now();
    drag.velocity = (primaryPosition - drag.lastPrimary) / Math.max(1, now - drag.lastAt);
    drag.lastPrimary = primaryPosition;
    drag.lastX = touch.clientX;
    drag.lastY = touch.clientY;
    drag.lastAt = now;
    post({ type: 'pageGestureMove', width: drag.width, displacement: drag.moved,
      crossDisplacement: drag.crossMoved, velocity: drag.velocity, navigationRevision: drag.navigationRevision });
    const crossAxis = Math.abs(cross) > Math.abs(primary) && Math.abs(cross) > 12;
    if (!crossAxis && event.cancelable) event.preventDefault();
  }, { passive: false });

  const gestureDecisions = [];
  const suppressedClicks = [];
  function endDrag(cancelled) {
    const gesture = drag;
    drag = null;
    if (!gesture) return;
    gestureAwaitingCommand = true;
    post({ type: 'pageGestureEnd', width: gesture.width, displacement: cancelled ? 0 : gesture.moved,
      crossDisplacement: cancelled ? 0 : gesture.crossMoved, velocity: cancelled ? 0 : gesture.velocity,
      velocityAgeMs: cancelled ? 0 : Math.max(0, performance.now() - gesture.lastAt),
      cancelled, navigationRevision: gesture.navigationRevision });
    gestureDecisions.push({
      originPage: gesture.startPage, x: gesture.lastX, y: gesture.lastY,
      expires: performance.now() + 450, cancelled, resolved: false, turned: false, pendingClick: null,
    });
  }

  document.addEventListener('touchend', () => endDrag(false));
  document.addEventListener('touchcancel', () => endDrag(true));

  function forwardClick(event) {
    const link = event.target.closest?.('a');
    if (link) {
      event.preventDefault();
      const href = link.getAttribute('href') || '';
      if (href && !href.startsWith('javascript:')) post({ type: 'link', href, chapter: chapterOf(link) });
    } else if (window.getSelection()?.isCollapsed !== false) {
      post({ type: 'tap', x: event.clientX / innerWidth, y: event.clientY / innerHeight });
    }
  }

  // Hold the synthetic click until Zustand's commanded page reveals whether it
  // accepted a turn. The runtime does not duplicate native snap/velocity rules.
  document.addEventListener('click', (event) => {
    const nearRelease = (entry) => Math.abs(event.clientX - entry.x) < 36
      && Math.abs(event.clientY - entry.y) < 36 && performance.now() <= entry.expires;
    const suppressionIndex = suppressedClicks.findIndex(nearRelease);
    if (suppressionIndex >= 0) {
      suppressedClicks.splice(suppressionIndex, 1);
      event.preventDefault();
      event.stopImmediatePropagation?.();
      return;
    }
    const pending = [...gestureDecisions].reverse().find((entry) => !entry.resolved && !entry.cancelled && nearRelease(entry));
    if (pending) {
      pending.pendingClick = event;
      event.preventDefault();
      event.stopImmediatePropagation?.();
      return;
    }
    forwardClick(event);
  });

  window.addEventListener('scroll', () => {
    if (!paginated()) {
      const top = scrolling().scrollTop;
      const limit = scrollLimit();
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
    syncNavigation,
    start,
    setAppearance,
    setFont,
    measure,
    showPage,
    showPreview(left, revision) {
      if (!paginated() || !acceptNavigation(revision) || !drag) return;
      viewport.scrollLeft = clamp(Number(left) || 0, 0, Math.max(0, viewport.scrollWidth - pageWidth()));
    },
    setImages(entries) {
      for (const entry of entries) {
        for (const image of content.querySelectorAll('img[data-src="' + entry.path.replace(/"/g, '') + '"]')) {
          if (image.getAttribute('src') !== entry.dataUrl) image.setAttribute('src', entry.dataUrl);
        }
      }
    },
    resolveImage,
    resolveOffset(target, chapter, revision, alignment) {
      return resolveOffset(Math.max(0, Number(target) || 0), chapter, revision, alignment);
    },
    showScroll(top, revision, commandRevision) {
      if (paginated() || !acceptNavigation(revision)) return;
      scrolling().scrollTop = Math.max(0, Number(top) || 0);
      reveal();
      if (commandRevision != null) post({ type: 'scrollApplied', commandRevision, layoutRevision });
      postLocation();
    },
    setLayout({ vars, layoutRevision: revision, waitForFont = false }) {
      if (!Number.isSafeInteger(revision) || revision < layoutRevision) return;
      layoutRevision = revision;
      fontLayoutPending = waitForFont;
      setVars(vars);
      if (!waitForFont) scheduleMeasure();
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
  // Force initial style/layout with the embedded font faces before awaiting the
  // font set; this makes fonts.ready cover the face used for the first map.
  content.getBoundingClientRect();
  document.fonts.ready.then(() => {
    content.getBoundingClientRect();
    post({ type: 'ready' });
  });
})();
`;
}
