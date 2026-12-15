// The product list in the real extension (SRS F5; docs/DESIGN.md §5, §6.1, §12.3): a click, then
// Load — the currency from `/cart.js`, then `products.json` pages until a short one, all without
// cookies or referrer (P9), the job listed and the report shown.
import { expect } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { clickIcon, heading, openTab, test, unique } from './page-fixture';
import { FIXTURE_PRODUCTS, STORES } from './server';

test('[F5] [D20] loads every product, labels the currency, and sends no cookies', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  const page = await openTab(context, url);
  // A cookie the store set for the shopper: our requests must not carry it (P9).
  await page.evaluate(() => {
    document.cookie = 'cart=shopper-cart; path=/';
  });
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  const before = server.seen.length;

  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  const total = FIXTURE_PRODUCTS.length;
  await expect(panel.getByText(STRINGS.catalog.count(total, total))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.currency('PKR'))).toBeVisible();
  // The page shows prices in USD; the public ones came back in PKR (F5 step 0).
  await expect(panel.getByText(STRINGS.catalog.browsingIn('USD', 'PKR'))).toBeVisible();
  await expect(
    panel.getByText(`${STRINGS.jobs.catalog} — ${STRINGS.jobs.state.completed}`),
  ).toBeVisible();

  const asked = server.seen.slice(before);
  expect(asked).toEqual([
    { host: STORES.online, path: '/cart.js', cookie: undefined, referer: undefined },
    { host: STORES.online, path: '/products.json', cookie: undefined, referer: undefined },
  ]);
  // Done: the Load button is back.
  await expect(panel.getByRole('button', { name: STRINGS.catalog.load })).toBeEnabled();
});

test('[F5] [D37] a page cut off by Pause was sent without cookies or referrer; Resume finishes the load', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  const page = await openTab(context, url);
  await page.evaluate(() => {
    document.cookie = 'cart=shopper-cart; path=/';
  });
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  const before = server.seen.length;
  // The server has the page's request, headers and all, but holds its answer.
  const release = server.hold(STORES.online, '/products.json');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect
    .poll(() => server.seen.slice(before).some((seen) => seen.path === '/products.json'))
    .toBe(true);
  const jobs = panel.locator('.jobs');
  await jobs.getByRole('button', { name: STRINGS.jobs.pause }).click();
  await expect(
    panel.getByText(`${STRINGS.jobs.catalog} — ${STRINGS.jobs.state.paused}`),
  ).toBeVisible();
  release();

  await jobs.getByRole('button', { name: STRINGS.jobs.resume }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  const total = FIXTURE_PRODUCTS.length;
  await expect(panel.getByText(STRINGS.catalog.count(total, total))).toBeVisible();
  // Nothing was saved before the pause, so the resumed job checks the currency again.
  const asked = server.seen.slice(before);
  expect(asked.map((seen) => seen.path)).toEqual([
    '/cart.js',
    '/products.json',
    '/cart.js',
    '/products.json',
  ]);
  for (const seen of asked) expect(seen).toMatchObject({ cookie: undefined, referer: undefined });
});

test('[F5] a complete load whose count isn’t the store’s own says why', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  const { origin, host: storeKey } = new URL(url);
  // Start-up has made the database once the connect prompt shows.
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  // A load as Denim Tears gave on 2026-12-15: every page read, 229 listed, 331 reported (R260).
  await panel.evaluate(
    async ({ origin, storeKey }) => {
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const open = indexedDB.open('storescan');
        open.onsuccess = () => done(open.result);
        open.onerror = () => fail(open.error);
      });
      const now = Date.now();
      await new Promise<void>((done, fail) => {
        const tx = db.transaction('snapshots', 'readwrite');
        tx.objectStore('snapshots').put({
          id: 'seeded-load',
          storeKey,
          kind: 'catalog',
          origin,
          market: '/',
          currency: 'PKR',
          currencyConfirmed: true,
          requestMode: 'public',
          source: ['products.json'],
          jobId: 'seeded-job',
          extensionVersion: '0.0.1',
          startedAt: now - 1_000,
          finishedAt: now,
          status: 'complete',
          pinned: 0,
          report: {
            reported: 331,
            received: 229,
            pagesRead: 1,
            failedPages: [],
            duplicates: 0,
            variantsMayBeCut: [],
            warnings: {},
            stop: 'last-page',
            emptyButReported: false,
          },
        });
        tx.oncomplete = () => done();
        tx.onerror = () => fail(tx.error);
      });
      db.close();
    },
    { origin, storeKey },
  );
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.count(229, 331))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.countDiffers)).toBeVisible();
});
