// Spike service worker — throwaway code (docs/spikes.md). Same click hand-off as the product:
// the icon opens the panel and records which tab was clicked (that click grants activeTab).

// While a capture runs, icon clicks are recorded: a click grants activeTab again, so a frame that
// succeeds after one says nothing about whether access survived on its own (M5, run 2).
let running = null;

chrome.action.onClicked.addListener((tab) => {
  if (tab.id === undefined || tab.id < 0) return;
  if (running)
    running.clicks.push({ ms: Math.round(performance.now() - running.t0), tabId: tab.id });
  chrome.sidePanel.open({ tabId: tab.id }).catch((e) => console.warn('sidePanel.open', e));
  void chrome.storage.session.set({
    connected: { tabId: tab.id, windowId: tab.windowId, at: Date.now() },
  });
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === 'capture-with-panel-closed')
    void captureFromWorker({ ...message, closePanel: true });
  if (message?.type === 'capture-from-worker')
    void captureFromWorker({ ...message, closePanel: false });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Spike 18: capture from here, with or without closing the panel first (the panel's code is gone
// once it closes). Each frame records when it ran and which tab was active, so a refusal can be
// told apart from a tab switch or a fresh click.
async function captureFromWorker({ windowId, closePanel, frames = 8, firstWaitMs = 300 }) {
  const key = closePanel ? 'captureClosedResult' : 'captureWorkerResult';
  const { connected } = await chrome.storage.session.get('connected');
  const result = {
    startedAt: new Date().toISOString(),
    closePanel,
    close: null,
    connectedTabId: connected?.tabId ?? null,
    frames: [],
    clicksDuringRun: [],
  };
  running = { t0: performance.now(), clicks: result.clicksDuringRun };
  await chrome.action.setBadgeText({ text: '…' });
  if (closePanel) {
    try {
      if (typeof chrome.sidePanel.close !== 'function') result.close = 'sidePanel.close missing';
      else {
        await chrome.sidePanel.close({ windowId });
        result.close = 'closed';
      }
    } catch (e) {
      result.close = `close failed: ${e?.message ?? e}`;
    }
  }
  running.t0 = performance.now(); // times below are ms after the close (or after the start)
  await sleep(firstWaitMs);
  for (let i = 0; i < frames; i += 1) {
    await chrome.action.setBadgeText({ text: `${i + 1}/${frames}` });
    const [active] = await chrome.tabs.query({ active: true, windowId });
    const frame = { ms: Math.round(performance.now() - running.t0), activeTabId: active?.id };
    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
      const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
      Object.assign(frame, { ok: true, width: bitmap.width, height: bitmap.height });
      bitmap.close();
    } catch (e) {
      Object.assign(frame, { ok: false, error: String(e?.message ?? e) });
    }
    result.frames.push(frame);
    await sleep(600); // captureVisibleTab allows 2 calls a second
  }
  running = null;
  await chrome.storage.session.set({ [key]: result });
  await chrome.action.setBadgeText({ text: 'OK' });
}
