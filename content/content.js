(() => {
  if (window.__webshot_initialized) {
    return;
  }
  window.__webshot_initialized = true;

  let originalScrollX = 0;
  let originalScrollY = 0;
  let savedContainerScrollLeft = 0;
  let savedContainerScrollTop = 0;
  let hasSavedContainerScroll = false;
  let hiddenStickyElements = [];
  let hiddenStickySet = new Set();
  let isSelectionActive = false;
  let activeSelectedElement = null;
  let activeScrollContainer = null;
  let activeCaptureStrategy = 'window';
  let showSelectionSnapEnabled = true;
  let selectionSnapHost = null;
  let selectionCheckTimer = null;

  // Load quick-snap button preference and keep it synced
  try {
    chrome.storage.local.get(['showSelectionSnap'], (res) => {
      if (typeof res?.showSelectionSnap === 'boolean') {
        showSelectionSnapEnabled = res.showSelectionSnap;
      }
    });
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes.showSelectionSnap) {
        showSelectionSnapEnabled = Boolean(changes.showSelectionSnap.newValue);
        if (!showSelectionSnapEnabled) {
          removeSelectionSnapPill();
        }
      }
    });
  } catch (_) {
    // Ignore storage errors on restricted contexts
  }

  // Listen for messages from background or popup
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.action) {
      case 'ping':
        sendResponse({ pong: true });
        return false;

      case 'get_selection_details':
        sendResponse(getSelectionDetails(true));
        return false;

      case 'hide_selection_snap_pill': {
        const wasVisible = Boolean(selectionSnapHost);
        removeSelectionSnapPill();
        sendResponse({ hidden: wasVisible });
        return false;
      }

      case 'start_area_selection':
        removeSelectionSnapPill();
        startAreaSelection();
        sendResponse({ started: true });
        return false;

      case 'start_element_selection':
        removeSelectionSnapPill();
        startElementSelection();
        sendResponse({ started: true });
        return false;

      case 'prepare_element_capture':
        handlePrepareElementCapture().then(sendResponse);
        return true;

      case 'scroll_element_step':
        handleScrollElementStep(message).then(sendResponse);
        return true;

      case 'cleanup_element_capture':
        cleanupElementCapture();
        sendResponse({ cleaned: true });
        return false;

      case 'prepare_full_page':
        handlePrepareFullPage().then(sendResponse);
        return true;

      case 'scroll_to_step':
        handleScrollToStep(message.y, message.index, message.total).then(sendResponse);
        return true;

      case 'cleanup_full_page':
        cleanupFullPage();
        sendResponse({ cleaned: true });
        return false;

      default:
        return false;
    }
  });

  // ---------------------------------------------------------------------------
  // Area Selection Logic
  // ---------------------------------------------------------------------------

  function startAreaSelection() {
    if (isSelectionActive) return;
    isSelectionActive = true;

    // Create a container host with Shadow DOM to prevent host page style conflicts
    const host = document.createElement('div');
    host.id = '__webshot_selection_host';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
      }
      .backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        cursor: crosshair;
        user-select: none;
        background: rgba(0, 0, 0, 0.45);
        overflow: hidden;
      }
      .instruction-pill {
        position: fixed;
        top: 24px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(17, 24, 39, 0.92);
        color: #f3f4f6;
        padding: 8px 18px;
        border-radius: 9999px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 13px;
        font-weight: 500;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
        pointer-events: none;
        z-index: 2147483647;
        border: 1px solid rgba(255, 255, 255, 0.15);
      }
      .selection-rect {
        position: absolute;
        border: 2px dashed #3b82f6;
        background: rgba(59, 130, 246, 0.12);
        box-shadow: 0 0 0 99999px rgba(0, 0, 0, 0.45);
        pointer-events: none;
        display: none;
      }
      .dimension-badge {
        position: absolute;
        bottom: -28px;
        right: 0;
        background: #1e40af;
        color: #ffffff;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace;
        font-size: 11px;
        font-weight: 600;
        padding: 3px 8px;
        border-radius: 4px;
        white-space: nowrap;
        pointer-events: none;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
      }
    `;

    const backdrop = document.createElement('div');
    backdrop.className = 'backdrop';

    const pill = document.createElement('div');
    pill.className = 'instruction-pill';
    pill.textContent = 'Click and drag to select an area. Press ESC to cancel.';

    const rectEl = document.createElement('div');
    rectEl.className = 'selection-rect';

    const badge = document.createElement('div');
    badge.className = 'dimension-badge';
    rectEl.appendChild(badge);

    backdrop.appendChild(pill);
    backdrop.appendChild(rectEl);
    shadow.appendChild(style);
    shadow.appendChild(backdrop);
    document.documentElement.appendChild(host);

    let startX = 0;
    let startY = 0;
    let isDragging = false;

    function cleanup() {
      if (host && host.parentNode) {
        host.parentNode.removeChild(host);
      }
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keydown', onKeyDown, true);
      isSelectionActive = false;
    }

    function onMouseDown(e) {
      if (e.button !== 0) {
        // Right click or middle click cancels
        cleanup();
        return;
      }
      startX = e.clientX;
      startY = e.clientY;
      isDragging = true;
      rectEl.style.display = 'block';
      updateRect(startX, startY, 0, 0);
    }

    function onMouseMove(e) {
      if (!isDragging) return;
      const curX = e.clientX;
      const curY = e.clientY;

      const left = Math.min(startX, curX);
      const top = Math.min(startY, curY);
      const width = Math.abs(curX - startX);
      const height = Math.abs(curY - startY);

      updateRect(left, top, width, height);
    }

    function updateRect(left, top, width, height) {
      rectEl.style.left = `${left}px`;
      rectEl.style.top = `${top}px`;
      rectEl.style.width = `${width}px`;
      rectEl.style.height = `${height}px`;

      const dpr = window.devicePixelRatio || 1;
      const pxW = Math.round(width * dpr);
      const pxH = Math.round(height * dpr);
      badge.textContent = `${pxW} × ${pxH} px`;

      // Keep badge inside screen if selection reaches the bottom
      if (top + height + 32 > window.innerHeight) {
        badge.style.bottom = 'auto';
        badge.style.top = '4px';
      } else {
        badge.style.bottom = '-28px';
        badge.style.top = 'auto';
      }
    }

    function onMouseUp(e) {
      if (!isDragging) return;
      isDragging = false;

      const curX = e.clientX;
      const curY = e.clientY;

      const x = Math.min(startX, curX);
      const y = Math.min(startY, curY);
      const width = Math.abs(curX - startX);
      const height = Math.abs(curY - startY);

      // Check minimum dimensions
      if (width < 8 || height < 8) {
        cleanup();
        return;
      }

      // Remove the overlay before triggering screenshot
      cleanup();

      // Wait two animation frames to ensure screen is repainted clean
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          chrome.runtime.sendMessage({
            action: 'crop_visible_area',
            rect: {
              x,
              y,
              width,
              height,
              dpr: window.devicePixelRatio || 1
            }
          });
        });
      });
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        cleanup();
      }
    }

    backdrop.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKeyDown, true);
  }

  // ---------------------------------------------------------------------------
  // Element Selection (Inspect Element Style) Logic
  // ---------------------------------------------------------------------------

  const PDF_OVERLAY_SELECTOR =
    '.react-pdf__Page__textContent, .react-pdf__Page__annotations, .rpv-core__text-layer, .rpv-core__annotation-layer, .textLayer, .annotationLayer';
  const PDF_PAGE_SELECTOR =
    '.react-pdf__Page, .rpv-core__page-layer, .page[data-page-number]';
  const PDF_VIEWER_SCROLL_SELECTOR =
    '.rpv-core__inner-pages, .react-pdf__Document';

  function resolvePdfInteractiveTarget(el) {
    if (!el || typeof el.closest !== 'function') return el;
    // When hovering over transparent PDF text/annotation layers, promote to the PDF page
    if (el.closest(PDF_OVERLAY_SELECTOR)) {
      const pdfPage = el.closest(PDF_PAGE_SELECTOR);
      if (pdfPage) return pdfPage;
    }
    return el;
  }

  function getDeepElementFromPoint(x, y, ignoredHost) {
    let el = document.elementFromPoint(x, y);
    while (el && el !== ignoredHost && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    if (!el || el === ignoredHost || (ignoredHost && ignoredHost.contains(el))) {
      return null;
    }
    if (el.id && el.id.startsWith('__webshot_')) {
      return null;
    }
    return resolvePdfInteractiveTarget(el);
  }

  function getElementDescriptor(el) {
    const tag = el.tagName ? el.tagName.toLowerCase() : 'element';
    const id = el.id ? `#${el.id}` : '';
    const classes = el.classList && el.classList.length > 0
      ? '.' + Array.from(el.classList).slice(0, 3).join('.')
      : '';
    return { tag, id, classes };
  }

  function isElementFixed(el) {
    let node = el;
    while (node && node !== document.documentElement) {
      try {
        const pos = window.getComputedStyle(node).position;
        if (pos === 'fixed') {
          return true;
        }
      } catch (_) {
        break;
      }
      node = node.parentElement || (node.getRootNode && node.getRootNode().host) || null;
    }
    return false;
  }

  function getElementScrollInfo(el) {
    const base = {
      scrollable: false,
      scrollableX: false,
      scrollableY: false,
      scrollWidth: 0,
      scrollHeight: 0,
      clientWidth: 0,
      clientHeight: 0,
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0
    };
    if (!el || el === document.documentElement || el === document.body) {
      return base;
    }
    if (el.clientWidth <= 0 || el.clientHeight <= 0) {
      return base;
    }

    let style;
    try {
      style = window.getComputedStyle(el);
    } catch (_) {
      return base;
    }

    const allowsScroll = (value) => value === 'auto' || value === 'scroll' || value === 'overlay';
    const canScrollX = allowsScroll(style.overflowX) && el.scrollWidth > el.clientWidth + 2;
    const canScrollY = allowsScroll(style.overflowY) && el.scrollHeight > el.clientHeight + 2;
    if (!canScrollX && !canScrollY) {
      return base;
    }

    return {
      scrollable: true,
      scrollableX: canScrollX,
      scrollableY: canScrollY,
      scrollWidth: el.scrollWidth,
      scrollHeight: el.scrollHeight,
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
      clientLeft: el.clientLeft || 0,
      clientTop: el.clientTop || 0,
      scrollLeft: el.scrollLeft || 0,
      scrollTop: el.scrollTop || 0
    };
  }

  function computeVisibleClipRect(el) {
    let left = 0;
    let top = 0;
    let right = window.innerWidth;
    let bottom = window.innerHeight;

    let node = el;
    let isNodeFixed = false;
    try {
      isNodeFixed = window.getComputedStyle(node).position === 'fixed';
    } catch (_) {}

    let anc = node ? node.parentElement : null;
    while (anc && anc !== document.documentElement && anc !== document.body) {
      let s;
      try {
        s = window.getComputedStyle(anc);
      } catch (_) {
        break;
      }

      if (isNodeFixed) {
        // Fixed elements are only clipped by ancestors that establish a containing block
        const createsContainingBlock =
          (s.transform && s.transform !== 'none') ||
          (s.filter && s.filter !== 'none') ||
          (s.perspective && s.perspective !== 'none');
        if (!createsContainingBlock) {
          anc = anc.parentElement;
          continue;
        }
        isNodeFixed = false;
      }

      const clipsX =
        s.overflowX === 'hidden' ||
        s.overflowX === 'clip' ||
        s.overflowX === 'auto' ||
        s.overflowX === 'scroll' ||
        s.overflowX === 'overlay';
      const clipsY =
        s.overflowY === 'hidden' ||
        s.overflowY === 'clip' ||
        s.overflowY === 'auto' ||
        s.overflowY === 'scroll' ||
        s.overflowY === 'overlay';

      if (clipsX || clipsY) {
        const r = anc.getBoundingClientRect();
        const innerLeft = r.left + (anc.clientLeft || 0);
        const innerTop = r.top + (anc.clientTop || 0);
        const innerRight = innerLeft + (anc.clientWidth || r.width);
        const innerBottom = innerTop + (anc.clientHeight || r.height);

        if (clipsX) {
          left = Math.max(left, innerLeft);
          right = Math.min(right, innerRight);
        }
        if (clipsY) {
          top = Math.max(top, innerTop);
          bottom = Math.min(bottom, innerBottom);
        }
      }

      if (s.position === 'fixed') {
        isNodeFixed = true;
      }
      anc = anc.parentElement;
    }

    return { left, top, right, bottom };
  }

  function computeElementInnerClipRect(el) {
    const parentClip = computeVisibleClipRect(el);
    const rect = el.getBoundingClientRect();
    const innerLeft = rect.left + (el.clientLeft || 0);
    const innerTop = rect.top + (el.clientTop || 0);
    const innerRight = innerLeft + (el.clientWidth || rect.width);
    const innerBottom = innerTop + (el.clientHeight || rect.height);

    return {
      left: Math.max(parentClip.left, innerLeft),
      top: Math.max(parentClip.top, innerTop),
      right: Math.min(parentClip.right, innerRight),
      bottom: Math.min(parentClip.bottom, innerBottom)
    };
  }

  function findDominantScrollableDescendant(target) {
    if (!target || typeof target.getBoundingClientRect !== 'function') return null;
    const targetRect = target.getBoundingClientRect();
    if (targetRect.width <= 0 || targetRect.height <= 0) return null;

    // Prefer well-known PDF viewer scroll containers if present inside target
    if (typeof target.querySelector === 'function') {
      const pdfScroller = target.querySelector(PDF_VIEWER_SCROLL_SELECTOR);
      if (pdfScroller && getElementScrollInfo(pdfScroller).scrollable) {
        return pdfScroller;
      }
    }

    // BFS up to depth 4 to find a dominant scrollable container inside a non-scrollable wrapper
    const queue = [{ el: target, depth: 0 }];
    let best = null;
    let bestArea = 0;

    while (queue.length > 0) {
      const { el, depth } = queue.shift();
      if (depth >= 4) continue;

      for (const child of el.children) {
        if (!child || (child.id && child.id.startsWith('__webshot_'))) continue;
        const r = child.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;

        const info = getElementScrollInfo(child);
        if (info.scrollable) {
          const widthRatio = r.width / targetRect.width;
          const heightRatio = r.height / targetRect.height;
          if (widthRatio >= 0.6 && heightRatio >= 0.55) {
            const area = r.width * r.height;
            if (area > bestArea) {
              bestArea = area;
              best = child;
            }
          }
        } else {
          queue.push({ el: child, depth: depth + 1 });
        }
      }
    }

    return best;
  }

  function findScrollableAncestor(target) {
    if (!target) return null;
    const tRect = target.getBoundingClientRect();
    let anc = target.parentElement;

    while (anc && anc !== document.documentElement && anc !== document.body) {
      const info = getElementScrollInfo(anc);
      if (info.scrollable) {
        const aRect = anc.getBoundingClientRect();
        const innerLeft = aRect.left + (anc.clientLeft || 0);
        const innerTop = aRect.top + (anc.clientTop || 0);
        const innerRight = innerLeft + anc.clientWidth;
        const innerBottom = innerTop + anc.clientHeight;

        const clippedY = info.scrollableY && (tRect.top < innerTop - 2 || tRect.bottom > innerBottom + 2);
        const clippedX = info.scrollableX && (tRect.left < innerLeft - 2 || tRect.right > innerRight + 2);
        if (clippedY || clippedX) {
          return anc;
        }
      }
      anc = anc.parentElement;
    }

    return null;
  }

  function resolveElementCapturePlan(target) {
    const selfInfo = getElementScrollInfo(target);
    if (selfInfo.scrollable) {
      return {
        strategy: 'self',
        captureEl: target,
        scrollContainer: target
      };
    }

    const rect = target.getBoundingClientRect();
    const isFixed = isElementFixed(target);

    // Check if target is a wrapper around a single dominant scrollable child (e.g. react-pdf-viewer)
    if (rect.height <= window.innerHeight + 4 && rect.width <= window.innerWidth + 4) {
      const descScroller = findDominantScrollableDescendant(target);
      if (descScroller) {
        return {
          strategy: 'self',
          captureEl: descScroller,
          scrollContainer: descScroller
        };
      }
    }

    // Check if target is a tall/wide element living inside a scrollable ancestor container
    const ancScroller = findScrollableAncestor(target);
    if (ancScroller) {
      return {
        strategy: 'ancestor',
        captureEl: target,
        scrollContainer: ancScroller
      };
    }

    const clip = computeVisibleClipRect(target);
    const fullyVisibleInClip =
      rect.top >= clip.top - 1 &&
      rect.left >= clip.left - 1 &&
      rect.bottom <= clip.bottom + 1 &&
      rect.right <= clip.right + 1;

    if (isFixed || fullyVisibleInClip) {
      return {
        strategy: 'viewport',
        captureEl: target,
        scrollContainer: null
      };
    }

    return {
      strategy: 'window',
      captureEl: target,
      scrollContainer: null
    };
  }

  function isRectIntersecting(a, b) {
    return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
  }

  function isCanvasPainted(canvas) {
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
      return false;
    }
    let ctx;
    try {
      ctx = canvas.getContext('2d', { willReadFrequently: true }) || canvas.getContext('2d');
    } catch (_) {
      return true;
    }
    if (!ctx) {
      // WebGL or transferred OffscreenCanvas: cannot sample 2D pixels, assume painted
      return true;
    }

    const fractions = [0.2, 0.5, 0.8];
    try {
      for (const fx of fractions) {
        for (const fy of fractions) {
          const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(canvas.width * fx)));
          const y = Math.min(canvas.height - 1, Math.max(0, Math.floor(canvas.height * fy)));
          const pixel = ctx.getImageData(x, y, 1, 1).data;
          if (pixel[3] > 0) {
            return true;
          }
        }
      }
      return false;
    } catch (_) {
      // Cross-origin tainted canvas: treat as ready
      return true;
    }
  }

  function checkVisibleContentReady(rootEl, clipRect) {
    const scope = rootEl && typeof rootEl.querySelectorAll === 'function' ? rootEl : document;

    // 1. Check visible PDF / component loading spinners
    const loaders = scope.querySelectorAll(
      '.react-pdf__message--loading, .rpv-core__spinner, .rpv-core__doc-loading, [data-testid="core__page-layer-loading"], [aria-busy="true"]'
    );
    for (const loader of loaders) {
      const r = loader.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && isRectIntersecting(r, clipRect)) {
        const s = window.getComputedStyle(loader);
        if (s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity) > 0) {
          return false;
        }
      }
    }

    // 2. Check visible react-pdf / react-pdf-viewer / pdf.js pages have painted canvases or SVGs
    const pdfPages = scope.querySelectorAll(PDF_PAGE_SELECTOR);
    if (pdfPages.length > 0) {
      for (const page of pdfPages) {
        const r = page.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0 || !isRectIntersecting(r, clipRect)) {
          continue;
        }
        const canvas = page.querySelector('canvas');
        if (canvas) {
          const cs = window.getComputedStyle(canvas);
          if (cs.visibility === 'hidden' || cs.display === 'none' || !isCanvasPainted(canvas)) {
            return false;
          }
          continue;
        }
        const svg = page.querySelector('svg');
        if (svg && svg.childNodes.length > 0) {
          continue;
        }
        // PDF page container is visible in viewport but neither canvas nor svg has mounted yet
        return false;
      }
    }

    // 3. Check standalone react-pdf canvases directly if user selected a canvas or inner layer
    const canvases = scope.querySelectorAll('canvas.react-pdf__Page__canvas, .rpv-core__canvas-layer canvas');
    for (const canvas of canvases) {
      const r = canvas.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && isRectIntersecting(r, clipRect)) {
        if (!isCanvasPainted(canvas)) {
          return false;
        }
      }
    }

    // 4. Check visible images have finished loading
    const imgs = scope.querySelectorAll('img');
    for (const img of imgs) {
      if (!img.currentSrc && !img.src) continue;
      const r = img.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && isRectIntersecting(r, clipRect)) {
        if (!img.complete) {
          return false;
        }
      }
    }

    return true;
  }

  function waitTwoAnimationFrames() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }

  async function waitForVisibleContentReady(rootEl, clipRect, baseDelayMs = 200, maxWaitMs = 2500) {
    await new Promise((r) => setTimeout(r, baseDelayMs));
    await waitTwoAnimationFrames();

    const deadline = Date.now() + maxWaitMs;
    let waitedForAsync = false;

    while (Date.now() < deadline) {
      if (checkVisibleContentReady(rootEl, clipRect)) {
        break;
      }
      waitedForAsync = true;
      await new Promise((r) => setTimeout(r, 110));
    }

    // Give PDF.js text/annotation layers a short settle beat after canvas paint completes
    if (waitedForAsync) {
      await new Promise((r) => setTimeout(r, 150));
      await waitTwoAnimationFrames();
    }
  }

  function startElementSelection() {
    if (isSelectionActive) return;
    isSelectionActive = true;
    activeSelectedElement = null;

    const host = document.createElement('div');
    host.id = '__webshot_element_host';
    host.style.pointerEvents = 'none';
    const shadow = host.attachShadow({ mode: 'open' });

    const cursorStyle = document.createElement('style');
    cursorStyle.id = '__webshot_element_cursor';
    cursorStyle.textContent = '* { cursor: crosshair !important; }';
    document.head.appendChild(cursorStyle);

    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
        pointer-events: none;
      }
      .overlay-root {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        pointer-events: none;
      }
      .instruction-pill {
        position: fixed;
        top: 20px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(15, 23, 42, 0.94);
        color: #f8fafc;
        padding: 8px 16px;
        border-radius: 9999px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 12px;
        font-weight: 500;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
        pointer-events: none;
        z-index: 2147483647;
        border: 1px solid rgba(255, 255, 255, 0.16);
        white-space: nowrap;
      }
      .highlight-box {
        position: fixed;
        pointer-events: none;
        display: none;
        border: 2px solid #3b82f6;
        background: rgba(59, 130, 246, 0.18);
        box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.75);
        border-radius: 2px;
        box-sizing: border-box;
        transition: top 0.04s ease-out, left 0.04s ease-out, width 0.04s ease-out, height 0.04s ease-out;
      }
      .element-tooltip {
        position: fixed;
        pointer-events: none;
        display: none;
        align-items: center;
        gap: 6px;
        background: rgba(15, 23, 42, 0.96);
        color: #e2e8f0;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        line-height: 1;
        padding: 5px 8px;
        border-radius: 5px;
        border: 1px solid rgba(96, 165, 250, 0.45);
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
        white-space: nowrap;
        max-width: 380px;
        z-index: 2147483647;
      }
      .tag-name {
        color: #c084fc;
        font-weight: 700;
      }
      .selector-meta {
        color: #60a5fa;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 200px;
      }
      .dim-sep {
        color: #475569;
      }
      .dim-text {
        color: #94a3b8;
        font-weight: 600;
      }
    `;

    const overlayRoot = document.createElement('div');
    overlayRoot.className = 'overlay-root';

    const pill = document.createElement('div');
    pill.className = 'instruction-pill';
    pill.textContent = 'Hover any component and click to capture. Use Up/Down for parent/child, ESC to cancel.';

    const highlightBox = document.createElement('div');
    highlightBox.className = 'highlight-box';

    const tooltip = document.createElement('div');
    tooltip.className = 'element-tooltip';

    const tagSpan = document.createElement('span');
    tagSpan.className = 'tag-name';

    const metaSpan = document.createElement('span');
    metaSpan.className = 'selector-meta';

    const sepSpan = document.createElement('span');
    sepSpan.className = 'dim-sep';
    sepSpan.textContent = '|';

    const dimSpan = document.createElement('span');
    dimSpan.className = 'dim-text';

    tooltip.appendChild(tagSpan);
    tooltip.appendChild(metaSpan);
    tooltip.appendChild(sepSpan);
    tooltip.appendChild(dimSpan);

    overlayRoot.appendChild(pill);
    overlayRoot.appendChild(highlightBox);
    overlayRoot.appendChild(tooltip);
    shadow.appendChild(style);
    shadow.appendChild(overlayRoot);
    document.documentElement.appendChild(host);

    let hoveredElement = null;
    let childHistory = [];
    let lastMouseX = -1;
    let lastMouseY = -1;

    function updateHighlight(el) {
      if (!el || !el.isConnected) {
        highlightBox.style.display = 'none';
        tooltip.style.display = 'none';
        return;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        highlightBox.style.display = 'none';
        tooltip.style.display = 'none';
        return;
      }

      highlightBox.style.display = 'block';
      highlightBox.style.left = `${rect.left}px`;
      highlightBox.style.top = `${rect.top}px`;
      highlightBox.style.width = `${rect.width}px`;
      highlightBox.style.height = `${rect.height}px`;

      const { tag, id, classes } = getElementDescriptor(el);
      tagSpan.textContent = tag;
      metaSpan.textContent = `${id}${classes}`;
      metaSpan.style.display = id || classes ? 'inline' : 'none';
      const selfScroll = getElementScrollInfo(el);
      if (selfScroll.scrollable) {
        dimSpan.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)} (scroll ${Math.round(selfScroll.scrollHeight)}px)`;
      } else {
        dimSpan.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
      }

      tooltip.style.display = 'flex';
      const tipRect = tooltip.getBoundingClientRect();
      const tipWidth = tipRect.width || 180;
      const tipHeight = tipRect.height || 24;

      const left = Math.max(8, Math.min(rect.left, window.innerWidth - tipWidth - 8));
      let top = rect.top - tipHeight - 8;
      if (top < 8) {
        if (rect.bottom + tipHeight + 8 <= window.innerHeight) {
          top = rect.bottom + 8;
        } else {
          top = Math.max(8, rect.top + 8);
        }
      }

      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${top}px`;
    }

    function cleanup() {
      if (host && host.parentNode) {
        host.parentNode.removeChild(host);
      }
      if (cursorStyle && cursorStyle.parentNode) {
        cursorStyle.parentNode.removeChild(cursorStyle);
      }
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('mouseup', onMouseUp, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize, true);
      isSelectionActive = false;
    }

    function captureCurrentElement() {
      const target = hoveredElement;
      cleanup();

      if (!target || !target.isConnected) {
        return;
      }

      const rect = target.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) {
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      const tag = target.tagName ? target.tagName.toLowerCase() : 'element';
      const plan = resolveElementCapturePlan(target);

      if (plan.strategy === 'viewport') {
        const clip = computeVisibleClipRect(target);
        const x = Math.max(clip.left, rect.left);
        const y = Math.max(clip.top, rect.top);
        const right = Math.min(clip.right, rect.right);
        const bottom = Math.min(clip.bottom, rect.bottom);
        const width = right - x;
        const height = bottom - y;

        if (width < 2 || height < 2) {
          return;
        }

        // Wait two animation frames so overlay removal is fully repainted
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            chrome.runtime.sendMessage({
              action: 'capture_selected_element',
              mode: 'viewport',
              tag,
              rect: { x, y, width, height, dpr }
            });
          });
        });
        return;
      }

      activeSelectedElement = plan.captureEl;
      activeScrollContainer = plan.scrollContainer;
      activeCaptureStrategy = plan.strategy;

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          chrome.runtime.sendMessage({
            action: 'capture_selected_element',
            mode: 'scroll',
            strategy: plan.strategy,
            tag
          });
        });
      });
    }

    function onMouseMove(e) {
      // Avoid resetting keyboard navigation on tiny sub-pixel mouse jitter
      if (Math.abs(e.clientX - lastMouseX) < 2 && Math.abs(e.clientY - lastMouseY) < 2) {
        return;
      }
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;

      // Move instruction pill away from top edge when inspecting headers/navbars
      if (e.clientY < 80) {
        pill.style.top = 'auto';
        pill.style.bottom = '20px';
      } else {
        pill.style.top = '20px';
        pill.style.bottom = 'auto';
      }

      const el = getDeepElementFromPoint(e.clientX, e.clientY, host);
      if (el && el !== hoveredElement) {
        hoveredElement = el;
        childHistory = [];
        updateHighlight(hoveredElement);
      }
    }

    function onMouseDown(e) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.button === 1) {
        cleanup();
      }
    }

    function onMouseUp(e) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    }

    function onClick(e) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.button !== 0) return;
      captureCurrentElement();
    }

    function onContextMenu(e) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      cleanup();
    }

    function onScrollOrResize() {
      if (hoveredElement) {
        updateHighlight(hoveredElement);
      }
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup();
        return;
      }

      if (e.key === 'Enter' && hoveredElement) {
        e.preventDefault();
        e.stopPropagation();
        captureCurrentElement();
        return;
      }

      if (e.key === 'ArrowUp' && hoveredElement) {
        e.preventDefault();
        e.stopPropagation();
        const parent =
          hoveredElement.parentElement ||
          (hoveredElement.getRootNode && hoveredElement.getRootNode().host) ||
          null;
        if (parent && parent !== document.documentElement) {
          childHistory.push(hoveredElement);
          hoveredElement = parent;
          updateHighlight(hoveredElement);
        }
        return;
      }

      if (e.key === 'ArrowDown' && hoveredElement) {
        e.preventDefault();
        e.stopPropagation();
        if (childHistory.length > 0) {
          hoveredElement = childHistory.pop();
          updateHighlight(hoveredElement);
        } else {
          for (const child of hoveredElement.children) {
            const r = child.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              hoveredElement = child;
              updateHighlight(hoveredElement);
              break;
            }
          }
        }
      }
    }

    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mouseup', onMouseUp, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize, true);
  }

  function injectCaptureStyle() {
    let style = document.getElementById('__webshot_capture_style');
    if (!style) {
      style = document.createElement('style');
      style.id = '__webshot_capture_style';
      style.textContent = `
        * {
          scroll-behavior: auto !important;
          scrollbar-width: none !important;
        }
        *::-webkit-scrollbar {
          display: none !important;
          width: 0 !important;
          height: 0 !important;
        }
      `;
      document.head.appendChild(style);
    }
  }

  async function ensureElementInWindowViewport(el) {
    if (!el || isElementFixed(el)) return;
    const rect = el.getBoundingClientRect();
    const fullyInWindow =
      rect.top >= 0 &&
      rect.left >= 0 &&
      rect.bottom <= window.innerHeight &&
      rect.right <= window.innerWidth;
    if (fullyInWindow) return;

    const docX = Math.max(0, rect.left + window.scrollX);
    const docY = Math.max(0, rect.top + window.scrollY);
    const targetX = rect.width <= window.innerWidth && docX + rect.width <= window.innerWidth
      ? 0
      : Math.floor(docX);
    const targetY = rect.height <= window.innerHeight
      ? Math.max(0, Math.round(docY - (window.innerHeight - rect.height) / 2))
      : Math.floor(docY);

    window.scrollTo(targetX, targetY);
    await new Promise((r) => setTimeout(r, 120));
  }

  async function handlePrepareElementCapture() {
    removeSelectionSnapPill();
    if (!activeSelectedElement || !activeSelectedElement.isConnected) {
      return null;
    }
    if (activeScrollContainer && !activeScrollContainer.isConnected) {
      return null;
    }

    originalScrollX = window.scrollX;
    originalScrollY = window.scrollY;
    hiddenStickyElements = [];
    hiddenStickySet = new Set();

    if (activeScrollContainer) {
      savedContainerScrollLeft = activeScrollContainer.scrollLeft || 0;
      savedContainerScrollTop = activeScrollContainer.scrollTop || 0;
      hasSavedContainerScroll = true;
    } else {
      hasSavedContainerScroll = false;
    }

    injectCaptureStyle();
    await new Promise((r) => setTimeout(r, 100));

    const strategy = activeCaptureStrategy;
    const dpr = window.devicePixelRatio || 1;

    if (strategy === 'self' && activeScrollContainer) {
      await ensureElementInWindowViewport(activeScrollContainer);
      const sc = activeScrollContainer;
      sc.scrollLeft = 0;
      sc.scrollTop = 0;
      sc.dispatchEvent(new Event('scroll'));

      const clip = computeElementInnerClipRect(sc);
      await waitForVisibleContentReady(sc, clip, 140, 2000);

      const rect = sc.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const freshClip = computeElementInnerClipRect(sc);

      return {
        strategy: 'self',
        totalWidth: sc.scrollWidth,
        totalHeight: sc.scrollHeight,
        clientWidth: sc.clientWidth,
        clientHeight: sc.clientHeight,
        elemDocX: Math.max(0, rect.left + window.scrollX),
        elemDocY: Math.max(0, rect.top + window.scrollY),
        elemWidth: rect.width,
        elemHeight: rect.height,
        clipWidth: Math.max(1, freshClip.right - freshClip.left),
        clipHeight: Math.max(1, freshClip.bottom - freshClip.top),
        baseWindowX: window.scrollX,
        baseWindowY: window.scrollY,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        dpr
      };
    }

    if (strategy === 'ancestor' && activeScrollContainer) {
      await ensureElementInWindowViewport(activeScrollContainer);
      const sc = activeScrollContainer;
      const scRect = sc.getBoundingClientRect();
      const scInnerLeft = scRect.left + (sc.clientLeft || 0);
      const scInnerTop = scRect.top + (sc.clientTop || 0);
      const tRect = activeSelectedElement.getBoundingClientRect();

      const startScrollLeft = Math.max(0, Math.floor(tRect.left - scInnerLeft + sc.scrollLeft));
      const startScrollTop = Math.max(0, Math.floor(tRect.top - scInnerTop + sc.scrollTop));

      sc.scrollLeft = startScrollLeft;
      sc.scrollTop = startScrollTop;
      sc.dispatchEvent(new Event('scroll'));

      const clip = computeVisibleClipRect(activeSelectedElement);
      await waitForVisibleContentReady(activeSelectedElement, clip, 140, 2000);

      const freshRect = activeSelectedElement.getBoundingClientRect();
      if (freshRect.width <= 0 || freshRect.height <= 0) return null;
      const freshClip = computeVisibleClipRect(activeSelectedElement);

      return {
        strategy: 'ancestor',
        totalWidth: freshRect.width,
        totalHeight: freshRect.height,
        startScrollLeft,
        startScrollTop,
        containerScrollWidth: sc.scrollWidth,
        containerScrollHeight: sc.scrollHeight,
        clipWidth: Math.max(1, freshClip.right - freshClip.left),
        clipHeight: Math.max(1, freshClip.bottom - freshClip.top),
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        dpr
      };
    }

    // Window-scrolled element
    const rect = activeSelectedElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }

    const elemDocX = Math.max(0, rect.left + window.scrollX);
    const elemDocY = Math.max(0, rect.top + window.scrollY);
    const startPageX = rect.width <= window.innerWidth && elemDocX + rect.width <= window.innerWidth
      ? 0
      : Math.floor(elemDocX);
    const startPageY = rect.height <= window.innerHeight
      ? Math.max(0, Math.round(elemDocY - (window.innerHeight - rect.height) / 2))
      : Math.floor(elemDocY);

    window.scrollTo(startPageX, startPageY);
    const clip = computeVisibleClipRect(activeSelectedElement);
    await waitForVisibleContentReady(activeSelectedElement, clip, 140, 2000);

    const freshRect = activeSelectedElement.getBoundingClientRect();
    const freshClip = computeVisibleClipRect(activeSelectedElement);

    return {
      strategy: 'window',
      elemDocX: Math.max(0, freshRect.left + window.scrollX),
      elemDocY: Math.max(0, freshRect.top + window.scrollY),
      startPageX,
      startPageY,
      totalWidth: freshRect.width,
      totalHeight: freshRect.height,
      clipWidth: Math.max(1, freshClip.right - freshClip.left),
      clipHeight: Math.max(1, freshClip.bottom - freshClip.top),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      dpr
    };
  }

  async function handleScrollElementStep(params) {
    if (!activeSelectedElement || !activeSelectedElement.isConnected) {
      return null;
    }

    const strategy = params.strategy || activeCaptureStrategy;
    const index = params.index || 0;

    // On step 0, hide unrelated fixed/sticky overlays outside our target/container
    if (index === 0) {
      hideStickyAndFixed(activeScrollContainer || activeSelectedElement, activeSelectedElement);
    } else if (index === 1) {
      // On subsequent slices, also hide internal sticky headers so they do not repeat
      hideInternalStickyElements(activeScrollContainer || activeSelectedElement);
    }

    if (strategy === 'self' && activeScrollContainer) {
      const sc = activeScrollContainer;
      if (!sc.isConnected) return null;

      if (typeof params.pageX === 'number' && typeof params.pageY === 'number') {
        window.scrollTo(params.pageX, params.pageY);
      }
      sc.scrollLeft = params.scrollLeft || 0;
      sc.scrollTop = params.scrollTop || 0;
      sc.dispatchEvent(new Event('scroll'));

      const clip = computeElementInnerClipRect(sc);
      await waitForVisibleContentReady(sc, clip, 200, 2500);

      if (!sc.isConnected) return null;
      const rect = sc.getBoundingClientRect();
      const freshClip = computeElementInnerClipRect(sc);

      return {
        strategy: 'self',
        rectLeft: rect.left,
        rectTop: rect.top,
        rectWidth: rect.width,
        rectHeight: rect.height,
        clientLeft: sc.clientLeft || 0,
        clientTop: sc.clientTop || 0,
        clientWidth: sc.clientWidth,
        clientHeight: sc.clientHeight,
        scrollLeft: sc.scrollLeft,
        scrollTop: sc.scrollTop,
        scrollWidth: sc.scrollWidth,
        scrollHeight: sc.scrollHeight,
        windowX: window.scrollX,
        windowY: window.scrollY,
        clipLeft: freshClip.left,
        clipTop: freshClip.top,
        clipRight: freshClip.right,
        clipBottom: freshClip.bottom,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight
      };
    }

    if (strategy === 'ancestor' && activeScrollContainer) {
      const sc = activeScrollContainer;
      if (!sc.isConnected) return null;

      sc.scrollLeft = params.scrollLeft || 0;
      sc.scrollTop = params.scrollTop || 0;
      sc.dispatchEvent(new Event('scroll'));

      const clip = computeVisibleClipRect(activeSelectedElement);
      await waitForVisibleContentReady(activeSelectedElement, clip, 200, 2500);

      if (!activeSelectedElement.isConnected) return null;
      const rect = activeSelectedElement.getBoundingClientRect();
      const freshClip = computeVisibleClipRect(activeSelectedElement);

      return {
        strategy: 'ancestor',
        rectLeft: rect.left,
        rectTop: rect.top,
        rectWidth: rect.width,
        rectHeight: rect.height,
        scrollLeft: sc.scrollLeft,
        scrollTop: sc.scrollTop,
        clipLeft: freshClip.left,
        clipTop: freshClip.top,
        clipRight: freshClip.right,
        clipBottom: freshClip.bottom,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight
      };
    }

    // Window scroll
    window.scrollTo(params.pageX || 0, params.pageY || 0);
    const clip = computeVisibleClipRect(activeSelectedElement);
    await waitForVisibleContentReady(activeSelectedElement, clip, 200, 2500);

    if (!activeSelectedElement.isConnected) return null;
    const rect = activeSelectedElement.getBoundingClientRect();
    const freshClip = computeVisibleClipRect(activeSelectedElement);

    return {
      strategy: 'window',
      rectLeft: rect.left,
      rectTop: rect.top,
      rectWidth: rect.width,
      rectHeight: rect.height,
      scrollLeft: window.scrollX,
      scrollTop: window.scrollY,
      clipLeft: freshClip.left,
      clipTop: freshClip.top,
      clipRight: freshClip.right,
      clipBottom: freshClip.bottom,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight
    };
  }

  function cleanupElementCapture() {
    cleanupFullPage();
    if (activeScrollContainer && hasSavedContainerScroll) {
      try {
        activeScrollContainer.scrollLeft = savedContainerScrollLeft;
        activeScrollContainer.scrollTop = savedContainerScrollTop;
      } catch (_) {
        // Element might have been detached
      }
    }
    hasSavedContainerScroll = false;
    activeScrollContainer = null;
    activeSelectedElement = null;
    activeCaptureStrategy = 'window';
  }

  // ---------------------------------------------------------------------------
  // Full Page Capture Logic (No in-page DOM overlays)
  // ---------------------------------------------------------------------------

  async function handlePrepareFullPage() {
    removeSelectionSnapPill();
    originalScrollX = window.scrollX;
    originalScrollY = window.scrollY;
    hiddenStickyElements = [];
    hiddenStickySet = new Set();

    // Inject temporary styles to disable smooth scrolling and hide scrollbars
    injectCaptureStyle();

    // Scroll to top
    window.scrollTo(0, 0);

    // Give the page time to settle after scrolling to top
    await waitForVisibleContentReady(
      document.body,
      { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
      150,
      2000
    );

    const doc = document.documentElement;
    const body = document.body || {};

    const totalWidth = Math.max(
      doc.scrollWidth || 0,
      body.scrollWidth || 0,
      doc.offsetWidth || 0,
      body.offsetWidth || 0,
      doc.clientWidth || 0,
      window.innerWidth
    );

    const totalHeight = Math.max(
      doc.scrollHeight || 0,
      body.scrollHeight || 0,
      doc.offsetHeight || 0,
      body.offsetHeight || 0,
      doc.clientHeight || 0,
      window.innerHeight
    );

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;

    return {
      totalWidth,
      totalHeight,
      viewportWidth,
      viewportHeight,
      dpr
    };
  }

  async function handleScrollToStep(y, index, total) {
    // Hide fixed and sticky elements starting from step 1 so they don't repeat
    if (index > 0 && hiddenStickyElements.length === 0) {
      hideStickyAndFixed();
    }

    window.scrollTo(0, y);

    // Wait for repainting, lazy-loaded images, and PDF canvases
    await waitForVisibleContentReady(
      document.body,
      { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
      220,
      2500
    );

    return { ready: true };
  }

  function hideSingleStickyElement(el) {
    if (!el || hiddenStickySet.has(el)) return;
    hiddenStickySet.add(el);
    hiddenStickyElements.push({
      el,
      origVisibility: el.style.visibility
    });
    el.style.visibility = 'hidden';
  }

  function hideStickyAndFixed(excludeEl = null, secondaryExcludeEl = null) {
    const candidates = document.querySelectorAll(
      'header, nav, aside, footer, div, section, thead, [class*="header"], [class*="nav"], [class*="sticky"], [class*="fixed"], [class*="toolbar"]'
    );
    for (const el of candidates) {
      if (el.id && el.id.startsWith('__webshot_')) continue;
      if (excludeEl && (el === excludeEl || el.contains(excludeEl) || excludeEl.contains(el))) {
        continue;
      }
      if (
        secondaryExcludeEl &&
        (el === secondaryExcludeEl || el.contains(secondaryExcludeEl) || secondaryExcludeEl.contains(el))
      ) {
        continue;
      }
      const pos = window.getComputedStyle(el).position;
      if (pos === 'fixed' || pos === 'sticky') {
        hideSingleStickyElement(el);
      }
    }
  }

  const SKIP_STICKY_TAGS = new Set([
    'SPAN', 'BR', 'PATH', 'CIRCLE', 'RECT', 'LINE', 'POLYGON', 'G', 'DEFS', 'USE',
    'B', 'I', 'EM', 'STRONG', 'SMALL', 'SUB', 'SUP', 'CANVAS', 'IMG', 'INPUT', 'OPTION'
  ]);

  function hideInternalStickyElements(containerEl) {
    if (!containerEl || typeof containerEl.querySelectorAll !== 'function') return;
    const descendants = containerEl.querySelectorAll('*');
    for (const el of descendants) {
      if (el === containerEl || el === activeSelectedElement) continue;
      if (SKIP_STICKY_TAGS.has(el.tagName)) continue;
      if (el.id && el.id.startsWith('__webshot_')) continue;
      // Do not hide ancestors of the selected element
      if (activeSelectedElement && el.contains(activeSelectedElement)) continue;
      const pos = window.getComputedStyle(el).position;
      if (pos === 'fixed' || pos === 'sticky') {
        hideSingleStickyElement(el);
      }
    }
  }

  function restoreStickyAndFixed() {
    for (const item of hiddenStickyElements) {
      try {
        item.el.style.visibility = item.origVisibility;
      } catch (_) {
        // Element might have been detached
      }
    }
    hiddenStickyElements = [];
    hiddenStickySet = new Set();
  }

  function cleanupFullPage() {
    restoreStickyAndFixed();

    const style = document.getElementById('__webshot_capture_style');
    if (style) {
      style.remove();
    }

    window.scrollTo(originalScrollX, originalScrollY);
  }

  // ---------------------------------------------------------------------------
  // Selected Text / Code Detection & Quick-Snap Floating Pill
  // ---------------------------------------------------------------------------

  const LANGUAGE_ALIASES = {
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    javascript: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    typescript: 'typescript',
    py: 'python',
    python: 'python',
    go: 'go',
    golang: 'go',
    rs: 'rust',
    rust: 'rust',
    java: 'java',
    kt: 'java',
    kotlin: 'java',
    c: 'c',
    h: 'c',
    cpp: 'c',
    cxx: 'c',
    cc: 'c',
    csharp: 'c',
    cs: 'c',
    html: 'html',
    xml: 'html',
    svg: 'html',
    css: 'css',
    scss: 'css',
    sass: 'css',
    less: 'css',
    json: 'json',
    jsonc: 'json',
    sh: 'bash',
    bash: 'bash',
    zsh: 'bash',
    shell: 'bash',
    sql: 'sql',
    postgres: 'sql',
    mysql: 'sql',
    yaml: 'yaml',
    yml: 'yaml'
  };

  function dedentText(raw) {
    const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = normalized.split('\n');

    while (lines.length > 0 && lines[0].trim() === '') {
      lines.shift();
    }
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
      lines.pop();
    }

    let minIndent = Infinity;
    for (const line of lines) {
      if (line.trim() === '') continue;
      const match = line.match(/^[\t ]*/);
      const indent = match ? match[0].length : 0;
      if (indent < minIndent) {
        minIndent = indent;
      }
    }

    if (!Number.isFinite(minIndent) || minIndent === 0) {
      return lines.join('\n');
    }

    return lines
      .map((line) => (line.trim() === '' ? '' : line.slice(minIndent)))
      .join('\n');
  }

  function extractLanguageFromNode(node) {
    let cur = node && node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    let isCodeContainer = false;
    let detectedLang = null;
    let depth = 0;

    while (cur && cur !== document.body && depth < 12) {
      const tag = cur.tagName ? cur.tagName.toUpperCase() : '';
      if (tag === 'CODE' || tag === 'PRE' || tag === 'SAMP' || tag === 'KBD') {
        isCodeContainer = true;
      }

      if (cur.classList && cur.classList.length > 0) {
        for (const cls of cur.classList) {
          const lower = cls.toLowerCase();
          if (
            lower === 'hljs' ||
            lower === 'highlight' ||
            lower.includes('codemirror') ||
            lower.includes('monaco-editor') ||
            lower.includes('prism') ||
            lower.includes('code-block') ||
            lower.includes('blob-code')
          ) {
            isCodeContainer = true;
          }

          const langMatch = lower.match(/^(?:language|lang|highlight-source|source)-([a-z0-9#+-]+)$/);
          if (langMatch && LANGUAGE_ALIASES[langMatch[1]]) {
            isCodeContainer = true;
            detectedLang = LANGUAGE_ALIASES[langMatch[1]];
          }
        }
      }

      const dataLang = cur.getAttribute && (cur.getAttribute('data-language') || cur.getAttribute('data-lang'));
      if (dataLang && LANGUAGE_ALIASES[dataLang.toLowerCase()]) {
        isCodeContainer = true;
        detectedLang = LANGUAGE_ALIASES[dataLang.toLowerCase()];
      }

      if (!isCodeContainer && depth < 4) {
        try {
          const font = window.getComputedStyle(cur).fontFamily.toLowerCase();
          if (
            font.includes('monospace') ||
            font.includes('consolas') ||
            font.includes('menlo') ||
            font.includes('courier') ||
            font.includes('fira code') ||
            font.includes('jetbrains') ||
            font.includes('sf mono')
          ) {
            isCodeContainer = true;
          }
        } catch (_) {}
      }

      if (detectedLang) break;
      cur = cur.parentElement;
      depth++;
    }

    return { isCodeContainer, detectedLang };
  }

  function detectCodeFromText(text) {
    const trimmed = text.trim();
    if (!trimmed) return { isCode: false, language: 'auto' };

    // JSON object/array check
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        JSON.parse(trimmed);
        return { isCode: true, language: 'json' };
      } catch (_) {}
    }

    // Specific language signatures
    if (/^\s*package\s+\w+|\bfunc\s+(\([^)]+\)\s*)?\w+\s*\(|:=/.test(text)) {
      return { isCode: true, language: 'go' };
    }
    if (/^\s*(def|class)\s+\w+.*:\s*$/m.test(text) || /^\s*from\s+[\w.]+\s+import\s+/m.test(text)) {
      return { isCode: true, language: 'python' };
    }
    if (/\bfn\s+\w+\s*(<[^>]+>)?\s*\(|\blet\s+mut\s+|\bimpl\s+\w+/.test(text)) {
      return { isCode: true, language: 'rust' };
    }
    if (/^\s*(SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE)\b/im.test(text)) {
      return { isCode: true, language: 'sql' };
    }
    if (/^\s*#!\//.test(text) || /^\s*\$\s+[a-z0-9._-]+/m.test(text)) {
      return { isCode: true, language: 'bash' };
    }
    if (/<\/?[a-zA-Z][\w-]*(\s+[^>]*)?>/.test(text) && /<\/[a-zA-Z][\w-]*>/.test(text)) {
      return { isCode: true, language: 'html' };
    }
    if (/\b(const|let|var|function|async|await|export|import)\b/.test(text) && /[{};=>()]/.test(text)) {
      const isTs = /:\s*(string|number|boolean|any|void|unknown|Promise<|Record<)|\binterface\s+\w+/.test(text);
      return { isCode: true, language: isTs ? 'typescript' : 'javascript' };
    }

    // General code heuristics
    let signals = 0;
    if (/[{};]\s*$/m.test(text)) signals++;
    if (/\b(return|if|else|for|while|switch|try|catch|class|struct|enum)\s*[({]/.test(text)) signals++;
    if (/=>|===|!==|&&|\|\||->|::/.test(text)) signals++;
    if (/^\s*(\/\/|\/\*|\*\/)/m.test(text)) signals++;
    if (/\b\w+\([^)]*\)\s*[{;]/.test(text)) signals++;

    if (signals >= 2) {
      return { isCode: true, language: 'auto' };
    }

    return { isCode: false, language: 'auto' };
  }

  function isEditableElement(el) {
    if (!el) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function getSelectionDetails(includeEditable = false) {
    const sel = window.getSelection();
    let rawText = sel ? sel.toString() : '';
    let anchorNode = sel ? sel.anchorNode : null;

    if ((!rawText || !rawText.trim()) && includeEditable) {
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') &&
        typeof active.selectionStart === 'number' &&
        active.selectionStart !== active.selectionEnd
      ) {
        rawText = active.value.slice(active.selectionStart, active.selectionEnd);
        anchorNode = active;
      }
    }

    const cleaned = dedentText(rawText || '');
    if (!cleaned || cleaned.length < 2) {
      return null;
    }

    const domHint = extractLanguageFromNode(anchorNode);
    const textHint = detectCodeFromText(cleaned);

    const isCode = domHint.isCodeContainer || textHint.isCode;
    const language = domHint.detectedLang || (textHint.isCode ? textHint.language : 'auto');

    return {
      text: cleaned,
      isCode,
      language,
      sourceTitle: document.title || '',
      sourceUrl: window.location.href || '',
      sourceHost: window.location.hostname || ''
    };
  }

  function removeSelectionSnapPill() {
    if (selectionCheckTimer) {
      clearTimeout(selectionCheckTimer);
      selectionCheckTimer = null;
    }
    if (selectionSnapHost && selectionSnapHost.parentNode) {
      selectionSnapHost.parentNode.removeChild(selectionSnapHost);
    }
    selectionSnapHost = null;
  }

  function showSelectionSnapPill(range, details) {
    removeSelectionSnapPill();

    const rects = range.getClientRects();
    const targetRect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect();
    if (!targetRect || (targetRect.width === 0 && targetRect.height === 0)) {
      return;
    }

    const host = document.createElement('div');
    host.id = '__webshot_text_snap_host';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
      }
      .snap-pill {
        position: fixed;
        z-index: 2147483647;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 6px 11px;
        background: rgba(15, 23, 42, 0.96);
        color: #f8fafc;
        border: 1px solid rgba(96, 165, 250, 0.55);
        border-radius: 9999px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 12px;
        font-weight: 600;
        line-height: 1;
        cursor: pointer;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
        user-select: none;
        transition: transform 0.12s ease, background-color 0.12s ease, border-color 0.12s ease;
        animation: webshotFadeIn 0.12s ease-out;
      }
      .snap-pill:hover {
        background: #1d4ed8;
        border-color: #93c5fd;
        transform: translateY(-1px);
      }
      .snap-pill svg {
        width: 14px;
        height: 14px;
        color: #60a5fa;
        flex-shrink: 0;
      }
      .snap-pill:hover svg {
        color: #ffffff;
      }
      @keyframes webshotFadeIn {
        from { opacity: 0; transform: translateY(3px); }
        to { opacity: 1; transform: translateY(0); }
      }
    `;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'snap-pill';
    btn.title = 'Create styled screenshot card with WebShot';

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');

    const path1 = document.createElementNS(svgNS, 'path');
    path1.setAttribute('d', 'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z');
    const circle = document.createElementNS(svgNS, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '13');
    circle.setAttribute('r', '3');
    svg.appendChild(path1);
    svg.appendChild(circle);

    const label = document.createElement('span');
    label.textContent = details.isCode ? 'Snap Code' : 'Snap Text';

    btn.appendChild(svg);
    btn.appendChild(label);

    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const freshDetails = getSelectionDetails(false) || details;
      removeSelectionSnapPill();
      chrome.runtime.sendMessage({
        action: 'open_text_snap',
        payload: freshDetails
      });
    });

    shadow.appendChild(style);
    shadow.appendChild(btn);
    document.documentElement.appendChild(host);
    selectionSnapHost = host;

    // Position near the end of the selection, clamped within viewport
    const pillRect = btn.getBoundingClientRect();
    const pillW = pillRect.width || 110;
    const pillH = pillRect.height || 28;

    let left = targetRect.right - pillW / 2;
    left = Math.max(10, Math.min(left, window.innerWidth - pillW - 10));

    let top = targetRect.bottom + 8;
    if (top + pillH + 10 > window.innerHeight) {
      top = Math.max(10, targetRect.top - pillH - 8);
    }

    btn.style.left = `${Math.round(left)}px`;
    btn.style.top = `${Math.round(top)}px`;
  }

  function scheduleSelectionSnapCheck(targetEl) {
    if (!showSelectionSnapEnabled || isSelectionActive) return;
    if (selectionSnapHost && targetEl && (targetEl === selectionSnapHost || selectionSnapHost.contains(targetEl))) {
      return;
    }

    if (selectionCheckTimer) {
      clearTimeout(selectionCheckTimer);
    }

    selectionCheckTimer = setTimeout(() => {
      selectionCheckTimer = null;
      if (!showSelectionSnapEnabled || isSelectionActive) {
        removeSelectionSnapPill();
        return;
      }

      if (isEditableElement(document.activeElement)) {
        removeSelectionSnapPill();
        return;
      }

      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        removeSelectionSnapPill();
        return;
      }

      const details = getSelectionDetails(false);
      if (!details) {
        removeSelectionSnapPill();
        return;
      }

      showSelectionSnapPill(sel.getRangeAt(0), details);
    }, 140);
  }

  document.addEventListener('mouseup', (e) => {
    if (e.button !== 0) return;
    scheduleSelectionSnapCheck(e.target);
  });

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Escape') {
      removeSelectionSnapPill();
      return;
    }
    if (e.shiftKey || e.key === 'a' || e.key === 'A') {
      scheduleSelectionSnapCheck(e.target);
    }
  });

  document.addEventListener('mousedown', (e) => {
    if (!selectionSnapHost) return;
    if (e.target === selectionSnapHost || selectionSnapHost.contains(e.target)) {
      return;
    }
    removeSelectionSnapPill();
  });

  document.addEventListener('selectionchange', () => {
    if (!selectionSnapHost) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) {
      removeSelectionSnapPill();
    }
  });

  window.addEventListener('scroll', () => {
    if (selectionSnapHost) {
      removeSelectionSnapPill();
    }
  }, true);

  window.addEventListener('resize', () => {
    if (selectionSnapHost) {
      removeSelectionSnapPill();
    }
  });
})();
