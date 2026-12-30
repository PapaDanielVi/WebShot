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

function computeSafeCanvasScale(logicalWidth, logicalHeight, dpr) {
  const MAX_DIM = 32768;
  const MAX_AREA = 200000000;
  let scale = dpr || 1;

  if (logicalWidth * scale > MAX_DIM) {
    scale = Math.min(scale, MAX_DIM / logicalWidth);
  }
  if (logicalHeight * scale > MAX_DIM) {
    scale = Math.min(scale, MAX_DIM / logicalHeight);
  }
  if (logicalWidth * logicalHeight * scale * scale > MAX_AREA) {
    scale = Math.min(scale, Math.sqrt(MAX_AREA / (logicalWidth * logicalHeight)));
  }

  return Math.max(0.1, scale);
}

async function handleCaptureSelectedElement(tab, payload) {
  let tabId = null;
  let needsCleanup = false;
  try {
    const activeTab = tab || (await getActiveTab());
    tabId = activeTab.id;
    const tag = getSanitizedTag(payload.tag);
    const filename = `element-${tag}-${getSanitizedDomain(activeTab.url)}-${Date.now()}.png`;

    // Fast path: element is fixed or already fully inside its visible clip rect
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

    // Scroll/stitch path for self-scrollable, ancestor-scrolled, or window-scrolled elements
    needsCleanup = true;
    const metrics = await chrome.tabs.sendMessage(tabId, { action: 'prepare_element_capture' });
    if (!metrics) {
      throw new Error('Failed to measure selected element.');
    }

    const strategy = metrics.strategy || payload.strategy || 'window';
    const dpr = metrics.dpr || 1;
    let totalWidth = Math.max(1, metrics.totalWidth || 1);
    let totalHeight = Math.max(1, metrics.totalHeight || 1);

    const estCols = Math.max(1, Math.ceil(totalWidth / Math.max(1, (metrics.clipWidth || totalWidth) - 4)));
    const estRows = Math.max(1, Math.ceil(totalHeight / Math.max(1, (metrics.clipHeight || totalHeight) - 4)));
    const MAX_SLICES = 45;
    let estimatedTotal = Math.min(MAX_SLICES, estCols * estRows);
    const isMultiSlice = estimatedTotal > 1;

    if (isMultiSlice) {
      activeCaptures.set(tabId, {
        cancelled: false,
        title: 'Capturing Element',
        current: 0,
        total: estimatedTotal,
        percent: 0
      });
      try {
        await chrome.action.setBadgeText({ text: '0%', tabId });
        await chrome.action.setBadgeBackgroundColor({ color: '#2563eb', tabId });
      } catch (_) {}
    }

    const slices = [];
    let sliceIndex = 0;

    const isCancelled = () => isMultiSlice && Boolean(activeCaptures.get(tabId)?.cancelled);

    const abortIfCancelled = async () => {
      if (!isCancelled()) return false;
      await chrome.tabs.sendMessage(tabId, { action: 'cleanup_element_capture' });
      needsCleanup = false;
      activeCaptures.delete(tabId);
      try {
        await chrome.action.setBadgeText({ text: '', tabId });
      } catch (_) {}
      return true;
    };

    const reportProgress = async (current, coveredRatio) => {
      if (!isMultiSlice) return;
      const total = Math.max(estimatedTotal, current);
      const percent = Math.min(99, Math.max(1, Math.round(coveredRatio * 100)));
      activeCaptures.set(tabId, {
        cancelled: activeCaptures.get(tabId)?.cancelled || false,
        title: 'Capturing Element',
        current,
        total,
        percent
      });
      try {
        await chrome.action.setBadgeText({ text: `${percent}%`, tabId });
      } catch (_) {}
      chrome.runtime.sendMessage({
        action: 'capture_progress',
        title: 'Capturing Element',
        current,
        total,
        percent
      }).catch(() => {});
    };

    if (strategy === 'self') {
      let colIndex = 0;
      let curScrollLeft = 0;
      let curPageX = metrics.baseWindowX || 0;
      let prevColScrollLeft = -Infinity;
      let prevColWindowX = -Infinity;
      let coveredRight = 0;

      while (colIndex < 10 && sliceIndex < MAX_SLICES) {
        let curScrollTop = 0;
        let curPageY = metrics.baseWindowY || 0;
        let prevScrollTop = -Infinity;
        let prevWindowY = -Infinity;
        let coveredBottom = 0;
        let lastStepInfo = null;

        while (sliceIndex < MAX_SLICES) {
          if (await abortIfCancelled()) {
            return { success: false, error: 'Capture cancelled.' };
          }

          const stepInfo = await chrome.tabs.sendMessage(tabId, {
            action: 'scroll_element_step',
            strategy: 'self',
            scrollLeft: curScrollLeft,
            scrollTop: curScrollTop,
            pageX: curPageX,
            pageY: curPageY,
            index: sliceIndex
          });

          if (!stepInfo) {
            throw new Error('Selected element is no longer available.');
          }
          if (await abortIfCancelled()) {
            return { success: false, error: 'Capture cancelled.' };
          }

          const sliceDataUrl = await captureVisibleTabThrottled(
            activeTab.windowId,
            { format: 'png' },
            isCancelled
          );

          slices.push({
            dataUrl: sliceDataUrl,
            colIndex,
            ...stepInfo
          });
          sliceIndex++;
          lastStepInfo = stepInfo;

          totalWidth = Math.max(totalWidth, stepInfo.scrollWidth || 0);
          totalHeight = Math.max(totalHeight, stepInfo.scrollHeight || 0);

          const boxTop = stepInfo.rectTop + (stepInfo.clientTop || 0);
          const visTop = Math.max(stepInfo.clipTop, boxTop);
          const visBottom = Math.min(stepInfo.clipBottom, boxTop + stepInfo.clientHeight);
          const visH = Math.max(1, visBottom - visTop);
          const actualBottom = (stepInfo.scrollTop || 0) + (visBottom - boxTop);
          coveredBottom = Math.max(coveredBottom, actualBottom);

          await reportProgress(sliceIndex, coveredBottom / Math.max(1, totalHeight));

          if (coveredBottom >= totalHeight - 1) {
            break;
          }

          const maxScrollTop = Math.max(0, Math.ceil(totalHeight - stepInfo.clientHeight));
          if (stepInfo.scrollTop < maxScrollTop - 1) {
            let nextScrollTop = Math.min(maxScrollTop, Math.floor(coveredBottom - 4));
            if (nextScrollTop <= stepInfo.scrollTop) {
              nextScrollTop = Math.min(maxScrollTop, stepInfo.scrollTop + Math.max(1, Math.floor(visH - 4)));
            }
            if (prevScrollTop !== -Infinity && Math.abs(stepInfo.scrollTop - prevScrollTop) < 1) {
              break;
            }
            prevScrollTop = stepInfo.scrollTop;
            curScrollTop = nextScrollTop;
          } else {
            const containerBottomInViewport = boxTop + stepInfo.clientHeight;
            if (containerBottomInViewport > stepInfo.clipBottom + 1) {
              if (prevWindowY !== -Infinity && Math.abs((stepInfo.windowY || 0) - prevWindowY) < 1) {
                break;
              }
              prevWindowY = stepInfo.windowY || 0;
              curPageY = Math.round(prevWindowY + Math.max(1, Math.floor(visH - 4)));
            } else {
              break;
            }
          }
        }

        if (!lastStepInfo) break;
        const boxLeft = lastStepInfo.rectLeft + (lastStepInfo.clientLeft || 0);
        const visLeft = Math.max(lastStepInfo.clipLeft, boxLeft);
        const visRight = Math.min(lastStepInfo.clipRight, boxLeft + lastStepInfo.clientWidth);
        const visW = Math.max(1, visRight - visLeft);
        const actualRight = (lastStepInfo.scrollLeft || 0) + (visRight - boxLeft);
        coveredRight = Math.max(coveredRight, actualRight);

        if (coveredRight >= totalWidth - 1) {
          break;
        }

        const maxScrollLeft = Math.max(0, Math.ceil(totalWidth - lastStepInfo.clientWidth));
        if (lastStepInfo.scrollLeft < maxScrollLeft - 1) {
          if (prevColScrollLeft !== -Infinity && Math.abs(lastStepInfo.scrollLeft - prevColScrollLeft) < 1) {
            break;
          }
          prevColScrollLeft = lastStepInfo.scrollLeft;
          let nextScrollLeft = Math.min(maxScrollLeft, Math.floor(coveredRight - 4));
          if (nextScrollLeft <= lastStepInfo.scrollLeft) {
            nextScrollLeft = Math.min(maxScrollLeft, lastStepInfo.scrollLeft + Math.max(1, Math.floor(visW - 4)));
          }
          curScrollLeft = nextScrollLeft;
        } else {
          const containerRightInViewport = boxLeft + lastStepInfo.clientWidth;
          if (containerRightInViewport > lastStepInfo.clipRight + 1) {
            if (prevColWindowX !== -Infinity && Math.abs((lastStepInfo.windowX || 0) - prevColWindowX) < 1) {
              break;
            }
            prevColWindowX = lastStepInfo.windowX || 0;
            curPageX = Math.round(prevColWindowX + Math.max(1, Math.floor(visW - 4)));
          } else {
            break;
          }
        }

        colIndex++;
      }
    } else {
      // 'ancestor' or 'window' scroll capture
      const startX = strategy === 'ancestor' ? (metrics.startScrollLeft || 0) : (metrics.startPageX || 0);
      const startY = strategy === 'ancestor' ? (metrics.startScrollTop || 0) : (metrics.startPageY || 0);

      let colIndex = 0;
      let curX = startX;
      let prevColScrollLeft = -Infinity;
      let coveredRight = 0;

      while (colIndex < 10 && sliceIndex < MAX_SLICES) {
        let curY = startY;
        let prevScrollTop = -Infinity;
        let coveredBottom = 0;
        let lastStepInfo = null;

        while (sliceIndex < MAX_SLICES) {
          if (await abortIfCancelled()) {
            return { success: false, error: 'Capture cancelled.' };
          }

          const stepInfo = await chrome.tabs.sendMessage(tabId, {
            action: 'scroll_element_step',
            strategy,
            scrollLeft: curX,
            scrollTop: curY,
            pageX: curX,
            pageY: curY,
            index: sliceIndex
          });

          if (!stepInfo) {
            throw new Error('Selected element is no longer available.');
          }
          if (await abortIfCancelled()) {
            return { success: false, error: 'Capture cancelled.' };
          }

          const sliceDataUrl = await captureVisibleTabThrottled(
            activeTab.windowId,
            { format: 'png' },
            isCancelled
          );

          slices.push({
            dataUrl: sliceDataUrl,
            colIndex,
            ...stepInfo
          });
          sliceIndex++;
          lastStepInfo = stepInfo;

          totalWidth = Math.max(totalWidth, stepInfo.rectWidth || 0);
          totalHeight = Math.max(totalHeight, stepInfo.rectHeight || 0);

          const visTop = Math.max(stepInfo.clipTop, stepInfo.rectTop);
          const visBottom = Math.min(stepInfo.clipBottom, stepInfo.rectTop + stepInfo.rectHeight);
          const visH = Math.max(1, visBottom - visTop);
          const actualElemBottom = visBottom - stepInfo.rectTop;
          coveredBottom = Math.max(coveredBottom, actualElemBottom);

          await reportProgress(sliceIndex, coveredBottom / Math.max(1, totalHeight));

          if (coveredBottom >= totalHeight - 1) {
            break;
          }

          if (prevScrollTop !== -Infinity && Math.abs((stepInfo.scrollTop || 0) - prevScrollTop) < 1) {
            break;
          }
          prevScrollTop = stepInfo.scrollTop || 0;
          curY = Math.round(prevScrollTop + Math.max(1, Math.floor(visH - 4)));
        }

        if (!lastStepInfo) break;
        const visLeft = Math.max(lastStepInfo.clipLeft, lastStepInfo.rectLeft);
        const visRight = Math.min(lastStepInfo.clipRight, lastStepInfo.rectLeft + lastStepInfo.rectWidth);
        const visW = Math.max(1, visRight - visLeft);
        const actualElemRight = visRight - lastStepInfo.rectLeft;
        coveredRight = Math.max(coveredRight, actualElemRight);

        if (coveredRight >= totalWidth - 1) {
          break;
        }
        if (prevColScrollLeft !== -Infinity && Math.abs((lastStepInfo.scrollLeft || 0) - prevColScrollLeft) < 1) {
          break;
        }
        prevColScrollLeft = lastStepInfo.scrollLeft || 0;
        curX = Math.round(prevColScrollLeft + Math.max(1, Math.floor(visW - 4)));
        colIndex++;
      }
    }

    await chrome.tabs.sendMessage(tabId, { action: 'cleanup_element_capture' });
    needsCleanup = false;
    if (isMultiSlice) {
      activeCaptures.delete(tabId);
      try {
        await chrome.action.setBadgeText({ text: '', tabId });
      } catch (_) {}
    }

    if (slices.length === 0) {
      throw new Error('Selected element has no capturable area.');
    }

    const finalDataUrl = await stitchCapturedElementSlices(slices, strategy, totalWidth, totalHeight, dpr);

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

  const outputScale = computeSafeCanvasScale(viewportWidth, totalHeight, dpr);
  const targetWidth = Math.max(1, Math.round(viewportWidth * outputScale));
  const targetHeight = Math.max(1, Math.round(totalHeight * outputScale));

  const canvas = new OffscreenCanvas(targetWidth, targetHeight);
  const ctx = canvas.getContext('2d');

  for (const slice of slices) {
    const res = await fetch(slice.dataUrl);
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    const dy = Math.round(slice.y * outputScale);
    const dw = Math.round((bmp.width / dpr) * outputScale);
    const dh = Math.round((bmp.height / dpr) * outputScale);

    ctx.drawImage(bmp, 0, 0, bmp.width, bmp.height, 0, dy, dw, dh);
    bmp.close();
  }

  const stitchedBlob = await canvas.convertToBlob({ type: 'image/png' });
  return await blobToDataUrl(stitchedBlob);
}

async function stitchCapturedElementSlices(slices, strategy, logicalWidth, logicalHeight, dpr) {
  const outputScale = computeSafeCanvasScale(logicalWidth, logicalHeight, dpr);
  const targetWidth = Math.max(1, Math.round(logicalWidth * outputScale));
  const targetHeight = Math.max(1, Math.round(logicalHeight * outputScale));

  const canvas = new OffscreenCanvas(targetWidth, targetHeight);
  const ctx = canvas.getContext('2d');

  const coveredBottomByCol = new Map();
  let coveredRight = 0;
  let lastColIndex = -1;
  let colTrimLeftTarget = 0;

  for (const slice of slices) {
    const res = await fetch(slice.dataUrl);
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);

    const colIdx = typeof slice.colIndex === 'number' ? slice.colIndex : 0;
    if (colIdx !== lastColIndex) {
      colTrimLeftTarget = colIdx === 0 ? 0 : coveredRight;
      lastColIndex = colIdx;
    }

    let boxLeft;
    let boxTop;
    let boxRight;
    let boxBottom;
    let contentOriginX;
    let contentOriginY;

    if (strategy === 'self') {
      boxLeft = slice.rectLeft + (slice.clientLeft || 0);
      boxTop = slice.rectTop + (slice.clientTop || 0);
      boxRight = boxLeft + slice.clientWidth;
      boxBottom = boxTop + slice.clientHeight;
      contentOriginX = slice.scrollLeft || 0;
      contentOriginY = slice.scrollTop || 0;
    } else {
      boxLeft = slice.rectLeft;
      boxTop = slice.rectTop;
      boxRight = slice.rectLeft + slice.rectWidth;
      boxBottom = slice.rectTop + slice.rectHeight;
      contentOriginX = 0;
      contentOriginY = 0;
    }

    const clipLeft = typeof slice.clipLeft === 'number' ? slice.clipLeft : 0;
    const clipTop = typeof slice.clipTop === 'number' ? slice.clipTop : 0;
    const clipRight = typeof slice.clipRight === 'number' ? slice.clipRight : slice.viewportWidth;
    const clipBottom = typeof slice.clipBottom === 'number' ? slice.clipBottom : slice.viewportHeight;

    const visLeft = Math.max(clipLeft, boxLeft);
    const visTop = Math.max(clipTop, boxTop);
    const visRight = Math.min(clipRight, boxRight);
    const visBottom = Math.min(clipBottom, boxBottom);

    if (visRight > visLeft && visBottom > visTop) {
      const contentLeft = contentOriginX + (visLeft - boxLeft);
      const contentTop = contentOriginY + (visTop - boxTop);
      const contentRight = contentOriginX + (visRight - boxLeft);
      const contentBottom = contentOriginY + (visBottom - boxTop);

      const prevCoveredBottom = coveredBottomByCol.get(colIdx) || 0;
      const drawStartY = Math.max(contentTop, prevCoveredBottom);
      const drawStartX = Math.max(contentLeft, colTrimLeftTarget);

      if (contentRight > drawStartX && contentBottom > drawStartY) {
        const trimLeft = drawStartX - contentLeft;
        const trimTop = drawStartY - contentTop;

        const srcCssX = visLeft + trimLeft;
        const srcCssY = visTop + trimTop;
        const srcCssW = contentRight - drawStartX;
        const srcCssH = contentBottom - drawStartY;

        const sx = Math.max(0, Math.round(srcCssX * dpr));
        const sy = Math.max(0, Math.round(srcCssY * dpr));
        const sw = Math.min(bmp.width - sx, Math.round(srcCssW * dpr));
        const sh = Math.min(bmp.height - sy, Math.round(srcCssH * dpr));

        const dx = Math.max(0, Math.round(drawStartX * outputScale));
        const dy = Math.max(0, Math.round(drawStartY * outputScale));
        const dw = Math.min(targetWidth - dx, Math.round(srcCssW * outputScale));
        const dh = Math.min(targetHeight - dy, Math.round(srcCssH * outputScale));

        if (sw > 0 && sh > 0 && dw > 0 && dh > 0) {
          ctx.drawImage(bmp, sx, sy, sw, sh, dx, dy, dw, dh);
        }
      }

      coveredBottomByCol.set(colIdx, Math.max(prevCoveredBottom, contentBottom));
      coveredRight = Math.max(coveredRight, contentRight);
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
