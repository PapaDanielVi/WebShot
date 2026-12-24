// Background Service Worker for WebShot

const inMemoryScreenshots = new Map();
const inMemoryTextSnaps = new Map();
const activeCaptures = new Map();
const CONTEXT_MENU_SNAP_ID = 'webshot-snap-selection';

function setupContextMenus() {
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: CONTEXT_MENU_SNAP_ID,
        title: 'WebShot: Create CodeSnap Screenshot',
        contexts: ['selection']
      });
    });
  } catch (_) {
    // Ignore if contextMenus unavailable
  }
}

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenus();
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenus();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_SNAP_ID) return;

  let payload = null;
  if (tab && typeof tab.id === 'number') {
    try {
      await ensureContentScriptInjected(tab.id);
      payload = await chrome.tabs.sendMessage(tab.id, { action: 'get_selection_details' });
    } catch (_) {
      // Fallback to context menu selectionText below
    }
  }

  if (!payload && info.selectionText && info.selectionText.trim()) {
    payload = {
      text: info.selectionText.trim(),
      isCode: false,
      language: 'auto',
      sourceTitle: tab?.title || '',
      sourceUrl: tab?.url || info.pageUrl || '',
      sourceHost: getSanitizedDomain(tab?.url || info.pageUrl || '')
    };
  }

  if (payload) {
    await handleOpenTextSnap(tab, payload);
  }
});

// Rate limiting for chrome.tabs.captureVisibleTab.
// Chromium caps captureVisibleTab at chrome.tabs.MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND = 2.
// Spacing calls by at least 700ms ensures we never exceed the rolling quota.
const CAPTURE_MIN_INTERVAL_MS = 700;
let lastCaptureTime = 0;
let captureQueue = Promise.resolve();

async function captureVisibleTabThrottled(windowId, options = { format: 'png' }, shouldAbort = null) {
  const task = async () => {
    if (shouldAbort && shouldAbort()) {
      throw new Error('Capture cancelled.');
    }

    const elapsed = Date.now() - lastCaptureTime;
    if (elapsed < CAPTURE_MIN_INTERVAL_MS) {
      await new Promise((resolve) => setTimeout(resolve, CAPTURE_MIN_INTERVAL_MS - elapsed));
    }

    if (shouldAbort && shouldAbort()) {
      throw new Error('Capture cancelled.');
    }

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        lastCaptureTime = Date.now();
        const dataUrl = typeof windowId === 'number'
          ? await chrome.tabs.captureVisibleTab(windowId, options)
          : await chrome.tabs.captureVisibleTab(options);
        return dataUrl;
      } catch (err) {
        const isQuota = err?.message && err.message.includes('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND');
        if (isQuota && attempt < maxAttempts) {
          if (shouldAbort && shouldAbort()) {
            throw new Error('Capture cancelled.');
          }
          await new Promise((resolve) => setTimeout(resolve, 800));
          continue;
        }
        throw err;
      }
    }
  };

  const nextPromise = captureQueue.then(task, task);
  captureQueue = nextPromise.catch(() => {});
  return nextPromise;
}

// Listen for messages from popup or content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.action) {
    case 'capture_visible':
      handleCaptureVisible().then(sendResponse);
      return true;

    case 'start_area_selection':
      handleStartAreaSelection().then(sendResponse);
      return true;

    case 'crop_visible_area':
      handleCropVisibleArea(sender.tab, message.rect).then(sendResponse);
      return true;

    case 'start_element_selection':
      handleStartElementSelection().then(sendResponse);
      return true;

    case 'capture_selected_element':
      handleCaptureSelectedElement(sender.tab, message).then(sendResponse);
      return true;

    case 'start_full_page':
      handleStartFullPage().then(sendResponse);
      return true;

    case 'cancel_capture':
      handleCancelCapture(sender.tab).then(sendResponse);
      return true;

    case 'get_active_capture_status':
      handleGetActiveCaptureStatus().then(sendResponse);
      return true;

    case 'get_screenshot_data':
      handleGetScreenshotData(message.id).then(sendResponse);
      return true;

    case 'open_text_snap':
      handleOpenTextSnap(sender.tab, message.payload).then(sendResponse);
      return true;

    case 'get_active_selection':
      handleGetActiveSelection().then(sendResponse);
      return true;

    case 'get_text_snap_data':
      handleGetTextSnapData(message.id).then(sendResponse);
      return true;

    default:
      return false;
  }
});

// -----------------------------------------------------------------------------
// Tab Utilities
// -----------------------------------------------------------------------------

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    throw new Error('No active tab found.');
  }
  if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('edge://') || tab.url.startsWith('about:') || tab.url.includes('chrome.google.com/webstore')) {
    throw new Error('Chrome extension cannot capture internal browser pages.');
  }
  return tab;
}

async function ensureContentScriptInjected(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { action: 'ping' });
    if (res?.pong) return;
  } catch (_) {
    // Content script not present, inject programmatically
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content/content.js']
  });

  // Brief delay to allow listener registration
  await new Promise((r) => setTimeout(r, 100));
}

function getSanitizedDomain(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/[^a-zA-Z0-9.-]/g, '_');
  } catch (_) {
    return 'website';
  }
}

// -----------------------------------------------------------------------------
// Capture Handlers
// -----------------------------------------------------------------------------

async function handleCancelCapture(senderTab) {
  let targetTabId = senderTab?.id;
  if (!targetTabId) {
    const activeTab = await getActiveTab().catch(() => null);
    targetTabId = activeTab?.id;
  }

  if (targetTabId && activeCaptures.has(targetTabId)) {
    const state = activeCaptures.get(targetTabId);
    state.cancelled = true;
    try {
      await chrome.action.setBadgeText({ text: '', tabId: targetTabId });
    } catch (_) {}
  }
  return { cancelled: true };
}

async function handleGetActiveCaptureStatus() {
  const tab = await getActiveTab().catch(() => null);
  if (tab && activeCaptures.has(tab.id)) {
    const state = activeCaptures.get(tab.id);
    return {
      inProgress: !state.cancelled,
      title: state.title || 'Capturing Full Page',
      current: state.current,
      total: state.total,
      percent: state.percent
    };
  }
  return { inProgress: false };
}

async function handleCaptureVisible() {
  try {
    const tab = await getActiveTab();
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { action: 'hide_selection_snap_pill' });
      if (res?.hidden) {
        await new Promise((r) => setTimeout(r, 60));
      }
    } catch (_) {}

    const dataUrl = await captureVisibleTabThrottled(tab.windowId, { format: 'png' });
    const filename = `screenshot-${getSanitizedDomain(tab.url)}-${Date.now()}.png`;

    await processAndPresentScreenshot({
      dataUrl,
      sourceUrl: tab.url,
      pageTitle: tab.title || 'Screenshot',
      filename,
      type: 'visible'
    });

    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function handleStartAreaSelection() {
  try {
    const tab = await getActiveTab();
    await ensureContentScriptInjected(tab.id);
    await chrome.tabs.sendMessage(tab.id, { action: 'start_area_selection' });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function handleCropVisibleArea(tab, rect) {
  try {
    const activeTab = tab || (await getActiveTab());
    const rawDataUrl = await captureVisibleTabThrottled(activeTab.windowId, { format: 'png' });

    const croppedDataUrl = await cropImage(rawDataUrl, rect);
    const filename = `area-${getSanitizedDomain(activeTab.url)}-${Date.now()}.png`;

    await processAndPresentScreenshot({
      dataUrl: croppedDataUrl,
      sourceUrl: activeTab.url,
      pageTitle: activeTab.title || 'Area Selection',
      filename,
      type: 'area'
    });

    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function handleStartElementSelection() {
  try {
    const tab = await getActiveTab();
    await ensureContentScriptInjected(tab.id);
    await chrome.tabs.sendMessage(tab.id, { action: 'start_element_selection' });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

function getSanitizedTag(tag) {
  if (!tag || typeof tag !== 'string') return 'element';
  const cleaned = tag.toLowerCase().replace(/[^a-z0-9-]/g, '');
  return cleaned || 'element';
}

function buildElementPageSteps(metrics) {
  const { elemDocX, elemDocY, elemWidth, elemHeight, viewportWidth, viewportHeight } = metrics;

  const xSteps = [];
  if (elemWidth <= viewportWidth) {
    const xOffset = elemDocX + elemWidth <= viewportWidth ? 0 : Math.max(0, Math.floor(elemDocX));
    xSteps.push(xOffset);
  } else {
    let curX = Math.max(0, Math.floor(elemDocX));
    const endX = elemDocX + elemWidth;
    while (curX < endX && xSteps.length < 10) {
      xSteps.push(curX);
      if (curX + viewportWidth >= endX) break;
      curX += viewportWidth;
    }
  }

  const ySteps = [];
  if (elemHeight <= viewportHeight) {
    const centeredY = Math.max(0, Math.round(elemDocY - (viewportHeight - elemHeight) / 2));
    ySteps.push(centeredY);
  } else {
    let curY = Math.max(0, Math.floor(elemDocY));
    const endY = elemDocY + elemHeight;
    while (curY < endY && ySteps.length < 40) {
      ySteps.push(curY);
      if (curY + viewportHeight >= endY) break;
      curY += viewportHeight;
    }
  }

  const pageSteps = [];
  for (const x of xSteps) {
    for (const y of ySteps) {
      pageSteps.push({ x, y });
      if (pageSteps.length >= 40) break;
    }
    if (pageSteps.length >= 40) break;
  }
  return pageSteps;
}

function buildElementScrollSteps(contentSize, viewportSize, maxSteps) {
  const maxScroll = Math.max(0, Math.floor(contentSize - viewportSize));
  if (maxScroll <= 0 || viewportSize <= 0) {
    return [0];
  }

  const stride = Math.max(1, Math.floor(viewportSize));
  const steps = [];
  let cur = 0;
  while (cur < maxScroll && steps.length < maxSteps) {
    steps.push(cur);
    cur += stride;
  }
  if (steps.length < maxSteps) {
    steps.push(maxScroll);
  }
  return steps;
}

async function handleCaptureSelectedElement(tab, payload) {
  let tabId = null;
  let needsCleanup = false;
  try {
    const activeTab = tab || (await getActiveTab());
    tabId = activeTab.id;
    const tag = getSanitizedTag(payload.tag);
    const filename = `element-${tag}-${getSanitizedDomain(activeTab.url)}-${Date.now()}.png`;

    // Fast path: element is fixed or already fully inside the current viewport
    if (payload.mode === 'viewport' && payload.rect) {
      const rawDataUrl = await captureVisibleTabThrottled(activeTab.windowId, { format: 'png' });
      const croppedDataUrl = await cropImage(rawDataUrl, payload.rect);

      await processAndPresentScreenshot({
        dataUrl: croppedDataUrl,
        sourceUrl: activeTab.url,
        pageTitle: activeTab.title || 'Element Screenshot',
        filename,
        type: 'element'
      });

      return { success: true };
    }

    // Scroll/stitch path for off-screen, multi-screen, or internally scrollable elements
    needsCleanup = true;
    const metrics = await chrome.tabs.sendMessage(tabId, { action: 'prepare_element_capture' });
    if (!metrics) {
      throw new Error('Failed to measure selected element.');
    }

    const elemWidth = metrics.elemWidth;
    const elemHeight = metrics.elemHeight;
    const dpr = metrics.dpr;
    const isSelfScroll = Boolean(metrics.scrollable);

    const pageSteps = buildElementPageSteps(metrics);
    let steps = [];
    let finalWidth = elemWidth;
    let finalHeight = elemHeight;

    if (isSelfScroll) {
      finalWidth = metrics.scrollWidth;
      finalHeight = metrics.scrollHeight;

      const xSteps = buildElementScrollSteps(metrics.scrollWidth, metrics.clientWidth, 10);
      const ySteps = buildElementScrollSteps(metrics.scrollHeight, metrics.clientHeight, 40);
      const selfSteps = [];
      for (const scrollLeft of xSteps) {
        for (const scrollTop of ySteps) {
          selfSteps.push({ scrollLeft, scrollTop });
          if (selfSteps.length >= 40) break;
        }
        if (selfSteps.length >= 40) break;
      }

      for (const page of pageSteps) {
        for (const self of selfSteps) {
          steps.push({
            pageX: page.x,
            pageY: page.y,
            scrollLeft: self.scrollLeft,
            scrollTop: self.scrollTop
          });
          if (steps.length >= 40) break;
        }
        if (steps.length >= 40) break;
      }
    } else {
      steps = pageSteps.map((page) => ({ pageX: page.x, pageY: page.y }));
    }

    if (steps.length === 0) {
      throw new Error('Selected element has no capturable area.');
    }

    const isMultiSlice = steps.length > 1;
    if (isMultiSlice) {
      activeCaptures.set(tabId, {
        cancelled: false,
        title: 'Capturing Element',
        current: 0,
        total: steps.length,
        percent: 0
      });
      try {
        await chrome.action.setBadgeText({ text: '0%', tabId });
        await chrome.action.setBadgeBackgroundColor({ color: '#2563eb', tabId });
      } catch (_) {}
    }

    const slices = [];
    for (let i = 0; i < steps.length; i++) {
      if (isMultiSlice && activeCaptures.get(tabId)?.cancelled) {
        await chrome.tabs.sendMessage(tabId, { action: 'cleanup_element_capture' });
        needsCleanup = false;
        activeCaptures.delete(tabId);
        try {
          await chrome.action.setBadgeText({ text: '', tabId });
        } catch (_) {}
        return { success: false, error: 'Capture cancelled.' };
      }

      if (isMultiSlice) {
        const percent = Math.round(((i + 1) / steps.length) * 100);
        activeCaptures.set(tabId, {
          cancelled: activeCaptures.get(tabId)?.cancelled || false,
          title: 'Capturing Element',
          current: i + 1,
          total: steps.length,
          percent
        });
        try {
          await chrome.action.setBadgeText({ text: `${percent}%`, tabId });
        } catch (_) {}
        chrome.runtime.sendMessage({
          action: 'capture_progress',
          title: 'Capturing Element',
          current: i + 1,
          total: steps.length,
          percent
        }).catch(() => {});
      }

      const step = steps[i];
      const stepInfo = isSelfScroll
        ? await chrome.tabs.sendMessage(tabId, {
            action: 'scroll_element_self_step',
            scrollLeft: step.scrollLeft,
            scrollTop: step.scrollTop,
            pageX: step.pageX,
            pageY: step.pageY,
            index: i
          })
        : await chrome.tabs.sendMessage(tabId, {
            action: 'scroll_element_step',
            x: step.pageX,
            y: step.pageY,
            index: i
          });

      if (!stepInfo) {
        throw new Error('Selected element is no longer available.');
      }

      if (isMultiSlice && activeCaptures.get(tabId)?.cancelled) {
        await chrome.tabs.sendMessage(tabId, { action: 'cleanup_element_capture' });
        needsCleanup = false;
        activeCaptures.delete(tabId);
        try {
          await chrome.action.setBadgeText({ text: '', tabId });
        } catch (_) {}
        return { success: false, error: 'Capture cancelled.' };
      }

      const sliceDataUrl = await captureVisibleTabThrottled(
        activeTab.windowId,
        { format: 'png' },
        () => isMultiSlice && activeCaptures.get(tabId)?.cancelled
      );

      slices.push({
        dataUrl: sliceDataUrl,
        ...stepInfo
      });
    }

    await chrome.tabs.sendMessage(tabId, { action: 'cleanup_element_capture' });
    needsCleanup = false;
    if (isMultiSlice) {
      activeCaptures.delete(tabId);
      try {
        await chrome.action.setBadgeText({ text: '', tabId });
      } catch (_) {}
    }

    const finalDataUrl = isSelfScroll
      ? await stitchScrollableElementSlices(slices, finalWidth, finalHeight, dpr)
      : await stitchElementSlices(slices, elemWidth, elemHeight, dpr);

    await processAndPresentScreenshot({
      dataUrl: finalDataUrl,
      sourceUrl: activeTab.url,
      pageTitle: activeTab.title || 'Element Screenshot',
      filename,
      type: 'element'
    });

    return { success: true };
  } catch (err) {
    if (tabId) {
      activeCaptures.delete(tabId);
      try {
        await chrome.action.setBadgeText({ text: '', tabId });
      } catch (_) {}
      if (needsCleanup) {
        try {
          await chrome.tabs.sendMessage(tabId, { action: 'cleanup_element_capture' });
        } catch (_) {}
      }
    }
    return { success: false, error: err.message };
  }
}

async function handleStartFullPage() {
  let tabId = null;
  try {
    const tab = await getActiveTab();
    tabId = tab.id;

    activeCaptures.set(tabId, {
      cancelled: false,
      current: 0,
      total: 0,
      percent: 0
    });

    await ensureContentScriptInjected(tabId);

    // Prepare tab (hides scrollbars, disables smooth scroll, scrolls to top)
    const metrics = await chrome.tabs.sendMessage(tabId, { action: 'prepare_full_page' });
    if (!metrics) {
      throw new Error('Failed to retrieve page dimensions.');
    }

    const { totalHeight, viewportWidth, viewportHeight, dpr } = metrics;

    // Calculate scroll steps
    const steps = [];
    let currentY = 0;
    while (currentY < totalHeight) {
      steps.push(currentY);
      if (currentY + viewportHeight >= totalHeight) {
        break;
      }
      currentY += viewportHeight;
      if (currentY + viewportHeight > totalHeight && currentY < totalHeight) {
        steps.push(totalHeight - viewportHeight);
        break;
      }
    }

    // Limit maximum slices to prevent memory exhaustion on endless scrolling feeds
    const maxSlices = 40;
    const effectiveSteps = steps.slice(0, maxSlices);

    // Update status and badge
    activeCaptures.set(tabId, {
      cancelled: false,
      current: 0,
      total: effectiveSteps.length,
      percent: 0
    });

    try {
      await chrome.action.setBadgeText({ text: '0%', tabId });
      await chrome.action.setBadgeBackgroundColor({ color: '#2563eb', tabId });
    } catch (_) {}

    const slices = [];
    for (let i = 0; i < effectiveSteps.length; i++) {
      if (activeCaptures.get(tabId)?.cancelled) {
        await chrome.tabs.sendMessage(tabId, { action: 'cleanup_full_page' });
        activeCaptures.delete(tabId);
        try {
          await chrome.action.setBadgeText({ text: '', tabId });
        } catch (_) {}
        return { success: false, error: 'Capture cancelled.' };
      }

      const percent = Math.round(((i + 1) / effectiveSteps.length) * 100);
      activeCaptures.set(tabId, {
        cancelled: false,
        current: i + 1,
        total: effectiveSteps.length,
        percent
      });

      // Update toolbar icon badge and broadcast to popup
      try {
        await chrome.action.setBadgeText({ text: `${percent}%`, tabId });
      } catch (_) {}

      chrome.runtime.sendMessage({
        action: 'capture_progress',
        current: i + 1,
        total: effectiveSteps.length,
        percent
      }).catch(() => {});

      await chrome.tabs.sendMessage(tabId, {
        action: 'scroll_to_step',
        y: effectiveSteps[i],
        index: i,
        total: effectiveSteps.length
      });

      if (activeCaptures.get(tabId)?.cancelled) {
        await chrome.tabs.sendMessage(tabId, { action: 'cleanup_full_page' });
        activeCaptures.delete(tabId);
        try {
          await chrome.action.setBadgeText({ text: '', tabId });
        } catch (_) {}
        return { success: false, error: 'Capture cancelled.' };
      }

      const sliceDataUrl = await captureVisibleTabThrottled(
        tab.windowId,
        { format: 'png' },
        () => activeCaptures.get(tabId)?.cancelled
      );
      slices.push({
        y: effectiveSteps[i],
        dataUrl: sliceDataUrl
      });
    }

    // Restore page state
    await chrome.tabs.sendMessage(tabId, { action: 'cleanup_full_page' });
    activeCaptures.delete(tabId);
    try {
      await chrome.action.setBadgeText({ text: '', tabId });
    } catch (_) {}

    // Stitch images into single canvas
    const stitchedDataUrl = await stitchSlices(slices, totalHeight, viewportWidth, dpr);
    const filename = `fullpage-${getSanitizedDomain(tab.url)}-${Date.now()}.png`;

    await processAndPresentScreenshot({
      dataUrl: stitchedDataUrl,
      sourceUrl: tab.url,
      pageTitle: tab.title || 'Full Page Screenshot',
      filename,
      type: 'fullpage'
    });

    return { success: true };
  } catch (err) {
    if (tabId) {
      activeCaptures.delete(tabId);
      try {
        await chrome.action.setBadgeText({ text: '', tabId });
      } catch (_) {}
      try {
        await chrome.tabs.sendMessage(tabId, { action: 'cleanup_full_page' });
      } catch (_) {}
    }
    return { success: false, error: err.message };
  }
}

// -----------------------------------------------------------------------------
// Image Processing (OffscreenCanvas)
// -----------------------------------------------------------------------------

async function cropImage(dataUrl, rect) {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const bmp = await createImageBitmap(blob);

  const sx = Math.max(0, Math.round(rect.x * rect.dpr));
  const sy = Math.max(0, Math.round(rect.y * rect.dpr));
  const sw = Math.min(bmp.width - sx, Math.round(rect.width * rect.dpr));
  const sh = Math.min(bmp.height - sy, Math.round(rect.height * rect.dpr));

  if (sw <= 0 || sh <= 0) {
    bmp.close();
    throw new Error('Invalid crop dimensions.');
  }

  const canvas = new OffscreenCanvas(sw, sh);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  bmp.close();

  const croppedBlob = await canvas.convertToBlob({ type: 'image/png' });
  return await blobToDataUrl(croppedBlob);
}

async function stitchSlices(slices, totalHeight, viewportWidth, dpr) {
  if (slices.length === 1) {
    return slices[0].dataUrl;
  }

  const targetWidth = Math.round(viewportWidth * dpr);
  // Cap height to 32768 to prevent exceeding browser canvas limits
  const targetHeight = Math.min(Math.round(totalHeight * dpr), 32768);

  const canvas = new OffscreenCanvas(targetWidth, targetHeight);
  const ctx = canvas.getContext('2d');

  for (const slice of slices) {
    const res = await fetch(slice.dataUrl);
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    const dy = Math.round(slice.y * dpr);

    ctx.drawImage(bmp, 0, dy);
    bmp.close();
  }

  const stitchedBlob = await canvas.convertToBlob({ type: 'image/png' });
  return await blobToDataUrl(stitchedBlob);
}

async function stitchElementSlices(slices, elemWidth, elemHeight, dpr) {
  const targetWidth = Math.min(Math.max(1, Math.round(elemWidth * dpr)), 32768);
  const targetHeight = Math.min(Math.max(1, Math.round(elemHeight * dpr)), 32768);

  const canvas = new OffscreenCanvas(targetWidth, targetHeight);
  const ctx = canvas.getContext('2d');

  for (const slice of slices) {
    const res = await fetch(slice.dataUrl);
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);

    const visLeft = Math.max(0, slice.rectLeft);
    const visTop = Math.max(0, slice.rectTop);
    const visRight = Math.min(slice.viewportWidth, slice.rectLeft + slice.rectWidth);
    const visBottom = Math.min(slice.viewportHeight, slice.rectTop + slice.rectHeight);

    if (visRight > visLeft && visBottom > visTop) {
      const sx = Math.max(0, Math.round(visLeft * dpr));
      const sy = Math.max(0, Math.round(visTop * dpr));
      const dx = Math.max(0, Math.round((visLeft - slice.rectLeft) * dpr));
      const dy = Math.max(0, Math.round((visTop - slice.rectTop) * dpr));

      const rawSw = Math.round((visRight - visLeft) * dpr);
      const rawSh = Math.round((visBottom - visTop) * dpr);

      const sw = Math.min(rawSw, bmp.width - sx, targetWidth - dx);
      const sh = Math.min(rawSh, bmp.height - sy, targetHeight - dy);

      if (sw > 0 && sh > 0) {
        ctx.drawImage(bmp, sx, sy, sw, sh, dx, dy, sw, sh);
      }
    }

    bmp.close();
  }

  const stitchedBlob = await canvas.convertToBlob({ type: 'image/png' });
  return await blobToDataUrl(stitchedBlob);
}

async function stitchScrollableElementSlices(slices, scrollWidth, scrollHeight, dpr) {
  const targetWidth = Math.min(Math.max(1, Math.round(scrollWidth * dpr)), 32768);
  const targetHeight = Math.min(Math.max(1, Math.round(scrollHeight * dpr)), 32768);

  const canvas = new OffscreenCanvas(targetWidth, targetHeight);
  const ctx = canvas.getContext('2d');

  for (const slice of slices) {
    const res = await fetch(slice.dataUrl);
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);

    const clientLeft = slice.clientLeft || 0;
    const clientTop = slice.clientTop || 0;
    const boxLeft = slice.rectLeft + clientLeft;
    const boxTop = slice.rectTop + clientTop;

    const visLeft = Math.max(0, boxLeft);
    const visTop = Math.max(0, boxTop);
    const visRight = Math.min(slice.viewportWidth, boxLeft + slice.clientWidth);
    const visBottom = Math.min(slice.viewportHeight, boxTop + slice.clientHeight);

    if (visRight > visLeft && visBottom > visTop) {
      const contentX = (slice.scrollLeft || 0) + (visLeft - boxLeft);
      const contentY = (slice.scrollTop || 0) + (visTop - boxTop);

      const sx = Math.max(0, Math.round(visLeft * dpr));
      const sy = Math.max(0, Math.round(visTop * dpr));
      const dx = Math.max(0, Math.round(contentX * dpr));
      const dy = Math.max(0, Math.round(contentY * dpr));

      const rawSw = Math.round((visRight - visLeft) * dpr);
      const rawSh = Math.round((visBottom - visTop) * dpr);

      const sw = Math.min(rawSw, bmp.width - sx, targetWidth - dx);
      const sh = Math.min(rawSh, bmp.height - sy, targetHeight - dy);

      if (sw > 0 && sh > 0) {
        ctx.drawImage(bmp, sx, sy, sw, sh, dx, dy, sw, sh);
      }
    }

    bmp.close();
  }

  const stitchedBlob = await canvas.convertToBlob({ type: 'image/png' });
  return await blobToDataUrl(stitchedBlob);
}

async function blobToDataUrl(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const len = bytes.byteLength;
  const chunkSize = 0x8000;
  for (let i = 0; i < len; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return `data:${blob.type};base64,${btoa(binary)}`;
}

// -----------------------------------------------------------------------------
// Delivery and Storage
// -----------------------------------------------------------------------------

async function processAndPresentScreenshot(screenshotItem) {
  const id = `snap_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  screenshotItem.id = id;
  screenshotItem.createdAt = Date.now();

  inMemoryScreenshots.set(id, screenshotItem);

  // Keep max 10 in memory
  if (inMemoryScreenshots.size > 10) {
    const oldestKey = inMemoryScreenshots.keys().next().value;
    inMemoryScreenshots.delete(oldestKey);
  }

  // Persist to storage for tab reload persistence
  await chrome.storage.local.set({
    [id]: screenshotItem,
    latestScreenshotId: id
  });

  // Check user preference for auto download
  const settings = await chrome.storage.local.get(['autoDownload']);
  if (settings.autoDownload) {
    await chrome.downloads.download({
      url: screenshotItem.dataUrl,
      filename: screenshotItem.filename,
      saveAs: false
    });
  }

  // Open viewer tab
  const viewerUrl = chrome.runtime.getURL(`viewer/viewer.html?id=${id}`);
  await chrome.tabs.create({ url: viewerUrl });
}

async function handleGetScreenshotData(id) {
  if (id && inMemoryScreenshots.has(id)) {
    return inMemoryScreenshots.get(id);
  }
  const lookup = id ? [id] : ['latestScreenshotId'];
  const data = await chrome.storage.local.get(lookup);
  if (id && data[id]) {
    return data[id];
  }
  if (!id && data.latestScreenshotId) {
    const latest = await chrome.storage.local.get(data.latestScreenshotId);
    return latest[data.latestScreenshotId] || null;
  }
  return null;
}

// -----------------------------------------------------------------------------
// Text / CodeSnap Handlers
// -----------------------------------------------------------------------------

async function handleGetActiveSelection() {
  try {
    const tab = await getActiveTab();
    await ensureContentScriptInjected(tab.id);
    const details = await chrome.tabs.sendMessage(tab.id, { action: 'get_selection_details' });
    if (!details || !details.text) {
      return { hasSelection: false };
    }
    return { hasSelection: true, details };
  } catch (_) {
    return { hasSelection: false };
  }
}

async function handleOpenTextSnap(tab, payload) {
  try {
    if (!payload || !payload.text || !payload.text.trim()) {
      return { success: false, error: 'No selected text found.' };
    }

    const activeTab = tab || (await getActiveTab().catch(() => null));
    const id = `codesnap_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    const sourceUrl = payload.sourceUrl || activeTab?.url || '';
    const sourceHost = payload.sourceHost || (sourceUrl ? getSanitizedDomain(sourceUrl) : '');

    const snapItem = {
      id,
      text: payload.text,
      isCode: Boolean(payload.isCode),
      language: payload.language || 'auto',
      sourceTitle: payload.sourceTitle || activeTab?.title || '',
      sourceUrl,
      sourceHost,
      createdAt: Date.now()
    };

    inMemoryTextSnaps.set(id, snapItem);
    if (inMemoryTextSnaps.size > 10) {
      const oldestKey = inMemoryTextSnaps.keys().next().value;
      inMemoryTextSnaps.delete(oldestKey);
    }

    await chrome.storage.local.set({
      [id]: snapItem,
      latestTextSnapId: id
    });

    const snapUrl = chrome.runtime.getURL(`snap/snap.html?id=${id}`);
    await chrome.tabs.create({ url: snapUrl });

    return { success: true, id };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

async function handleGetTextSnapData(id) {
  if (id && inMemoryTextSnaps.has(id)) {
    return inMemoryTextSnaps.get(id);
  }
  const lookup = id ? [id] : ['latestTextSnapId'];
  const data = await chrome.storage.local.get(lookup);
  if (id && data[id]) {
    return data[id];
  }
  if (!id && data.latestTextSnapId) {
    const latest = await chrome.storage.local.get(data.latestTextSnapId);
    return latest[data.latestTextSnapId] || null;
  }
  return null;
}
