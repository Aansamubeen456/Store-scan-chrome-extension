// M0.5 automated spike run — throwaway code (docs/spikes.md). Loads the spike extension in
// Playwright's Chromium, runs the spikes that need no click, toolbar or dialog, and writes the
// raw answers to spikes/results/automated.json. A spike "passes" when it produced an answer:
// a "no" is a result, not a failure.
import { chromium, expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const EXT = fileURLToPath(new URL('./ext', import.meta.url));
const RESULTS = fileURLToPath(new URL('./results', import.meta.url));
const PORT = 8765;
const LOCAL = `http://localhost:${PORT}`; // no host access; a "potentially trustworthy" address
const FIXTURE = `http://fixture.test:${PORT}`; // host access (spike manifest only), plain http
const NOHOST = `http://nohost.test:${PORT}`; // no host access, plain http
const SHOPIFY_CDN_IMAGE =
  'https://cdn.shopify.com/s/files/1/0533/2089/files/placeholder-images-image_large.png';

test.describe.configure({ mode: 'serial' });

let context;
let lab;
let extensionId;
const consoleLines = [];
const results = { ranAt: new Date().toISOString(), userAgent: null, spikes: {} };

test.beforeAll(async () => {
  // Spike 16 loads zip.js from the extension's own files, as the product's bundle would.
  const zipjs = fileURLToPath(new URL('../node_modules/@zip.js/zip.js/', import.meta.url));
  rmSync(`${EXT}/vendor/zipjs`, { recursive: true, force: true });
  cpSync(`${zipjs}lib`, `${EXT}/vendor/zipjs/lib`, { recursive: true });
  cpSync(`${zipjs}LICENSE`, `${EXT}/vendor/zipjs/LICENSE`);
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    // Spikes 8–14 run in a visible window (SPIKE_HEADED=1): stores may treat headless Chromium
    // as a bot, which would skew spike 8.
    headless: process.env.SPIKE_HEADED !== '1',
    acceptDownloads: true,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      // Two non-localhost names for the local server, so http:// is treated as insecure.
      '--host-resolver-rules=MAP fixture.test 127.0.0.1, MAP nohost.test 127.0.0.1',
      // Lets the DevTools protocol click the toolbar icon (Extensions.triggerAction), §13.2.
      '--enable-unsafe-extension-debugging',
      // Spike 16: exact heap sizes, and a way to collect garbage before reading them.
      '--enable-precise-memory-info',
      '--js-flags=--expose-gc',
    ],
  });
  const [running] = context.serviceWorkers();
  extensionId = new URL((running ?? (await context.waitForEvent('serviceworker'))).url()).host;
  lab = await openLab();
  results.userAgent = await lab.evaluate(() => navigator.userAgent);
});

test.afterAll(async () => {
  results.console = consoleLines.slice(0, 200);
  mkdirSync(RESULTS, { recursive: true });
  // A run of some spikes (-g) keeps the answers of the others from earlier runs.
  const file = `${RESULTS}/automated.json`;
  const earlier = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).spikes : {};
  results.spikes = { ...earlier, ...results.spikes };
  writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
  await context?.close();
});

async function openLab() {
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() !== 'log') consoleLines.push(`[${m.type()}] ${m.text()}`);
  });
  await page.goto(`chrome-extension://${extensionId}/lab.html`);
  await page.waitForFunction(() => Boolean(window.spike));
  return page;
}

async function visit(url) {
  const page = await context.newPage();
  await page.goto(url);
  await page.close();
}

const reset = () => fetch(`${LOCAL}/reset`);
async function seen(...tags) {
  const { log, tlsAttempts } = await (await fetch(`${LOCAL}/log`)).json();
  const byTag = Object.fromEntries(
    tags.map((tag) => [tag, log.filter((e) => e.tag === tag).map(({ tag: _t, ...rest }) => rest)]),
  );
  return { byTag, tlsAttempts };
}
const record = (id, value) => {
  results.spikes[id] = value;
  expect(value).toBeTruthy();
};

test('S0: injecting into a chrome:// page is refused', async () => {
  const chromePage = await lab.evaluate(() => window.spike.openAndProbe('chrome://version'));
  record('S0', { chromePage });
});

test('3: downloads API, cross-origin URL, no host access — and cookies', async () => {
  await reset();
  await visit(`${LOCAL}/set-cookies`);
  const r = await lab.evaluate(async (url) => {
    const hostAccess = await window.spike.hasHostAccess('http://localhost');
    const download = await window.spike.download(url, 'storescan-spike/s3.bin');
    if (download.id) await window.spike.cleanupDownload(download.id);
    return { hostAccess, download };
  }, `${LOCAL}/file.bin?tag=s3`);
  record('3', { ...r, server: await seen('s3') });
});

test('4: blob lifetime, and starting before the blob is stored', async () => {
  test.setTimeout(10 * 60 * 1000);
  const cleanup = (id) => id && lab.evaluate((i) => window.spike.cleanupDownload(i), id);
  const brief = ({ filename: _f, mime: _m, danger: _d, ...rest }) => rest;

  // The race: the download starts at once, while Chrome may still be storing the blob.
  const notWaited = [];
  for (const sizeMB of [16, 256, 1024]) {
    const r = await lab.evaluate(
      (mb) => window.spike.blobDownload({ sizeMB: mb, waitForBlob: false }),
      sizeMB,
    );
    await cleanup(r.id);
    notWaited.push(brief(r));
  }

  // Lifetime, on a blob that is fully stored: address revoked, or the page closed, at the start.
  const revoked = await lab.evaluate(() =>
    window.spike.blobDownload({ sizeMB: 1024, revoke: true }),
  );
  await cleanup(revoked.id);

  const closing = await openLab();
  const id = await closing.evaluate(() => window.spike.startBlobDownload(1024));
  await closing.close();
  const pageClosed = await lab.evaluate((i) => window.spike.waitForDownload(i), id);
  await cleanup(id);

  record('4', {
    notWaited,
    revokedRightAfterStart: brief(revoked),
    pageClosedRightAfterStart: brief(pageClosed),
  });
});

test('4b: blob downloads by size, and a link-click control', async () => {
  test.setTimeout(10 * 60 * 1000);
  const ladder = [];
  for (const sizeMB of [1, 16, 64, 256, 512, 1024]) {
    const r = await lab.evaluate((mb) => window.spike.blobDownload({ sizeMB: mb }), sizeMB);
    if (r.id) await lab.evaluate((id) => window.spike.cleanupDownload(id), r.id);
    const { filename: _f, mime: _m, danger: _d, ...brief } = r;
    ladder.push(brief);
  }
  const anchor = [];
  for (const sizeMB of [16, 1024]) {
    const [dl] = await Promise.all([
      lab.waitForEvent('download', { timeout: 120000 }),
      lab.evaluate((mb) => window.spike.anchorDownload(mb), sizeMB),
    ]);
    const failure = await dl.failure();
    const path = failure ? null : await dl.path();
    anchor.push({ sizeMB, failure, bytes: path ? statSync(path).size : 0 });
    await dl.delete();
  }
  record('4b', { downloadsApi: ladder, linkClick: anchor });
});

test('click, 2, 18: a real toolbar click through the DevTools protocol', async () => {
  await reset();
  await visit(`${NOHOST}/set-cookies`);
  const page = await context.newPage();
  await page.goto(`${NOHOST}/page.html`);
  await page.bringToFront();

  const capture = (windowId) =>
    lab.evaluate(async (w) => {
      try {
        const data = await chrome.tabs.captureVisibleTab(w, { format: 'png' });
        const bitmap = await createImageBitmap(await (await fetch(data)).blob());
        return { ok: true, width: bitmap.width, height: bitmap.height };
      } catch (e) {
        return { ok: false, error: String(e?.message ?? e) };
      }
    }, windowId);
  const pageWindowId = await lab.evaluate(async () => {
    const tabs = await chrome.tabs.query({ active: true });
    return tabs.map((t) => ({ id: t.id, windowId: t.windowId }));
  });

  // Controls before any click: no access to nohost.test yet.
  const beforeClick = {
    fetchOmit: await lab.evaluate(
      (u) => window.spike.fetchProbe(u, { credentials: 'omit' }),
      `${NOHOST}/file.bin?tag=s2-before`,
    ),
  };

  const cdp = await context.browser().newBrowserCDPSession();
  // triggerAction wants the tab target, which the default target list leaves out.
  const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  const target = targetInfos.find((t) => t.type === 'tab' && t.url.startsWith(NOHOST));
  let click;
  try {
    await cdp.send('Extensions.triggerAction', { id: extensionId, targetId: target.targetId });
    click = { ok: true };
  } catch (e) {
    click = { ok: false, error: String(e?.message ?? e) };
  }
  await page.waitForTimeout(1500);
  const panelTargets = (await cdp.send('Target.getTargets')).targetInfos
    .filter((t) => t.url.includes('/lab.html'))
    .map((t) => ({ type: t.type, url: t.url.replace(/^chrome-extension:\/\/[a-p]+/, '') }));

  const afterClick = await lab.evaluate(
    async ({ base, local }) => {
      const s = window.spike;
      const { connected } = await chrome.storage.session.get('connected');
      const tab = connected ? await chrome.tabs.get(connected.tabId) : null;
      return {
        connected: connected ?? null,
        tabUrlReadable: tab?.url ?? null,
        permissionsContains: await s.hasHostAccess('http://nohost.test'),
        fetchOmit: await s.fetchProbe(`${base}/file.bin?tag=s2-omit`, { credentials: 'omit' }),
        fetchInclude: await s.fetchProbe(`${base}/file.bin?tag=s2-include`, {
          credentials: 'include',
        }),
        fetchOtherSite: await s.fetchProbe(`${local}/file.bin?tag=s2-other`, {
          credentials: 'omit',
        }),
      };
    },
    { base: NOHOST, local: LOCAL },
  );

  // Spike 18: capture from the panel's side, then from the service worker after it closes the panel.
  const windowId = afterClick.connected?.windowId;
  const captureFromPage = windowId === undefined ? null : await capture(windowId);
  let captureClosed = null;
  if (windowId !== undefined) {
    await lab.evaluate(async (w) => {
      await chrome.storage.session.remove('captureClosedResult');
      await chrome.runtime
        .sendMessage({ type: 'capture-with-panel-closed', windowId: w })
        .catch(() => {});
    }, windowId);
    await expect
      .poll(
        () =>
          lab.evaluate(async () =>
            Boolean((await chrome.storage.session.get('captureClosedResult')).captureClosedResult),
          ),
        { timeout: 20000 },
      )
      .toBe(true);
    captureClosed = await lab.evaluate(
      async () => (await chrome.storage.session.get('captureClosedResult')).captureClosedResult,
    );
  }
  await page.close();

  record('click', { click, activeTabs: pageWindowId, panelTargets });
  record('2', {
    beforeClick,
    afterClick,
    server: await seen('s2-before', 's2-omit', 's2-include', 's2-other'),
    note: 'nohost.test is plain http with no host permission; its cookies were set first-party.',
  });
  record('18', { captureFromPage, captureClosed });
});

test('5: File System Access API surface (the pickers need a person)', async () => {
  record('5', await lab.evaluate(() => window.spike.fsaSupport()));
});

test('6: plain http:// from the panel, on a non-localhost name', async () => {
  await reset();
  const before = consoleLines.length;
  const withAccess = await lab.evaluate(async (base) => {
    const s = window.spike;
    const out = {
      hostAccess: await s.hasHostAccess('http://fixture.test'),
      fetch: await s.fetchProbe(`${base}/img.png?tag=s6-fetch`, { credentials: 'omit' }),
      img: await s.imgProbe(`${base}/img.png?tag=s6-img`),
      download: await s.download(`${base}/file.bin?tag=s6-download`, 'storescan-spike/s6.bin'),
    };
    if (out.download.id) await s.cleanupDownload(out.download.id);
    return out;
  }, FIXTURE);
  const withoutAccess = await lab.evaluate(async (base) => {
    const s = window.spike;
    const out = {
      fetchCors: await s.fetchProbe(`${base}/img.png?cors=1&tag=s6-nohost-fetch`, {
        credentials: 'omit',
      }),
      img: await s.imgProbe(`${base}/img.png?tag=s6-nohost-img`),
      download: await s.download(
        `${base}/file.bin?tag=s6-nohost-download`,
        'storescan-spike/s6n.bin',
      ),
    };
    if (out.download.id) await s.cleanupDownload(out.download.id);
    return out;
  }, NOHOST);
  record('6', {
    withAccess,
    withoutAccess,
    server: await seen(
      's6-fetch',
      's6-img',
      's6-download',
      's6-nohost-fetch',
      's6-nohost-img',
      's6-nohost-download',
    ),
    console: consoleLines.slice(before),
    caveat:
      'Playwright starts Chromium with HttpsUpgrades disabled; branded Chrome is checked by hand.',
  });
});

test('7: injecting into a tab that shows a PDF', async () => {
  await reset();
  const pdf = await lab.evaluate((u) => window.spike.openAndProbe(u), `${FIXTURE}/doc.pdf?tag=s7`);
  const html = await lab.evaluate(
    (u) => window.spike.openAndProbe(u),
    `${FIXTURE}/page.html?tag=s7h`,
  );
  record('7', { pdf, htmlControl: html, server: await seen('s7', 's7h') });
});

test('15: Shopify CDN image, no host access', async () => {
  const before = consoleLines.length;
  const cdn = await lab.evaluate((u) => window.spike.imageNoAccess(u), SHOPIFY_CDN_IMAGE);
  record('15', { url: SHOPIFY_CDN_IMAGE, cdn, console: consoleLines.slice(before) });
});

test('17: which cookies go out with images and fetches from the panel', async () => {
  await reset();
  await visit(`${LOCAL}/set-cookies`);
  await visit(`${FIXTURE}/set-cookies`);
  const r = await lab.evaluate(
    async ({ local, fixture }) => {
      const s = window.spike;
      return {
        noAccess: {
          imgPlain: await s.imgProbe(`${local}/img.png?tag=s17-img`),
          imgAnonymous: await s.imgProbe(`${local}/img.png?cors=1&tag=s17-img-anon`, {
            crossOrigin: 'anonymous',
          }),
          fetchOmit: await s.fetchProbe(`${local}/img.png?cors=1&tag=s17-fetch-omit`, {
            credentials: 'omit',
          }),
        },
        withAccess: {
          imgPlain: await s.imgProbe(`${fixture}/img.png?tag=s17-acc-img`),
          fetchOmit: await s.fetchProbe(`${fixture}/img.png?tag=s17-acc-fetch-omit`, {
            credentials: 'omit',
          }),
          fetchInclude: await s.fetchProbe(`${fixture}/img.png?tag=s17-acc-fetch-include`, {
            credentials: 'include',
          }),
        },
      };
    },
    { local: LOCAL, fixture: FIXTURE },
  );
  record('17', {
    ...r,
    server: await seen(
      's17-img',
      's17-img-anon',
      's17-fetch-omit',
      's17-acc-img',
      's17-acc-fetch-omit',
      's17-acc-fetch-include',
    ),
    note: 'Cookies set first-party: localhost gets None/Lax/Strict/default; fixture.test is plain http, so SameSite=None (needs Secure) is refused there.',
  });
});

test('19: tall canvases in a Worker (headless: software rendering)', async () => {
  test.setTimeout(8 * 60 * 1000);
  record('19', await lab.evaluate(() => window.spike.canvas()));
});

test('20: the service worker saves a blob address made by an offscreen document', async () => {
  test.setTimeout(5 * 60 * 1000);
  // Wake the service worker, then run the spike inside it (DESIGN D65).
  await lab.evaluate(() => chrome.runtime.sendMessage({ type: 'ping' }).catch(() => {}));
  const sw = context
    .serviceWorkers()
    .filter((w) => w.url().startsWith(`chrome-extension://${extensionId}/`))
    .at(-1);
  record('20', await sw.evaluate(() => self.spike20()));
});

// Memory of the test browser (every Chromium process Playwright started), by process type, sampled
// while a spike runs: blobs are kept outside the page's heap, so the heap alone would miss them.
const run = promisify(execFile);
const BROWSER_MEMORY = `
$sums = @{}
Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
  Where-Object { $_.ExecutablePath -like '*ms-playwright*' } |
  ForEach-Object {
    $type = if ($_.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'browser' }
    if ($type -eq 'renderer' -and $_.CommandLine -match '--extension-process') { $type = 'extension' }
    $sums[$type] = [int64]$sums[$type] + [int64]$_.PrivatePageCount
  }
$sums | ConvertTo-Json -Compress`;
async function browserMB() {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', BROWSER_MEMORY]);
  const byType = Object.fromEntries(
    Object.entries(JSON.parse(stdout)).map(([k, v]) => [k, Math.round(v / 1048576)]),
  );
  return { total: Object.values(byType).reduce((a, b) => a + b, 0), ...byType };
}
async function whileSampling(work) {
  const before = await browserMB();
  const peak = { ...before };
  let running = true;
  const sampler = (async () => {
    while (running) {
      for (const [k, v] of Object.entries(await browserMB())) peak[k] = Math.max(peak[k] ?? 0, v);
      await new Promise((r) => setTimeout(r, 500));
    }
  })();
  const result = await work();
  running = false;
  await sampler;
  const after = await browserMB();
  await new Promise((r) => setTimeout(r, 5000));
  return { result, browserMB: { before, peak, after, fiveSecondsLater: await browserMB() } };
}

const ZIP_JOBS = [
  { name: 's16-5000-images-blob.zip', writer: 'blob', entries: 5000, minKB: 50, maxKB: 350 },
  { name: 's16-5000-images-file.zip', writer: 'opfs', entries: 5000, minKB: 50, maxKB: 350 },
  { name: 's16-70000-entries-zip64.zip', writer: 'blob', entries: 70000, minKB: 1, maxKB: 2 },
];

test('16: zip.js in a Worker: memory, page rules, and archives saved for Windows checks', async () => {
  test.setTimeout(20 * 60 * 1000);
  const folder = `${RESULTS}/zips`;
  mkdirSync(folder, { recursive: true });
  const out = {};
  for (const job of ZIP_JOBS) {
    const { result, browserMB: memory } = await whileSampling(() =>
      lab.evaluate((j) => window.spike.zipJob(j), job),
    );
    const entry = { ...result, browserMB: memory };
    if (result.ok) {
      const [download] = await Promise.all([
        lab.waitForEvent('download', { timeout: 600000 }),
        lab.evaluate(() => window.spike.saveLastZip()),
      ]);
      const path = `${folder}/${job.name}`;
      await download.saveAs(path);
      entry.savedBytes = statSync(path).size;
      if (job.writer === 'opfs')
        await lab.evaluate((n) => window.spike.removeOpfsFile(n), job.name);
    }
    out[job.name] = entry;
  }
  record('16', out);
});

// 16b: where the memory of a 70,000-entry archive goes. The same job in the worker with each output
// route, then on a page, where Chrome reports the JavaScript heap. Nothing here is saved.
const ZIP_MEMORY_JOBS = [
  {
    where: 'worker',
    name: 's16b-70000-file.zip',
    writer: 'opfs',
    entries: 70000,
    minKB: 1,
    maxKB: 2,
  },
  {
    where: 'worker',
    name: 's16b-70000-blob.zip',
    writer: 'blob',
    entries: 70000,
    minKB: 1,
    maxKB: 2,
  },
  {
    where: 'page',
    name: 's16b-70000-page.zip',
    writer: 'blob',
    entries: 70000,
    minKB: 1,
    maxKB: 2,
  },
  {
    where: 'page',
    name: 's16b-5000-page.zip',
    writer: 'blob',
    entries: 5000,
    minKB: 50,
    maxKB: 350,
  },
];

test('16b: zip.js memory by process and on the JavaScript heap', async () => {
  test.setTimeout(20 * 60 * 1000);
  const out = {};
  for (const job of ZIP_MEMORY_JOBS) {
    let page;
    const { result, browserMB: memory } = await whileSampling(async () => {
      if (job.where === 'worker') return lab.evaluate((j) => window.spike.zipJob(j), job);
      page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/zip-page.html`);
      await page.waitForFunction(() => Boolean(window.zipOnPage));
      return page.evaluate((j) => window.zipOnPage(j), job);
    });
    await lab.evaluate(() => window.spike.forgetLastZip());
    if (job.writer === 'opfs') await lab.evaluate((n) => window.spike.removeOpfsFile(n), job.name);
    await page?.close();
    out[job.name] = { where: job.where, ...result, browserMB: memory };
  }
  record('16b', out);
});

// 16c: the file route again, with zip.js's writes collected into 4 MB writes.
const ZIP_BATCH_JOBS = [
  { name: 's16c-70000-batched.zip', writer: 'opfs-batched', entries: 70000, minKB: 1, maxKB: 2 },
  { name: 's16c-5000-batched.zip', writer: 'opfs-batched', entries: 5000, minKB: 50, maxKB: 350 },
];

test('16c: writing the archive to a file in 4 MB writes', async () => {
  test.setTimeout(20 * 60 * 1000);
  const out = {};
  for (const job of ZIP_BATCH_JOBS) {
    const { result, browserMB: memory } = await whileSampling(() =>
      lab.evaluate((j) => window.spike.zipJob(j), job),
    );
    const entry = { ...result, browserMB: memory };
    if (result.ok) {
      const [download] = await Promise.all([
        lab.waitForEvent('download', { timeout: 600000 }),
        lab.evaluate(() => window.spike.saveLastZip()),
      ]);
      const path = `${RESULTS}/zips/${job.name}`;
      await download.saveAs(path);
      entry.savedBytes = statSync(path).size;
    }
    await lab.evaluate((n) => window.spike.removeOpfsFile(n), job.name);
    out[job.name] = entry;
  }
  record('16c', out);
});

// ---- Spikes 8–14: real Shopify stores from docs/MATRIX.md (run: SPIKE_HEADED=1, -g @store) ----
// Each store is opened in a tab and connected with a real toolbar click, then the lab makes the
// panel's requests: no cookies unless a spike says otherwise, redirects not followed. One store
// at a time, a pause between requests; only spike 8 loads many pages.

const API_VERSION = '2026-10'; // latest stable Storefront API on 2026-12-11 (shopify.dev)
const GQL_PRODUCTS = `query SpikeProducts($country: CountryCode, $language: LanguageCode, $after: String) @inContext(country: $country, language: $language) {
  localization { country { isoCode currency { isoCode } } language { isoCode } }
  products(first: 5, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      handle
      title
      vendor
      productType
      createdAt
      publishedAt
      updatedAt
      variants(first: 3) {
        nodes {
          id
          sku
          barcode
          availableForSale
          price { amount currencyCode }
          compareAtPrice { amount currencyCode }
        }
      }
    }
  }
}`;
const GQL_TAGS = `query SpikeTags {
  products(first: 1) {
    nodes { id tags }
  }
}`;

const pause = (ms = 1500) => lab.waitForTimeout(ms);
const short = (text, n = 160) => (typeof text === 'string' ? text.slice(0, n) : text);

async function withStore(url, fn) {
  const page = await context.newPage();
  let load;
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    load = { status: res?.status() ?? null };
  } catch (e) {
    load = { error: short(String(e?.message ?? e), 200) };
  }
  await page.waitForTimeout(3000);
  await page.bringToFront();
  const landedOn = page.url();
  const origin = new URL(landedOn).origin;
  const cdp = await context.browser().newBrowserCDPSession();
  try {
    await lab.evaluate(() => chrome.storage.session.remove('connected'));
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    const target = targetInfos.find((t) => t.type === 'tab' && t.url.startsWith(origin));
    let click = { ok: true };
    try {
      await cdp.send('Extensions.triggerAction', { id: extensionId, targetId: target.targetId });
    } catch (e) {
      click = { ok: false, error: short(String(e?.message ?? e)) };
    }
    await page.waitForTimeout(1500);
    const tabId = await lab.evaluate(
      async () => (await chrome.storage.session.get('connected')).connected?.tabId ?? null,
    );
    const shopify =
      tabId === null ? null : await lab.evaluate((id) => window.store.shopifyFields(id), tabId);
    const answers = await fn(origin);
    return { url, load, landedOn: short(landedOn, 120), click, shopify, ...answers };
  } finally {
    await cdp.detach().catch(() => {});
    await page.close();
  }
}

const statusCounts = (events) =>
  events.reduce(
    (acc, e) => ({ ...acc, [e.status ?? 'error']: (acc[e.status ?? 'error'] ?? 0) + 1 }),
    {},
  );
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

test('@store 8: 2–4 parallel products.json requests from the panel, without and with cookies', async () => {
  test.setTimeout(45 * 60 * 1000);
  const answer = await withStore('https://www.culturekings.com.au/', async (origin) => {
    const omit = await lab.evaluate(
      (o) => window.store.scan({ origin: o, credentials: 'omit', fromPage: 1, toPage: 50 }),
      origin,
    );
    await pause(30000);
    const include = await lab.evaluate(
      (o) => window.store.scan({ origin: o, credentials: 'include', fromPage: 51, toPage: 100 }),
      origin,
    );
    return { origin, omit, include };
  });
  mkdirSync(RESULTS, { recursive: true });
  writeFileSync(
    `${RESULTS}/spike8-pages.json`,
    JSON.stringify({
      store: answer.origin,
      ranAt: new Date().toISOString(),
      pages: [...answer.omit.pages, ...answer.include.pages],
    }),
  );
  const brief = ({ pages: _pages, events, ...arm }) => ({
    ...arm,
    statusCounts: statusCounts(events),
    maxConcurrency: Math.max(...events.map((e) => e.concurrency)),
    medianMs: median(events.filter((e) => e.status === 200).map((e) => e.ms)),
    notOk: events.filter((e) => e.status !== 200 || e.attempt > 1),
    firstAndLast: [events[0], events.at(-1)],
  });
  record('8', { ...answer, omit: brief(answer.omit), include: brief(answer.include) });
});

const gqlBrief = (r) => {
  if (!r) return null;
  const nodes = r.data?.products?.nodes ?? [];
  const variants = nodes.flatMap((n) => n.variants?.nodes ?? []);
  return {
    status: r.status,
    type: r.type,
    ms: r.ms,
    error: r.error,
    headers: r.headers,
    bodyStart: r.bodyStart,
    errors: r.errors?.map((e) => short(e.message)),
    cost: r.extensions?.cost ?? null,
    localization: r.data?.localization ?? null,
    products: nodes.length,
    hasNextPage: r.data?.products?.pageInfo?.hasNextPage ?? null,
    ids: nodes.map((n) => n.id),
    currencies: [...new Set(variants.map((v) => v.price?.currencyCode))],
    firstPrice: variants[0]?.price ?? null,
    variantsSeen: variants.length,
    withBarcode: variants.filter((v) => v.barcode).length,
    withSku: variants.filter((v) => v.sku).length,
  };
};

test('@store 9: tokenless Storefront GraphQL from the panel, online and Hydrogen stores', async () => {
  test.setTimeout(15 * 60 * 1000);
  const stores = [
    { url: 'https://theme-dawn-demo.myshopify.com/', country: 'FR' },
    { url: 'https://kotn.com/', country: 'GB' },
    { url: 'https://hydrogen.shop/', country: 'GB' },
    { url: 'https://www.showpo.com/', country: 'GB' },
  ];
  const out = [];
  for (const { url, country } of stores) {
    out.push(
      await withStore(url, async (origin) => {
        const run = (query, variables) =>
          lab.evaluate(({ o, v, q, vars }) => window.store.graphql(o, v, q, vars), {
            o: origin,
            v: API_VERSION,
            q: query,
            vars: variables,
          });
        const first = await run(GQL_PRODUCTS, {});
        await pause();
        const cursor = first.data?.products?.pageInfo?.endCursor;
        const second = cursor ? await run(GQL_PRODUCTS, { after: cursor }) : null;
        await pause();
        const inCountry = await run(GQL_PRODUCTS, { country });
        await pause();
        const tags = await run(GQL_TAGS, {});
        return {
          first: gqlBrief(first),
          second: gqlBrief(second),
          inCountry: { country, ...gqlBrief(inCountry) },
          tags: {
            status: tags.status,
            errors: tags.errors?.map((e) => short(e.message)),
            tagsReturned: Array.isArray(tags.data?.products?.nodes?.[0]?.tags),
          },
        };
      }),
    );
    await pause(3000);
  }
  record('9', out);
});

test('@store 10, 11: market prefix and ?currency= on products.json; /cart.js currency', async () => {
  test.setTimeout(20 * 60 * 1000);
  const cases = [
    {
      url: 'https://www.goodamerican.com/',
      tries: [
        { prefix: '' },
        { prefix: '/en-gb' },
        { prefix: '/en-ae' },
        { prefix: '', query: '&currency=EUR' },
      ],
    },
    {
      url: 'https://nour-hammour.com/',
      tries: [{ prefix: '' }, { prefix: '/en-fr' }, { prefix: '/en-int' }, { prefix: '/en-eu' }],
    },
    {
      url: 'https://theme-dawn-demo.myshopify.com/',
      tries: [{ prefix: '' }, { prefix: '/en-fr' }, { prefix: '', query: '&currency=EUR' }],
    },
    { url: 'https://www.madewithmanners.com/', tries: [{ prefix: '' }, { prefix: '/en-gb' }] },
    { url: 'https://www.princesspolly.com.au/', tries: [{ prefix: '' }] },
    { url: 'https://denimtears.com/', tries: [{ prefix: '' }, { prefix: '/fr' }] },
  ];
  const out = [];
  for (const { url, tries } of cases) {
    out.push(
      await withStore(url, async (origin) => {
        const results = [];
        for (const { prefix, query = '' } of tries) {
          const products = await lab.evaluate(
            ({ o, p, q }) => window.store.productsPage(o, { prefix: p, limit: 3, query: q }),
            { o: origin, p: prefix, q: query },
          );
          await pause();
          const entry = {
            prefix,
            query,
            products: {
              status: products.status,
              type: products.type,
              error: products.error,
              bodyStart: products.bodyStart,
              items: products.products?.map(({ id, handle, price }) => ({ id, handle, price })),
            },
          };
          if (!query) {
            entry.cart = await lab.evaluate(({ o, p }) => window.store.cartCurrency(o, p), {
              o: origin,
              p: prefix,
            });
            await pause();
            const handle = products.products?.[0]?.handle;
            if (handle) {
              entry.page = await lab.evaluate(
                ({ o, p, h }) => window.store.productPageMoney(o, p, h),
                { o: origin, p: prefix, h: handle },
              );
              await pause();
              const price = products.products[0].price;
              entry.priceMatchesPage =
                entry.page.firstVariantPriceMinor === null || price === null
                  ? null
                  : Math.round(Number(price) * 100) === entry.page.firstVariantPriceMinor;
            }
          }
          results.push(entry);
        }
        return { origin, results };
      }),
    );
    await pause(3000);
  }
  record('10-11', out);
});

const ORDER_KEYS = {
  id: (p) => p.id,
  createdAt: (p) => Date.parse(p.createdAt),
  publishedAt: (p) => Date.parse(p.publishedAt),
  updatedAt: (p) => Date.parse(p.updatedAt),
  title: (p) => p.title?.toLowerCase(),
  handle: (p) => p.handle,
};
function orderCheck(list) {
  const out = { products: list.length, distinctIds: new Set(list.map((p) => p.id)).size };
  for (const [key, f] of Object.entries(ORDER_KEYS)) {
    let asc = 0;
    let desc = 0;
    let equal = 0;
    for (let i = 1; i < list.length; i += 1) {
      const a = f(list[i - 1]);
      const b = f(list[i]);
      if (a == null || b == null || Number.isNaN(a) || Number.isNaN(b)) continue;
      if (a < b) asc += 1;
      else if (a > b) desc += 1;
      else equal += 1;
    }
    const n = asc + desc + equal;
    out[key] = {
      pairs: n,
      ascending: n ? +(asc / n).toFixed(3) : null,
      descending: n ? +(desc / n).toFixed(3) : null,
      equal,
    };
  }
  return out;
}

test('@store 12: the order products.json returns', async () => {
  test.setTimeout(15 * 60 * 1000);
  const out = {};
  const file = `${RESULTS}/spike8-pages.json`;
  if (existsSync(file)) {
    const { store, pages } = JSON.parse(readFileSync(file, 'utf8'));
    const list = pages.sort((a, b) => a.page - b.page).flatMap((p) => p.products);
    out.spike8Store = { store, pages: pages.length, ...orderCheck(list) };
  }
  out.dawn = await withStore('https://theme-dawn-demo.myshopify.com/', async (origin) => {
    const r = await lab.evaluate((o) => window.store.productsPage(o, { limit: 250 }), origin);
    return { status: r.status, ...orderCheck(r.products ?? []) };
  });
  await pause(3000);
  out.justmylook = await withStore('https://www.justmylook.com/', async (origin) => {
    const first = await lab.evaluate((o) => window.store.productsPage(o, { page: 1 }), origin);
    await pause();
    const last = await lab.evaluate((o) => window.store.productsPage(o, { page: 72 }), origin);
    return {
      page1: { status: first.status, ...orderCheck(first.products ?? []) },
      page72: { status: last.status, ...orderCheck(last.products ?? []) },
      acrossTheTwo: orderCheck([...(first.products ?? []), ...(last.products ?? [])]),
    };
  });
  record('12', out);
});

test('@store 13: .js integer prices against products.json, JPY and a two-decimal control', async () => {
  test.setTimeout(10 * 60 * 1000);
  const stores = [
    'https://francfranc.com/',
    'https://store.yuimanakazato.com/',
    'https://theme-dawn-demo.myshopify.com/',
  ];
  const out = [];
  for (const url of stores) {
    out.push(
      await withStore(url, async (origin) => {
        const list = await lab.evaluate((o) => window.store.productsPage(o, { limit: 2 }), origin);
        await pause();
        const compared = [];
        for (const p of list.products ?? []) {
          const js = await lab.evaluate(({ o, h }) => window.store.productJs(o, h), {
            o: origin,
            h: p.handle,
          });
          await pause();
          compared.push({
            handle: p.handle,
            jsonPrice: p.price,
            jsStatus: js.status,
            jsType: js.type,
            jsAcao: js.headers?.['access-control-allow-origin'] ?? null,
            jsPrice: js.price,
            jsFirstVariantPrice: js.variants?.[0]?.price ?? null,
            ratio:
              js.variants?.[0]?.price != null && Number(p.price)
                ? js.variants[0].price / Number(p.price)
                : null,
          });
        }
        return { origin, compared };
      }),
    );
    await pause(3000);
  }
  record('13', out);
});

test('@store 14: does a language prefix translate products.json and collections.json?', async () => {
  test.setTimeout(15 * 60 * 1000);
  const cases = [
    { url: 'https://kotn.com/', prefix: '/fr' },
    { url: 'https://denimtears.com/', prefix: '/ja' },
    { url: 'https://ohpolly.ae/', prefix: '/ar' },
    { url: 'https://store.yuimanakazato.com/', prefix: '/en' },
  ];
  const compare = (base, other, fields) => {
    const byId = new Map((other ?? []).map((x) => [x.id, x]));
    const pairs = (base ?? []).filter((x) => byId.has(x.id)).map((x) => [x, byId.get(x.id)]);
    const out = { matched: pairs.length, of: base?.length ?? null };
    for (const f of fields) out[`same_${f}`] = pairs.filter(([a, b]) => a[f] === b[f]).length;
    out.sample = pairs[0] ? { base: pairs[0][0], prefixed: pairs[0][1] } : null;
    return out;
  };
  const out = [];
  for (const { url, prefix } of cases) {
    out.push(
      await withStore(url, async (origin) => {
        const get = (fn, p) =>
          lab.evaluate(
            ({ o, f, pre }) =>
              f === 'p'
                ? window.store.productsPage(o, { prefix: pre, limit: 5 })
                : window.store.collectionsPage(o, { prefix: pre, limit: 5 }),
            { o: origin, f: fn, pre: p },
          );
        const pBase = await get('p', '');
        await pause();
        const pPrefixed = await get('p', prefix);
        await pause();
        const cBase = await get('c', '');
        await pause();
        const cPrefixed = await get('c', prefix);
        const view = (r, key) => ({
          status: r.status,
          type: r.type,
          error: r.error,
          count: r[key]?.length ?? null,
        });
        const slim = (list) => list?.map(({ id, handle, title }) => ({ id, handle, title }));
        return {
          prefix,
          products: {
            base: view(pBase, 'products'),
            prefixed: view(pPrefixed, 'products'),
            ...compare(slim(pBase.products), slim(pPrefixed.products), ['title', 'handle']),
          },
          collections: {
            base: view(cBase, 'collections'),
            prefixed: view(cPrefixed, 'collections'),
            ...compare(cBase.collections, cPrefixed.collections, ['title', 'handle']),
          },
        };
      }),
    );
    await pause(3000);
  }
  record('14', out);
});
