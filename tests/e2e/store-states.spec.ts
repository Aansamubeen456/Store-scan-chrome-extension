// Store states S3–S6: one `/meta.json` request from the panel after a real click (SRS B5, F1 step
// 2c; docs/DESIGN.md §4.2 step 4, §5.4, §5.5). The local server answers as each kind of store does
// (tests/e2e/server.ts) and records what each request carried.
import { expect } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { newJob } from '../../src/core/jobs/job';
import { clampSettings } from '../../src/core/settings/schema';
import {
  clickIcon,
  heading,
  openTab,
  OTHER,
  savedFiles,
  savedProduct,
  seedLoad,
  showSection,
  test,
  unique,
} from './page-fixture';
import { STORES, type PageServer } from './server';

const metaRequests = (server: PageServer, host: string) =>
  server.seen.filter((seen) => seen.host === host && seen.path === '/meta.json');

test('[F1] [D20] S3: one /meta.json request, without cookies or referrer, reused while browsing', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const before = metaRequests(server, STORES.online).length;
  const url = unique(server.url(STORES.online, '/store.html'));
  const page = await openTab(context, url);
  // A cookie the store set for the shopper: our request must not carry it (P9).
  await page.evaluate(() => {
    document.cookie = 'cart=shopper-cart; path=/';
  });
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  // Before the click there is no access, so nothing is asked.
  expect(metaRequests(server, STORES.online)).toHaveLength(before);

  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await panel.getByText(STRINGS.signalsFound).click();
  await expect(panel.getByText(STRINGS.shopifyShop('fixture-store.myshopify.com'))).toBeVisible();
  await expect(panel.getByRole('tab')).toHaveCount(6);
  await showSection(panel, 'products');
  await expect(panel.getByRole('button', { name: STRINGS.catalog.load })).toBeVisible();
  const asked = metaRequests(server, STORES.online).slice(before);
  expect(asked).toEqual([
    { host: STORES.online, path: '/meta.json', cookie: undefined, referer: undefined },
  ]);

  // Another page of the same store: read again, not asked again (P4).
  await page.goto(unique(server.url(STORES.online, '/store.html')));
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await page.waitForTimeout(500);
  expect(metaRequests(server, STORES.online).slice(before)).toHaveLength(1);
});

test('[F1] S2: a page without Shopify signals gets no request at all', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(OTHER, '/plain.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.notShopify)).toBeVisible();
  await panel.waitForTimeout(500);
  expect(metaRequests(server, OTHER)).toHaveLength(0);
});

test('[F1] S4: a headless store, named by its page or by Shopify’s own header', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  // Shopify's Oxygen files on the page: headless before any request.
  const headless = unique(server.url(STORES.hydrogen, '/headless.html'));
  await openTab(context, headless);
  await clickIcon(context, extensionId, headless);
  await expect(heading(panel, STRINGS.storeHeadless.confirmed)).toBeVisible();
  await panel.getByText(STRINGS.signalsFound).click();
  await expect(panel.getByText(STRINGS.signal.oxygen)).toBeVisible();

  // Only a myshopify.com link on the page — any site may have one. The 404's `powered-by` header
  // names Shopify, if Chrome lets the panel read it.
  const possible = unique(server.url(STORES.hydrogen, '/possible.html'));
  await openTab(context, possible);
  await clickIcon(context, extensionId, possible);
  await expect(heading(panel, STRINGS.storeHeadless.confirmed)).toBeVisible();
  await panel.getByText(STRINGS.signalsFound).click();
  await expect(panel.getByText(STRINGS.signal['myshopify-address'])).toBeVisible();

  // The same weak signal on a site whose 404 names nobody stays "possibly" (P1).
  const plain = unique(server.url(OTHER, '/possible.html'));
  await openTab(context, plain);
  await clickIcon(context, extensionId, plain);
  await expect(heading(panel, STRINGS.storeHeadless.possible)).toBeVisible();
});

test('[F1] [D69] S5: the store’s password page asks nothing; a password answer, or a redirect from /password', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  // Shopify's generic password page, on a store whose /meta.json still answers with its details
  // (our development store, store matrix row 6): S5 from the page, and nothing is asked.
  const generic = unique(server.url(STORES.closed, '/password'));
  await openTab(context, generic);
  await clickIcon(context, extensionId, generic);
  await expect(heading(panel, STRINGS.storePassword)).toBeVisible();
  expect(metaRequests(server, STORES.closed)).toHaveLength(0);

  // A theme's password page (Shopify's `storefront_password` form) on an open store's host.
  const before = metaRequests(server, STORES.online).length;
  const theme = unique(server.url(STORES.online, '/password'));
  await openTab(context, theme);
  await clickIcon(context, extensionId, theme);
  await expect(heading(panel, STRINGS.storePassword)).toBeVisible();
  expect(metaRequests(server, STORES.online)).toHaveLength(before);

  // Elsewhere on a closed store, /meta.json answers with the password page.
  const answered = unique(server.url(STORES.password, '/store.html'));
  await openTab(context, answered);
  await clickIcon(context, extensionId, answered);
  await expect(heading(panel, STRINGS.storePassword)).toBeVisible();
  expect(metaRequests(server, STORES.password)).toHaveLength(1);

  // A password page without Shopify's marks: the redirect while the tab shows /password tells;
  // Chrome hides where it points.
  const locked = unique(server.url(STORES.locked, '/password'));
  await openTab(context, locked);
  await clickIcon(context, extensionId, locked);
  await expect(heading(panel, STRINGS.storePassword)).toBeVisible();
  expect(metaRequests(server, STORES.locked)).toHaveLength(1);
});

const LIMITED = [
  { host: STORES.challenge, reason: STRINGS.storeLimitedReason.challenge, until: false },
  { host: STORES.blocked, reason: STRINGS.storeLimitedReason.blocked, until: false },
  { host: STORES.limited, reason: STRINGS.storeLimitedReason['rate-limited'], until: true },
] as const;

for (const { host, reason, until } of LIMITED) {
  test(`[F1] S6: ${host} stops at once and says why`, async ({
    context,
    extensionId,
    panel,
    server,
  }) => {
    const before = metaRequests(server, host).length;
    const url = unique(server.url(host, '/store.html'));
    await openTab(context, url);
    await clickIcon(context, extensionId, url);
    await expect(heading(panel, STRINGS.storeLimited)).toBeVisible();
    await expect(panel.getByText(reason)).toBeVisible();
    await expect(panel.getByText(/^Try again after /)).toHaveCount(until ? 1 : 0);
    // One request, no retries: a challenge, a 430 or a 10-minute wait ends the check (§5.4).
    expect(metaRequests(server, host).length - before).toBe(1);
    await expect(panel.getByRole('button', { name: STRINGS.storeTryAgain })).toBeVisible();
  });
}

for (const [state, host, title] of [
  ['S5: a store behind a password', STORES.password, STRINGS.storePassword],
  ['S6: a store that stops us', STORES.blocked, STRINGS.storeLimited],
] as const) {
  test(`[F1] [F13] ${state} keeps its saved products in reach, and nothing asks it for more`, async ({
    context,
    extensionId,
    panel,
    server,
  }) => {
    const url = unique(server.url(host, '/store.html'));
    const { origin, host: storeKey } = new URL(url);
    await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
    const paused = {
      ...newJob({
        id: 'paused-load',
        type: 'catalog',
        storeKey,
        scope: { origin, prefix: '/', reported: 500 },
        settings: clampSettings({}),
        extensionVersion: '0.0.1',
        unit: 'products',
        now: Date.now(),
      }),
      state: 'paused',
      stateReason: 'stopped-by-store',
    };
    const picture = `${origin}/cdn/shop/files/own.png`;
    await seedLoad(
      panel,
      { id: 'kept-load', url },
      {},
      [savedProduct(1, { images: [{ src: picture, variantIds: [] }] }), savedProduct(2)],
      [paused],
    );
    await openTab(context, url);
    await clickIcon(context, extensionId, url);
    await expect(heading(panel, title)).toBeVisible();
    // Nothing is saved of its profile or its collections, so those have no tab.
    await expect(panel.getByRole('tab')).toHaveCount(3);
    await showSection(panel, 'products');
    await expect(panel.locator('.catalog').getByText(STRINGS.catalog.keptOnly)).toBeVisible();
    const list = panel.locator('.browse');
    await expect(list.getByText(STRINGS.browse.shown(2, 2), { exact: false })).toBeVisible();
    await expect(panel.getByRole('button', { name: STRINGS.catalog.load })).toHaveCount(0);

    // The load can't go on now, but it can be ended.
    await expect(panel.getByText(STRINGS.jobs.held)).toBeVisible();
    await expect(panel.getByRole('button', { name: STRINGS.jobs.resume })).toHaveCount(0);
    await panel.locator('.jobs').getByRole('button', { name: STRINGS.jobs.cancel }).click();
    await expect(panel.getByText(STRINGS.jobs.held)).toHaveCount(0);

    await list.getByRole('button', { name: STRINGS.export.open }).click();
    const dialog = list.getByRole('region', { name: STRINGS.export.heading });
    await dialog.getByRole('button', { name: STRINGS.export.start, exact: true }).click();
    await expect(
      panel.getByText(`${STRINGS.jobs.exportAs('analysis-csv')} — ${STRINGS.jobs.state.completed}`),
    ).toBeVisible();
    expect((await savedFiles(panel))[0]).toContain('Fixture product 2');
    // The check, once: not even a picture on the store's own address.
    expect(server.seen.filter((seen) => seen.host === host).map(({ path }) => path)).toEqual([
      '/meta.json',
    ]);
  });
}

test('[D20] a store that sends its details elsewhere says so; the redirect is never followed', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.moved, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(panel.getByText(STRINGS.storeRedirected)).toBeVisible();
  expect(server.seen.filter((seen) => seen.path === '/meta-target')).toHaveLength(0);
});
