// M0.5 automated spike run — throwaway code (docs/spikes.md). Loads the spike extension in
// Playwright's Chromium, runs the spikes that need no click, toolbar or dialog, and writes the
// raw answers to spikes/results/automated.json. A spike "passes" when it produced an answer:
// a "no" is a result, not a failure.
import { chromium, expect, test } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    acceptDownloads: true,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      // Two non-localhost names for the local server, so http:// is treated as insecure.
      '--host-resolver-rules=MAP fixture.test 127.0.0.1, MAP nohost.test 127.0.0.1',
      // Lets the DevTools protocol click the toolbar icon (Extensions.triggerAction), §13.2.
      '--enable-unsafe-extension-debugging',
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
