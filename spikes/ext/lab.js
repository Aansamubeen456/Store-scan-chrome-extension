// M0.5 spike lab — throwaway code (docs/spikes.md). The same page runs as the side panel in
// real Chrome (buttons, by hand) and as a tab in the automated run (window.spike, from Playwright).
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (e) => String(e?.message ?? e);

// The log is kept in storage.session, so closing the panel (spike 18) doesn't wipe the earlier
// checks (M5 in run 2 lost M1–M4 that way).
const LOG_KEY = 'labLog';
let logText = '';
function showLog() {
  $('log').textContent = logText;
  void chrome.storage.session.set({ [LOG_KEY]: logText });
}
function log(line) {
  logText += `${line}\n`;
  showLog();
  console.log(line);
}

async function run(label, fn) {
  log(`> ${label}`);
  try {
    const result = await fn();
    log(`${label}: ${JSON.stringify(result, null, 1)}`);
    return result;
  } catch (e) {
    log(`${label}: ERROR ${errorText(e)}`);
    return { error: errorText(e) };
  }
}

// ---------- shared probes ----------

async function connectedTab() {
  const { connected } = await chrome.storage.session.get('connected');
  if (!connected) return null;
  const tab = await chrome.tabs.get(connected.tabId).catch(() => null);
  return tab ? { ...connected, url: tab.url ?? null } : null;
}

async function hasHostAccess(origin) {
  return chrome.permissions.contains({ origins: [`${origin}/*`] });
}

async function fetchProbe(url, init = {}) {
  try {
    const res = await fetch(url, { cache: 'no-store', ...init });
    const body = await res.arrayBuffer();
    return {
      ok: res.ok,
      status: res.status,
      type: res.type,
      contentType: res.headers.get('content-type'),
      acao: res.headers.get('access-control-allow-origin'),
      bytes: body.byteLength,
      redirected: res.redirected,
      finalUrl: res.url,
    };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
}

function imgProbe(url, { crossOrigin = null } = {}) {
  return new Promise((resolve) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    const timer = setTimeout(() => resolve({ loaded: false, error: 'timeout' }), 15000);
    img.onload = () => {
      clearTimeout(timer);
      let readable;
      try {
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.drawImage(img, 0, 0, 1, 1);
        ctx.getImageData(0, 0, 1, 1);
        readable = true;
      } catch {
        readable = false; // canvas tainted: the pixels can't be read or saved
      }
      resolve({ loaded: true, width: img.naturalWidth, height: img.naturalHeight, readable });
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve({ loaded: false, error: 'error event' });
    };
    img.src = url;
  });
}

async function waitForDownload(id, timeoutMs = 600000) {
  const t0 = Date.now();
  let stuckSince = null;
  for (;;) {
    const [item] = await chrome.downloads.search({ id });
    if (!item) return { state: 'missing' };
    const summary = {
      state: item.state,
      error: item.error ?? null,
      danger: item.danger,
      bytesReceived: item.bytesReceived,
      totalBytes: item.totalBytes,
      fileSize: item.fileSize,
      mime: item.mime,
      filename: item.filename,
    };
    if (item.state !== 'in_progress') return summary;
    // A download waiting for the user (a danger prompt or a paused item) never finishes alone.
    const waiting = item.paused || !['safe', 'accepted'].includes(item.danger);
    stuckSince = waiting ? (stuckSince ?? Date.now()) : null;
    if (stuckSince && Date.now() - stuckSince > 3000)
      return { ...summary, state: 'waiting-for-user' };
    if (Date.now() - t0 > timeoutMs) return { ...summary, state: 'timeout' };
    await sleep(200);
  }
}

async function download(url, filename) {
  const t0 = performance.now();
  let id;
  try {
    id = await chrome.downloads.download({
      url,
      filename,
      conflictAction: 'uniquify',
      saveAs: false,
    });
  } catch (e) {
    return { started: false, error: errorText(e) };
  }
  const end = await waitForDownload(id);
  return { started: true, id, ms: Math.round(performance.now() - t0), ...end };
}

async function cleanupDownload(id) {
  await chrome.downloads.removeFile(id).catch(() => {});
  await chrome.downloads.erase({ id }).catch(() => {});
}

function makeBlob(sizeMB) {
  const chunkMB = Math.min(16, sizeMB);
  const chunk = new Uint8Array(chunkMB * 1024 * 1024);
  for (let i = 0; i < chunk.length; i += 4096) chunk[i] = i & 255;
  const parts = [];
  for (let i = 0; i < sizeMB / chunkMB; i += 1) parts.push(chunk);
  return new Blob(parts, { type: 'application/zip' });
}

// Can the page still read the blob's last bytes? If not, Chrome never stored it (quota).
async function blobReadable(blob) {
  try {
    const tail = await blob.slice(blob.size - 16).arrayBuffer();
    return tail.byteLength === 16;
  } catch (e) {
    return `read failed: ${errorText(e)}`;
  }
}

// Control for spike 4: the same blob saved by clicking a link, not through the downloads API.
function anchorDownload(sizeMB) {
  const url = URL.createObjectURL(makeBlob(sizeMB));
  const a = document.createElement('a');
  a.href = url;
  a.download = `blob-anchor-${sizeMB}mb.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Spike 4: a ZIP-sized blob saved through the downloads API.
async function blobDownload({ sizeMB = 1024, revoke = false, waitForBlob = true } = {}) {
  const t0 = performance.now();
  const blob = makeBlob(sizeMB);
  const readable = waitForBlob ? await blobReadable(blob) : 'not waited for';
  const url = URL.createObjectURL(blob);
  const blobMs = Math.round(performance.now() - t0);
  let id;
  try {
    id = await chrome.downloads.download({
      url,
      filename: `storescan-spike/blob-${sizeMB}mb.zip`,
      conflictAction: 'uniquify',
      saveAs: false,
    });
  } catch (e) {
    URL.revokeObjectURL(url);
    return { started: false, error: errorText(e) };
  }
  if (revoke) URL.revokeObjectURL(url);
  const end = await waitForDownload(id);
  if (!revoke) URL.revokeObjectURL(url);
  return {
    started: true,
    id,
    sizeMB,
    revokedRightAfterStart: revoke,
    blobReadable: readable,
    blobMs,
    totalMs: Math.round(performance.now() - t0),
    ...end,
  };
}

// Spike 4, page-closes variant: start and return at once; the caller closes this page.
async function startBlobDownload(sizeMB) {
  const blob = makeBlob(sizeMB);
  await blobReadable(blob);
  const url = URL.createObjectURL(blob);
  return chrome.downloads.download({
    url,
    filename: `storescan-spike/blob-closing-${sizeMB}mb.zip`,
    conflictAction: 'uniquify',
    saveAs: false,
  });
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve) => {
    const done = (why) => {
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve(why);
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') done('complete');
    };
    const timer = setTimeout(() => done('timeout'), timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs
      .get(tabId)
      .then((tab) => tab.status === 'complete' && done('complete'))
      .catch(() => done('tab gone'));
  });
}

// Spike 7 and S0: what does injection into this tab do?
async function probeTab(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => ({
        href: location.href,
        contentType: document.contentType,
        embeds: document.querySelectorAll('embed').length,
        isTop: window === window.top,
      }),
    });
    return { injected: true, frames: results.map((r) => ({ frameId: r.frameId, ...r.result })) };
  } catch (e) {
    return { injected: false, error: errorText(e) };
  }
}

async function openAndProbe(url) {
  const tab = await chrome.tabs.create({ url, active: true });
  const load = await waitForTabComplete(tab.id, 15000);
  await sleep(500);
  const probe = await probeTab(tab.id);
  await chrome.tabs.remove(tab.id).catch(() => {});
  return { url, load, ...probe };
}

// Spike 15: a cross-origin image with no host access — readable only if the host sends CORS.
async function imageNoAccess(url) {
  return {
    hostAccess: await hasHostAccess(new URL(url).origin),
    fetchOmit: await fetchProbe(url, { credentials: 'omit' }),
    imgAnonymous: await imgProbe(url, { crossOrigin: 'anonymous' }),
    imgPlain: await imgProbe(url),
  };
}

const CANVAS_SIZES = [
  { width: 2560, height: 8192 },
  { width: 2560, height: 16384 },
  { width: 3840, height: 16384 },
  { width: 2560, height: 32768 },
  { width: 3840, height: 32768 },
];

// Spike 19: one result per size, posted as each finishes.
function canvas({ sizes = CANVAS_SIZES, frameHeight = 1600 } = {}) {
  return new Promise((resolve) => {
    const worker = new Worker('canvas-worker.js', { type: 'module' });
    const results = [];
    const finish = (extra) => {
      worker.terminate();
      resolve(extra ? [...results, extra] : results);
    };
    worker.onmessage = ({ data }) => (data.done ? finish() : results.push(data));
    worker.onerror = (e) => finish({ ok: false, error: `worker error: ${e.message}` });
    setTimeout(() => finish({ ok: false, error: 'timeout after 5 min' }), 300000);
    worker.postMessage({ sizes, frameHeight });
  });
}

// Spike 5, the part that needs no picker.
async function fsaSupport() {
  const worker = new Worker('fs-worker.js', { type: 'module' });
  const opfs = await new Promise((resolve) => {
    worker.onmessage = ({ data }) => resolve(data);
    worker.onerror = (e) => resolve({ ok: false, error: e.message });
    worker.postMessage({ type: 'opfs-check' });
  });
  worker.terminate();
  return {
    showDirectoryPicker: typeof window.showDirectoryPicker,
    showSaveFilePicker: typeof window.showSaveFilePicker,
    workerOpfsCreateWritable: opfs,
  };
}

async function writeInPage(folder, name, sizeMB) {
  const t0 = performance.now();
  const handle = await folder.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  const chunk = new Uint8Array(16 * 1024 * 1024).fill(7);
  for (let i = 0; i < sizeMB / 16; i += 1) await writable.write(chunk);
  await writable.close();
  return { ok: true, size: (await handle.getFile()).size, ms: Math.round(performance.now() - t0) };
}

function writeInWorker(folder, name, sizeMB) {
  return new Promise((resolve) => {
    const worker = new Worker('fs-worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      worker.terminate();
      resolve(data);
    };
    worker.onerror = (e) => {
      worker.terminate();
      resolve({ ok: false, error: e.message });
    };
    worker.postMessage({ type: 'write', folder, name, sizeMB });
  });
}

async function captureNow(windowId) {
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

// Spike 16: zip.js in a module worker. The finished archive waits here until the automated run
// saves it, so Windows' own tools can open it.
let lastZip = null;
function zipJob(job) {
  return new Promise((resolve) => {
    const worker = new Worker('zip-worker.js', { type: 'module' });
    const finish = ({ file, ...data }) => {
      worker.terminate();
      if (file) lastZip = { file, name: job.name };
      resolve(data);
    };
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = (e) => finish({ ok: false, error: `worker error: ${e.message}` });
    worker.postMessage(job);
  });
}

function saveLastZip() {
  if (!lastZip) return false;
  const url = URL.createObjectURL(lastZip.file);
  const a = document.createElement('a');
  a.href = url;
  a.download = lastZip.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 600000);
  lastZip = null;
  return true;
}

function forgetLastZip() {
  lastZip = null;
}

async function removeOpfsFile(name) {
  const root = await navigator.storage.getDirectory();
  await root.removeEntry(name).catch(() => {});
}

window.store = store; // spikes 8–14
window.spike = {
  zipJob,
  saveLastZip,
  forgetLastZip,
  removeOpfsFile,
  fetchProbe,
  imgProbe,
  download,
  cleanupDownload,
  waitForDownload,
  blobDownload,
  startBlobDownload,
  anchorDownload,
  openAndProbe,
  probeTab,
  imageNoAccess,
  canvas,
  fsaSupport,
  hasHostAccess,
};

// ---------- buttons (by hand, in the real side panel) ----------

const origins = () => [$('origin').value.trim()];

// Spike 1. Each request starts inside the click; the variants add an await first.
$('s1-direct').onclick = () => {
  const asking = chrome.permissions.request({ origins: origins() });
  void run('1 request, no await first', () => asking);
};
$('s1-after-timer').onclick = () =>
  void run('1 request after a 50 ms wait', async () => {
    await sleep(50);
    return chrome.permissions.request({ origins: origins() });
  });
$('s1-after-api').onclick = () =>
  void run('1 request after a storage call', async () => {
    await chrome.storage.session.get('connected');
    return chrome.permissions.request({ origins: origins() });
  });
$('s1-remove').onclick = () =>
  void run('1 remove', () => chrome.permissions.remove({ origins: origins() }));

// Spike 2.
$('s2').onclick = () =>
  void run('2 fetch under activeTab', async () => {
    const tab = await connectedTab();
    if (!tab?.url)
      return { error: 'Not connected, or no access to the tab: click the icon on a store page.' };
    const { origin } = new URL(tab.url);
    const out = { origin, permissionsContains: await hasHostAccess(origin) };
    for (const path of ['/meta.json', '/products.json?limit=1', '/cart.js']) {
      out[`omit ${path}`] = await fetchProbe(origin + path, { credentials: 'omit' });
    }
    out['include /meta.json'] = await fetchProbe(`${origin}/meta.json`, { credentials: 'include' });
    return out;
  });

// Spike 5. The picker starts inside the click, before any await.
const sizeMB = () => Number($('s5-size').value) || 1024;
$('s5-page').onclick = () => {
  const picking = window.showDirectoryPicker({ id: 'storescan-spike', mode: 'readwrite' });
  void run('5 write in the panel', async () =>
    writeInPage(await picking, `spike-5-panel-${sizeMB()}mb.bin`, sizeMB()),
  );
};
$('s5-worker').onclick = () => {
  const picking = window.showDirectoryPicker({ id: 'storescan-spike', mode: 'readwrite' });
  void run('5 write in a Worker', async () =>
    writeInWorker(await picking, `spike-5-worker-${sizeMB()}mb.bin`, sizeMB()),
  );
};
$('s5-save').onclick = () => {
  const picking = window.showSaveFilePicker({ suggestedName: 'spike-5-save.zip' });
  void run('5 save-file picker', async () => {
    const handle = await picking;
    const writable = await handle.createWritable();
    await writable.write(new Uint8Array(64 * 1024 * 1024).fill(7));
    await writable.close();
    return { ok: true, name: handle.name, size: (await handle.getFile()).size };
  });
};

// Spike 6. Asks for access to the URL's site inside the click, then fetches and downloads.
$('s6').onclick = () => {
  const url = $('s6-url').value.trim();
  const asking = chrome.permissions.request({ origins: [`${new URL(url).origin}/*`] });
  void run('6 http', async () => ({
    granted: await asking,
    fetch: await fetchProbe(url, { credentials: 'omit' }),
    download: await download(url, 'storescan-spike/s6-http.html'),
  }));
};

// Spike 7.
$('s7').onclick = () =>
  void run('7 probe connected tab', async () => {
    const tab = await connectedTab();
    if (!tab) return { error: 'Not connected: click the icon on the page first.' };
    return { url: tab.url, ...(await probeTab(tab.tabId)) };
  });

// Spike 15.
$('s15').onclick = () =>
  void run('15 image, no host access', () => imageNoAccess($('s15-url').value.trim()));

// Spike 18.
$('s18-open').onclick = () =>
  void run('18 capture, panel open', async () => {
    const tab = await connectedTab();
    if (!tab) return { error: 'Not connected: click the icon on the page first.' };
    return {
      ...(await captureNow(tab.windowId)),
      panelCssWidth: window.innerWidth,
      devicePixelRatio,
    };
  });
$('s18-worker').onclick = async () => {
  const tab = await connectedTab();
  if (!tab) return log('18: not connected — click the icon on the page first.');
  await chrome.storage.session.remove('captureWorkerResult');
  log('18: the service worker captures 8 frames with the panel open. Wait for OK on the icon.');
  chrome.runtime
    .sendMessage({ type: 'capture-from-worker', windowId: tab.windowId })
    .catch(() => {});
};
$('s18-closed').onclick = async () => {
  const tab = await connectedTab();
  if (!tab) return log('18: not connected — click the icon on the page first.');
  await chrome.storage.session.remove('captureClosedResult');
  log('18: closing the panel. Touch nothing until the icon badge says OK (about 6 s).');
  chrome.runtime
    .sendMessage({ type: 'capture-with-panel-closed', windowId: tab.windowId })
    .catch(() => {});
};
$('s18-show').onclick = () =>
  void run('18 service-worker results', async () => {
    const stored = await chrome.storage.session.get(['captureWorkerResult', 'captureClosedResult']);
    return {
      panelOpen: stored.captureWorkerResult ?? 'not run',
      panelClosed: stored.captureClosedResult ?? 'not run',
    };
  });

// Spike 19.
$('s19').onclick = () => void run('19 canvas sizes', () => canvas());

// Spike 20: runs in the service worker, which opens the offscreen document itself.
$('s20').onclick = () => {
  log('20: running in the service worker. Wait for OK on the icon, then press "Show".');
  chrome.runtime.sendMessage({ type: 'spike20' }).catch(() => {});
};
$('s20-show').onclick = () =>
  void run('20 offscreen downloads', async () => {
    const { spike20Result } = await chrome.storage.session.get('spike20Result');
    return spike20Result ?? { error: 'No result yet.' };
  });

// Log: restore what earlier panels wrote, keep anything logged meanwhile; a new log starts with
// the browser's version.
$('log-copy').onclick = () => {
  navigator.clipboard
    .writeText(logText)
    .then(() => ($('log-copy').textContent = 'Copied'))
    .catch((e) => log(`copy failed (select the log by hand): ${errorText(e)}`));
};
$('log-clear').onclick = () => {
  logText = '';
  showLog();
};
void chrome.storage.session.get(LOG_KEY).then(async (stored) => {
  const earlier = stored[LOG_KEY] ?? '';
  logText = earlier + logText;
  showLog();
  if (earlier) return log('--- panel opened again ---');
  const ua = navigator.userAgentData;
  const brands = ua ? (await ua.getHighEntropyValues(['fullVersionList'])).fullVersionList : [];
  const browser = ['Google Chrome', 'Microsoft Edge', 'Chromium']
    .map((name) => brands.find((b) => b.brand === name))
    .find(Boolean);
  log(`Browser: ${browser ? `${browser.brand} ${browser.version}` : navigator.userAgent}`);
});

// Show what the panel is connected to.
void connectedTab().then((tab) => {
  if (tab)
    $('connected').textContent =
      `Connected: tab ${tab.tabId}, ${tab.url ?? 'address not readable'}`;
});
