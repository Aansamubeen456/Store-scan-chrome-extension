// The fixture for tests that read pages (docs/DESIGN.md §4, §13.2). The panel page is opened as a
// tab in the same window as the test pages, so it follows them as the side panel would; the toolbar
// icon is clicked for real through the DevTools protocol. Every `.test` name is the local server.
import { readFile } from 'node:fs/promises';
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { launchExtension, pageUrl, test as base } from './extension';
import { startPageServer, type PageServer } from './server';

export const SHOP = 'shop.test';
export const OTHER = 'other.test';

export const PAGE_SWITCHES = [
  '--host-resolver-rules=MAP *.test 127.0.0.1',
  // Lets the DevTools protocol click the toolbar icon (Extensions.triggerAction), §13.2.
  '--enable-unsafe-extension-debugging',
];

export const test = base.extend<{ panel: Page; forgetRequests: void }, { server: PageServer }>({
  server: [
    // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take an object pattern.
    async ({}, use) => {
      const server = await startPageServer();
      await use(server);
      await server.close();
    },
    { scope: 'worker' },
  ],
  // The server lasts for many test files: each test starts with no request seen, whatever ran before.
  forgetRequests: [
    async ({ server }, use) => {
      server.seen.length = 0;
      await use();
    },
    { auto: true },
  ],
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take an object pattern.
  context: async ({}, use) => {
    const context = await launchExtension(PAGE_SWITCHES);
    await use(context);
    await context.close();
  },
  panel: async ({ context, extensionId }, use) => {
    await use(await openPanelTab(context, extensionId));
  },
});

let serial = 0;
/** Each tab gets its own address, so the click finds the right one. */
export const unique = (url: string): string => `${url}?n=${++serial}`;

export async function openPanelTab(context: BrowserContext, extensionId: string): Promise<Page> {
  // The welcome tab opens on install (F0). Wait for it, then close every tab, so no tab opens or
  // takes the front behind a test's back, and the only blank tab is one a test makes.
  await expect
    .poll(() => context.pages().some((page) => page.url().endsWith('/welcome/index.html')))
    .toBe(true);
  for (const page of context.pages()) await page.close();
  const panel = await context.newPage();
  await panel.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(panel.getByRole('heading', { name: STRINGS.appName })).toBeVisible();
  // This tab stands in for the side panel. A click still opens Chrome's real one beside it
  // (measured 2026-12-11), and two panels would each check the store, so the real one is turned
  // off: the service worker's open is refused and its hand-off still goes out.
  await panel.evaluate(() => chrome.sidePanel.setOptions({ enabled: false }));
  return panel;
}

export async function openTab(
  context: BrowserContext,
  url: string,
  waitUntil: 'load' | 'domcontentloaded' = 'load',
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url, { waitUntil });
  await page.bringToFront();
  return page;
}

/** A real click on the toolbar icon in the tab showing `url`: it grants activeTab (§13.2). */
export async function clickIcon(
  context: BrowserContext,
  extensionId: string,
  url: string,
): Promise<void> {
  const browser = context.browser();
  if (browser === null) throw new Error('No browser to send the click through.');
  const cdp = await browser.newBrowserCDPSession();
  try {
    // triggerAction wants the tab target, which the default target list leaves out.
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    const target = targetInfos.find((info) => info.type === 'tab' && info.url === url);
    if (target === undefined) throw new Error(`No tab shows ${url}`);
    await cdp.send('Extensions.triggerAction', { id: extensionId, targetId: target.targetId });
  } finally {
    await cdp.detach();
  }
}

/** Opens one of the tabs of a store's view; the others are hidden until then (DESIGN §12.5). */
export const showSection = (
  panel: Page,
  section: keyof typeof STRINGS.sections.names,
): Promise<void> =>
  panel.getByRole('tab', { name: new RegExp(`^${STRINGS.sections.names[section]}\\b`) }).click();

/** Opens Settings (F14), if it isn't open, and this group of it. */
export async function openSettings(panel: Page, group: string): Promise<Locator> {
  const open = panel.getByRole('button', { name: STRINGS.settings.open, exact: true });
  // The button is there once the panel has started.
  await expect(open.or(panel.getByRole('button', { name: STRINGS.settings.close }))).toBeVisible();
  if (await open.isVisible()) await open.click();
  const found = panel.locator('details.settings__group').filter({
    has: panel.locator('summary', { hasText: new RegExp(`^${group}$`) }),
  });
  await expect(found).toHaveCount(1);
  if ((await found.getAttribute('open')) === null) {
    await found.locator('summary').first().click();
  }
  return found;
}

export const closeSettings = (panel: Page): Promise<void> =>
  panel.getByRole('button', { name: STRINGS.settings.close }).click();

export const heading = (panel: Page, name: string) =>
  panel.getByRole('heading', { name, exact: true });

/**
 * Notes the names our code asks Chrome for: Playwright saves every download under a name of its
 * own, in a folder of its own, so the names on disk aren't Chrome's.
 */
export async function noteNames(panel: Page): Promise<() => Promise<string[]>> {
  await panel.evaluate(() => {
    const names: string[] = [];
    Object.assign(window, { exportNames: names });
    const download = chrome.downloads.download.bind(chrome.downloads);
    chrome.downloads.download = ((options: chrome.downloads.DownloadOptions) => {
      names.push(options.filename ?? '');
      return download(options);
    }) as typeof chrome.downloads.download;
  });
  return () => panel.evaluate(() => (window as unknown as { exportNames: string[] }).exportNames);
}

const savedPaths = (panel: Page): Promise<string[]> =>
  panel.evaluate(async () =>
    (await chrome.downloads.search({ orderBy: ['startTime'], state: 'complete' })).map(
      (item) => item.filename,
    ),
  );

/** The saved files' contents, oldest first. */
export async function savedFiles(panel: Page): Promise<string[]> {
  return Promise.all((await savedPaths(panel)).map((path) => readFile(path, 'utf8')));
}

/** The same as bytes, for ZIPs. */
export async function savedBytes(panel: Page): Promise<Uint8Array[]> {
  return Promise.all((await savedPaths(panel)).map((path) => readFile(path)));
}

/** Fixture product `n` as a load saves it. */
export const savedProduct = (n: number, more: object = {}) => ({
  id: String(7_000_000_000_000 + n),
  handle: `fixture-product-${n}`,
  title: `Fixture product ${n}`,
  tags: [],
  options: [],
  variants: [{ id: String(n), options: ['M'], price: '1000.00', available: true }],
  images: [],
  ...more,
});

/**
 * Saves a load of these products as if the panel had made it, and says so to the panel. `load` and
 * `report` hold what matters to the test. Start-up must have made the database by then.
 */
export async function seedLoad(
  panel: Page,
  { id, url, ...load }: { id: string; url: string; [field: string]: unknown },
  report: object,
  products: readonly ReturnType<typeof savedProduct>[],
  jobs: readonly object[] = [],
): Promise<void> {
  const { origin, host: storeKey } = new URL(url);
  const now = Date.now();
  const snapshot = {
    id,
    storeKey,
    kind: 'catalog',
    origin,
    market: '/',
    currency: 'PKR',
    currencyConfirmed: true,
    requestMode: 'public',
    source: ['products.json'],
    jobId: `${id}-job`,
    extensionVersion: '0.0.1',
    startedAt: now - 1_000,
    finishedAt: now,
    status: 'complete',
    pinned: 0,
    report: {
      reported: products.length,
      received: products.length,
      pagesRead: 1,
      failedPages: [],
      duplicates: 0,
      variantsMayBeCut: [],
      warnings: {},
      stop: 'last-page',
      emptyButReported: false,
      ...report,
    },
    ...load,
  };
  await panel.evaluate(
    async ({ snapshot, products, jobs, now }) => {
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const open = indexedDB.open('storescan');
        open.onsuccess = () => done(open.result);
        open.onerror = () => fail(open.error);
      });
      await new Promise<void>((done, fail) => {
        const tables = ['snapshots', 'productRecords', 'snapshotProducts', 'jobs'];
        const tx = db.transaction(tables, 'readwrite');
        tx.objectStore('snapshots').put(snapshot);
        products.forEach((product, i) => {
          const hash = `v1:${snapshot.id}-${i}`;
          tx.objectStore('productRecords').put({ hash, product });
          tx.objectStore('snapshotProducts').put({
            snapshotId: snapshot.id,
            productId: product.id,
            hash,
            fetchIndex: i,
            page: 1,
            source: 'products.json',
            fetchedAt: now,
          });
        });
        for (const job of jobs) tx.objectStore('jobs').put(job);
        tx.oncomplete = () => done();
        tx.onerror = () => fail(tx.error);
      });
      db.close();
      const channel = new BroadcastChannel('storescan:jobs');
      channel.postMessage('changed');
      channel.close();
    },
    { snapshot, products, jobs, now },
  );
}

/** One row of the extension's database (all rows when `key` is null), read from the panel page. */
export const stored = (panel: Page, table: string, key: string | null) =>
  panel.evaluate(
    ([name, id]) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('storescan');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const store = db.transaction(name).objectStore(name);
          const read = id === null ? store.getAll() : store.get(id);
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            db.close();
            resolve(read.result);
          };
        };
      }),
    [table, key] as const,
  );
