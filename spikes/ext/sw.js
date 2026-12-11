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
  if (message?.type === 'spike20') void runSpike20ForPanel();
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

// ---------- Spike 20 (DESIGN D65) ----------
// Can the service worker hand Chrome's downloader a blob address made by an offscreen document,
// for a part of 50 MB or more, and does it survive the address being revoked or the document
// closing once the download has started? Also: how large a data: address the downloader takes,
// and what sending a screenshot frame to the document costs.

async function openOffscreen() {
  if (await chrome.offscreen.hasDocument()) return 'already open';
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['WORKERS', 'BLOBS'],
    justification: 'Spike 20: stitch a screenshot part in a worker and make its blob address.',
  });
  return 'created';
}

const toOffscreen = (message) => chrome.runtime.sendMessage({ target: 'offscreen', ...message });

async function waitForDownload(id, timeoutMs = 180000) {
  const t0 = Date.now();
  for (;;) {
    const [item] = await chrome.downloads.search({ id });
    if (!item) return { state: 'missing' };
    if (item.state !== 'in_progress')
      return {
        state: item.state,
        error: item.error ?? null,
        bytesReceived: item.bytesReceived,
        fileSize: item.fileSize,
        mime: item.mime,
      };
    if (Date.now() - t0 > timeoutMs) return { state: 'timeout', bytesReceived: item.bytesReceived };
    await sleep(200);
  }
}

async function downloadAndWait(url, filename, afterStart) {
  const t0 = performance.now();
  let id;
  try {
    id = await chrome.downloads.download({
      url,
      filename,
      saveAs: false,
      conflictAction: 'uniquify',
    });
  } catch (e) {
    return { started: false, error: String(e?.message ?? e) };
  }
  const after = afterStart ? await afterStart().catch((e) => `failed: ${e?.message ?? e}`) : null;
  const end = await waitForDownload(id);
  await chrome.downloads.removeFile(id).catch(() => {});
  await chrome.downloads.erase({ id }).catch(() => {});
  return { started: true, ms: Math.round(performance.now() - t0), afterStart: after, ...end };
}

// One blob made in the offscreen document, saved from here. `after`: what happens right after
// the download starts — nothing, the address revoked, or the document closed.
async function blobCase(make, after) {
  const made = await toOffscreen(make);
  if (!made?.ok) return { made };
  const name = `storescan-spike/s20-${make.type}${make.type === 'png' ? '.png' : '.bin'}`;
  const afterStart =
    after === 'revoke'
      ? () => toOffscreen({ type: 'revoke', url: made.url }).then(() => 'revoked')
      : after === 'close'
        ? () => chrome.offscreen.closeDocument().then(() => 'document closed')
        : null;
  const saved = await downloadAndWait(made.url, name, afterStart);
  if (!after) await toOffscreen({ type: 'revoke', url: made.url });
  const { url: _u, ok: _ok, ...madeInfo } = made;
  return { made: madeInfo, saved };
}

// A worst-case screenshot frame: 1920 x 1080 of random pixels, as a PNG data: address.
async function noisyFrameDataUrl() {
  const canvas = new OffscreenCanvas(1920, 1080);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(1920, 1080);
  for (let i = 0; i < image.data.length; i += 65536)
    crypto.getRandomValues(image.data.subarray(i, i + 65536));
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  ctx.putImageData(image, 0, 0);
  return toDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
}

async function toDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
}

async function frameTransport() {
  let dataUrl;
  try {
    dataUrl = await noisyFrameDataUrl();
  } catch (e) {
    return { ok: false, error: `making the frame here failed: ${e?.message ?? e}` };
  }
  const sends = [];
  for (let i = 0; i < 3; i += 1) {
    const t0 = performance.now();
    const answer = await toOffscreen({ type: 'frame', dataUrl }).catch((e) => ({
      ok: false,
      error: String(e?.message ?? e),
    }));
    sends.push({ roundTripMs: Math.round(performance.now() - t0), ...answer });
  }
  return { dataUrlMB: +(dataUrl.length / 1e6).toFixed(1), sends };
}

async function dataUrlCase(sizeMB) {
  const bytes = new Uint8Array(sizeMB * 1024 * 1024);
  for (let i = 0; i < bytes.length; i += 4096) bytes[i] = i & 255;
  const url = await toDataUrl(new Blob([bytes], { type: 'application/octet-stream' }));
  return {
    urlMB: +(url.length / 1e6).toFixed(2),
    saved: await downloadAndWait(url, `storescan-spike/s20-data-${sizeMB}mb.bin`),
  };
}

// The alternative to D65 with no offscreen document: stitch the same part in the service worker's
// own OffscreenCanvas and save it as a data: address.
async function serviceWorkerOnlyPart() {
  try {
    const [width, height, frameHeight] = [2560, 16384, 1600];
    const t0 = performance.now();
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    for (let y = 0, i = 0; y < height; y += frameHeight, i += 1) {
      ctx.save();
      ctx.translate(0, y);
      paintFrame(ctx, width, Math.min(frameHeight, height - y), i);
      ctx.restore();
    }
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const drawAndEncodeMs = Math.round(performance.now() - t0);
    const t1 = performance.now();
    const url = await toDataUrl(blob);
    const base64Ms = Math.round(performance.now() - t1);
    return {
      pngMB: +(blob.size / 1e6).toFixed(1),
      urlMB: +(url.length / 1e6).toFixed(1),
      drawAndEncodeMs,
      base64Ms,
      saved: await downloadAndWait(url, 'storescan-spike/s20-sw-only.png'),
    };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

// Copied from canvas-worker.js (a service worker can't import a worker's module scope).
function paintFrame(ctx, width, height, i) {
  ctx.fillStyle = `rgb(${(i * 37 + 40) % 256}, ${(i * 91 + 20) % 256}, ${(i * 53 + 60) % 256})`;
  ctx.fillRect(0, 0, width, height);
  const grad = ctx.createLinearGradient(16, 0, width, height);
  grad.addColorStop(0, '#f4f1ea');
  grad.addColorStop(1, '#2b3a55');
  ctx.fillStyle = grad;
  ctx.fillRect(16, 0, width - 16, height);
  ctx.fillStyle = '#111';
  ctx.font = '28px sans-serif';
  for (let line = 0; line < height / 40; line += 1) {
    ctx.fillText(`Frame ${i} line ${line} — product title, price 12.50, sale`, 40, 30 + line * 40);
  }
}

async function spike20() {
  const result = { startedAt: new Date().toISOString() };
  try {
    result.offscreen = await openOffscreen();
  } catch (e) {
    result.offscreen = `failed: ${e?.message ?? e}`;
    return result;
  }
  result.bytes64 = await blobCase({ type: 'bytes', sizeMB: 64 });
  result.pngPart = await blobCase({ type: 'png', width: 2560, height: 16384 });
  result.bytes256RevokedAtStart = await blobCase({ type: 'bytes', sizeMB: 256 }, 'revoke');
  result.bytes256DocumentClosedAtStart = await blobCase({ type: 'bytes', sizeMB: 256 }, 'close');
  result.reopened = await openOffscreen();
  result.frames = await frameTransport();
  result.dataUrl1MB = await dataUrlCase(1);
  result.dataUrl3MB = await dataUrlCase(3);
  result.dataUrl16MB = await dataUrlCase(16);
  result.dataUrl64MB = await dataUrlCase(64);
  result.serviceWorkerOnlyPart = await serviceWorkerOnlyPart();
  await chrome.offscreen.closeDocument().catch(() => {});
  result.finishedAt = new Date().toISOString();
  return result;
}
self.spike20 = spike20; // the automated run calls it through the worker's DevTools session

async function runSpike20ForPanel() {
  await chrome.storage.session.remove('spike20Result');
  await chrome.action.setBadgeText({ text: '20…' });
  const result = await spike20().catch((e) => ({ error: String(e?.message ?? e) }));
  await chrome.storage.session.set({ spike20Result: result });
  await chrome.action.setBadgeText({ text: 'OK' });
}
