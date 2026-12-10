// Spike service worker — throwaway code (docs/spikes.md). Same click hand-off as the product:
// the icon opens the panel and records which tab was clicked (that click grants activeTab).

chrome.action.onClicked.addListener((tab) => {
  if (tab.id === undefined || tab.id < 0) return;
  chrome.sidePanel.open({ tabId: tab.id }).catch((e) => console.warn('sidePanel.open', e));
  void chrome.storage.session.set({
    connected: { tabId: tab.id, windowId: tab.windowId, at: Date.now() },
  });
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === 'capture-with-panel-closed') void captureWithPanelClosed(message);
});

// Spike 18: close the panel, then capture from here (the panel's code is gone once it closes).
async function captureWithPanelClosed({ windowId, waitMs = 1500, frames = 3 }) {
  const result = { startedAt: new Date().toISOString(), close: null, frames: [] };
  await chrome.action.setBadgeText({ text: '…' });
  try {
    if (typeof chrome.sidePanel.close !== 'function') result.close = 'sidePanel.close missing';
    else {
      await chrome.sidePanel.close({ windowId });
      result.close = 'closed';
    }
  } catch (e) {
    result.close = `close failed: ${e?.message ?? e}`;
  }
  await new Promise((r) => setTimeout(r, waitMs));
  for (let i = 0; i < frames; i += 1) {
    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
      const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
      result.frames.push({ ok: true, width: bitmap.width, height: bitmap.height });
      bitmap.close();
    } catch (e) {
      result.frames.push({ ok: false, error: String(e?.message ?? e) });
    }
    await new Promise((r) => setTimeout(r, 600)); // captureVisibleTab allows 2 calls a second
  }
  await chrome.storage.session.set({ captureClosedResult: result });
  await chrome.action.setBadgeText({ text: 'OK' });
}
