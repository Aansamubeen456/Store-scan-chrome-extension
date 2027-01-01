// The product list in the real extension (SRS F5; docs/DESIGN.md §5, §6.1, §12.3): a click, then
// Load — the currency from `/cart.js`, then `products.json` pages until a short one, all without
// cookies or referrer (P9), the job listed and the report shown.
import { expect, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import {
  clickIcon,
  heading,
  openTab,
  seedLoad,
  showSection,
  stored,
  test,
  unique,
} from './page-fixture';
import { STOREFRONT_API_VERSION } from '../../src/core/shopify/versions';
import { violations } from './axe';
import { FIXTURE_PRODUCTS, HIDDEN_COUNT, STORES } from './server';

/** A product's picture, which the product list reads once products are loaded (F7). */
const isPicture = (path: string): boolean => path.startsWith('/cdn/shop/files/');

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

  await showSection(panel, 'products');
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

  // The load's own requests; the product list then reads the rows' pictures (DESIGN §9.8), which
  // carry no cookie or referrer either.
  const asked = server.seen.slice(before);
  expect(asked.filter((seen) => !isPicture(seen.path))).toEqual([
    { host: STORES.online, path: '/cart.js', cookie: undefined, referer: undefined },
    { host: STORES.online, path: '/products.json', cookie: undefined, referer: undefined },
  ]);
  for (const seen of asked) expect(seen).toMatchObject({ cookie: undefined, referer: undefined });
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
  await showSection(panel, 'products');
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
  expect(asked.map((seen) => seen.path).filter((path) => !isPicture(path))).toEqual([
    '/cart.js',
    '/products.json',
    '/cart.js',
    '/products.json',
  ]);
  for (const seen of asked) expect(seen).toMatchObject({ cookie: undefined, referer: undefined });
});

test('[D37] a load cut off by closing the panel is shown as paused on a full disk too, and goes on once there is room', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  const before = server.seen.length;
  const release = server.hold(STORES.online, '/products.json');
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect
    .poll(() => server.seen.slice(before).some((seen) => seen.path === '/products.json'))
    .toBe(true);

  // The panel closes, and opens where nothing can be written. A stand-in: Chrome's own storage limit
  // for tests doesn't hold for an extension's data (tests/browser/full-disk.test.ts has the real one).
  await panel.addInitScript(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      if (document.documentElement.dataset['room'] !== 'yes')
        throw new DOMException('no room', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await panel.reload();
  release();
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await showSection(panel, 'products');
  const jobs = panel.locator('.jobs');
  await expect(
    panel.getByText(`${STRINGS.jobs.catalog} — ${STRINGS.jobs.state.paused}`),
  ).toBeVisible();
  await expect(jobs.getByText(STRINGS.jobs.reason['disk-full'])).toBeVisible();
  const saved = async (): Promise<string[]> =>
    ((await stored(panel, 'jobs', null)) as { state: string }[]).map(({ state }) => state);
  expect(await saved()).toEqual(['running']);

  await panel.evaluate(() => (document.documentElement.dataset['room'] = 'yes'));
  await expect.poll(saved, { timeout: 15_000 }).toEqual(['paused']);
  await jobs.getByRole('button', { name: STRINGS.jobs.resume }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  const total = FIXTURE_PRODUCTS.length;
  await expect(panel.getByText(STRINGS.catalog.count(total, total))).toBeVisible();
});

test('[F2] the store’s card names the oldest product’s date once products are loaded', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  const card = panel.getByRole('region', { name: STRINGS.profile.heading });
  const { label, source, sourceTitle } = STRINGS.profile.oldest;
  await expect(card).toBeVisible();
  await expect(card.getByText(label)).toHaveCount(0);

  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  await showSection(panel, 'overview');
  // 15 January at the store: the same day whatever this computer's own time zone is.
  const day = await panel.evaluate(() =>
    new Date('2026-01-15T00:00:00Z').toLocaleDateString([], {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }),
  );
  const value = card.locator('dt', { hasText: label }).locator('xpath=following-sibling::dd');
  await expect(value).toHaveText(`${day} (${source(FIXTURE_PRODUCTS.length, true)})`);
  // It says that it isn't when the store began.
  await expect(value).toHaveAttribute('title', new RegExp(`${sourceTitle('|').split('|')[1]}$`));
});

test('[F5] a load says that the store asked to wait, and that it is slow, until answers come again', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  test.setTimeout(90_000);
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await showSection(panel, 'products');
  const jobs = panel.locator('.jobs');
  const { limited, slow } = STRINGS.jobs.wait;

  server.limitNext(STORES.online, '/cart.js', 4);
  const release = server.hold(STORES.online, '/products.json');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(jobs.getByText(limited('').replace(/\.$/, ''))).toBeVisible();
  // It goes on by itself; then the list takes longer than 10 seconds.
  await expect(jobs.getByText(slow)).toBeVisible({ timeout: 30_000 });
  await expect(jobs.getByText(limited('').replace(/\.$/, ''))).toHaveCount(0);
  await expect(
    panel.getByText(`${STRINGS.jobs.catalog} — ${STRINGS.jobs.state.running}`),
  ).toBeVisible();
  release();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  await expect(jobs.getByText(slow)).toHaveCount(0);
});

test('[F5] a complete load whose count isn’t the store’s own says why', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  // Start-up has made the database once the connect prompt shows.
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  // A load as Denim Tears gave on 2026-12-15: every page read, 229 listed, 331 reported (R260).
  await seedLoad(panel, { id: 'seeded-load', url }, { reported: 331, received: 229 }, []);
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await showSection(panel, 'products');
  await expect(panel.getByText(STRINGS.catalog.count(229, 331))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.countDiffers)).toBeVisible();
});

test('[F5] a refused product list (403) says so and offers the other ways, which load the store', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.refusing, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await showSection(panel, 'products');
  await expect(panel.getByText(STRINGS.catalog.fallback.why)).toHaveCount(0);
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.jobs.reason.refused)).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.fallback.why)).toBeVisible();
  // Asked once: a refusal is no fault to try again (§5.4).
  expect(
    server.seen.filter(({ host, path }) => host === STORES.refusing && path === '/products.json'),
  ).toHaveLength(1);

  await panel.getByRole('button', { name: STRINGS.catalog.fallback.graphql }).click();
  await expect(panel.getByText(STRINGS.catalog.count(HIDDEN_COUNT, HIDDEN_COUNT))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
});

test('[F5-FB] S4: a headless store’s products load through its Storefront API, asking first', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.headless, '/headless.html'));
  const page = await openTab(context, url);
  await page.evaluate(() => {
    document.cookie = 'cart=shopper-cart; path=/';
  });
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeHeadless.confirmed)).toBeVisible();
  const before = server.seen.length;
  // It has no collection list to read: no such tab.
  await expect(panel.getByRole('tab', { name: STRINGS.collections.heading })).toHaveCount(0);
  await showSection(panel, 'products');
  await expect(panel.getByText(STRINGS.catalog.headless.how)).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.headless.askRule(50))).toBeVisible();
  expect(await violations(panel)).toEqual([]);

  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.jobs.reason['needs-approval'])).toBeVisible();
  // Nobody says how many products there are.
  await expect(panel.getByText(/doesn’t say how many products it has/)).toBeVisible();
  await panel.locator('.jobs').getByRole('button', { name: STRINGS.catalog.ask.continue }).click();
  await expect(panel.getByText(STRINGS.catalog.count(HIDDEN_COUNT, null))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.source['storefront-graphql'])).toBeVisible();
  await expect(panel.getByText('Hidden product 1', { exact: true })).toBeVisible();
  // Neither barcodes from each product's own data nor the best-selling page exist here (F7b, D78).
  await expect(
    panel.getByRole('button', { name: STRINGS.browse.enrich.shown(HIDDEN_COUNT) }),
  ).toHaveCount(0);
  await expect(panel.getByText(STRINGS.browse.bestsellers.heading)).toHaveCount(0);

  const asked = server.seen.slice(before);
  expect(new Set(asked.map(({ path }) => path))).toEqual(
    new Set([`/api/${STOREFRONT_API_VERSION}/graphql.json`]),
  );
  for (const seen of asked) expect(seen).toMatchObject({ cookie: undefined, referer: undefined });
});

test('[F5-FB] S4: a headless store that gives only its products’ names says so after three tries', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.named, '/headless.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeHeadless.confirmed)).toBeVisible();
  await showSection(panel, 'products');
  const before = server.seen.length;
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.jobs.reason['headless-unavailable'])).toBeVisible();
  expect(server.seen.slice(before).map(({ path }) => path)).toEqual([
    `/api/${STOREFRONT_API_VERSION}/graphql.json`,
    '/cart.js',
    '/sitemap.xml',
    '/sitemap_products_1.xml',
    ...[1, 2, 3].map((n) => `/products/hidden-product-${n}.js`),
  ]);
  // Nothing was saved, and it can be tried again.
  await expect(panel.getByRole('button', { name: STRINGS.catalog.load })).toBeEnabled();
});

test('[F5] a product with more than 250 variants is shown with all of them, and where they came from', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const [plain, large] = FIXTURE_PRODUCTS;
  if (plain === undefined || large === undefined) throw new Error('two products');
  const variants = Array.from({ length: 320 }, (_, n) => ({
    ...large.variants[0],
    id: 8_200_000_000_001 + n,
    title: `Cut ${n + 1}`,
    option1: `Cut ${n + 1}`,
    price: '1100.00',
  }));
  server.listProducts([plain, { ...large, variants: variants.slice(0, 250) }]);
  server.listVariants(variants);
  try {
    const url = unique(server.url(STORES.online, '/store.html'));
    await openTab(context, url);
    await clickIcon(context, extensionId, url);
    await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
    await showSection(panel, 'products');
    await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
    await expect(panel.getByText(STRINGS.catalog.variantsRead(1))).toBeVisible();
    await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
    await expect(panel.getByText(STRINGS.catalog.variantsCut(1))).toHaveCount(0);

    await panel.getByRole('button', { name: large.title }).first().click();
    await expect(panel.getByText(STRINGS.browse.detail.moreVariants(70))).toBeVisible();
    await expect(panel.getByText('Cut 320').first()).toBeAttached();
  } finally {
    server.listProducts(null);
    server.listVariants(null);
  }
});

test('[F5] [P2] [D92] the check for missed products names what the list left out, and one click adds it', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const K = STRINGS.catalog.check;
  const total = FIXTURE_PRODUCTS.length;
  // The list lost two products between its pages; one of them (the seventh) has left the store since.
  const [second, seventh] = [FIXTURE_PRODUCTS[1], FIXTURE_PRODUCTS[6]];
  if (second === undefined || seventh === undefined) throw new Error('seven products');
  server.listProducts(FIXTURE_PRODUCTS.filter((product) => ![second, seventh].includes(product)));
  try {
    const url = unique(server.url(STORES.online, '/store.html'));
    const page = await openTab(context, url);
    await page.evaluate(() => {
      document.cookie = 'cart=shopper-cart; path=/';
    });
    await clickIcon(context, extensionId, url);
    await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
    await showSection(panel, 'products');
    await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
    // Every page was read: nothing shows that two products are missing.
    await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
    const search = panel.getByRole('searchbox', { name: STRINGS.browse.search });
    await search.fill(second.title);
    const row = panel.getByRole('button', { name: second.title, exact: true });
    await expect(panel.getByRole('button', { name: second.title }).first()).toBeVisible();
    await expect(row).toHaveCount(0);

    let before = server.seen.length;
    await panel.getByRole('button', { name: K.start }).press('Enter');
    await expect(panel.getByText(K.missing(2, [second.handle, seventh.handle]))).toBeVisible();
    await expect(panel.getByText(STRINGS.catalog.incomplete)).toBeVisible();
    const again = panel.getByRole('button', { name: K.again });
    await expect(again).toBeEnabled();
    await expect(again).toBeFocused();
    const asked = () => server.seen.slice(before).filter(({ path }) => !isPicture(path));
    expect(asked().map(({ path }) => path)).toEqual(['/sitemap.xml', '/sitemap_products_1.xml']);
    for (const seen of asked())
      expect(seen).toMatchObject({ cookie: undefined, referer: undefined });
    expect(await violations(panel)).toEqual([]);

    before = server.seen.length;
    await panel.getByRole('button', { name: K.read(2) }).press('Enter');
    await expect(panel.getByText(K.complete)).toBeVisible();
    await expect(panel.getByText(K.added(1))).toBeVisible();
    await expect(panel.getByText(K.gone(1))).toBeVisible();
    await expect(panel.getByText(STRINGS.catalog.count(total - 1, total))).toBeVisible();
    // Its button is gone: the keyboard goes on from the one that is left.
    await expect(panel.getByRole('button', { name: K.read(2) })).toHaveCount(0);
    await expect(again).toBeEnabled();
    await expect(again).toBeFocused();
    expect(asked().map(({ path }) => path)).toEqual([
      '/cart.js',
      `/products/${second.handle}.js`,
      `/products/${seventh.handle}.js`,
    ]);
    for (const seen of asked())
      expect(seen).toMatchObject({ cookie: undefined, referer: undefined });
    // The list has it without being opened again.
    await expect(row).toBeVisible();
  } finally {
    server.listProducts(null);
  }
});

/** Opens the hidden store, loads its product list, and waits for the empty answer (R204). */
async function emptyList(
  context: Parameters<typeof openTab>[0],
  extensionId: string,
  panel: Page,
  url: string,
): Promise<void> {
  const page = await openTab(context, url);
  await page.evaluate(() => {
    document.cookie = 'cart=shopper-cart; path=/';
  });
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.emptyButReported(HIDDEN_COUNT))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.fallback.why)).toBeVisible();
}

test('[F5] an empty product list beside a count offers the Storefront API, which loads every product', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.hidden, '/store.html'));
  await emptyList(context, extensionId, panel, url);
  const before = server.seen.length;

  await panel.getByRole('button', { name: STRINGS.catalog.fallback.graphql }).click();
  await expect(
    panel.getByText(`${STRINGS.jobs.catalogGraphql} — ${STRINGS.jobs.state.completed}`),
  ).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.count(HIDDEN_COUNT, HIDDEN_COUNT))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  // The currency the API's own prices carry (§6.3).
  await expect(panel.getByText(STRINGS.catalog.currency('CAD'))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.source['storefront-graphql'])).toBeVisible();
  // Weights in part grams are left blank, and said so on their own line (P1, §6.2).
  await expect(panel.getByText(STRINGS.catalog.weightsNotGrams(HIDDEN_COUNT))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.warnings(HIDDEN_COUNT))).toHaveCount(0);

  // 10 products, then 20, then 30: three POSTs, without cookies or referrer (P9).
  const asked = server.seen.slice(before);
  expect(asked.map((seen) => seen.path)).toEqual(
    Array(3).fill(`/api/${STOREFRONT_API_VERSION}/graphql.json`),
  );
  for (const seen of asked) expect(seen).toMatchObject({ cookie: undefined, referer: undefined });
});

test('[F5] the sitemap way asks before going past 50 requests, and Continue loads every product', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.hidden, '/store.html'));
  await emptyList(context, extensionId, panel, url);
  const before = server.seen.length;

  await panel.getByRole('button', { name: STRINGS.catalog.fallback.sitemap }).click();
  await expect(panel.getByText(STRINGS.jobs.reason['needs-approval'])).toBeVisible();
  // The exact count, from the sitemap: one request per product (F5-FB, the fallback cost rule).
  await expect(
    panel.getByText(STRINGS.catalog.ask.products(HIDDEN_COUNT, null).replace(/\.$/, '')),
  ).toBeVisible();
  expect(server.seen.slice(before).map((seen) => seen.path)).toEqual([
    '/cart.js',
    '/sitemap.xml',
    '/sitemap_products_1.xml',
  ]);

  await panel.locator('.jobs').getByRole('button', { name: STRINGS.catalog.ask.continue }).click();
  await expect(
    panel.getByText(`${STRINGS.jobs.catalogSitemap} — ${STRINGS.jobs.state.completed}`),
  ).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.count(HIDDEN_COUNT, HIDDEN_COUNT))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.listed(HIDDEN_COUNT))).toBeVisible();
  await expect(panel.getByText(STRINGS.catalog.currency('PKR'))).toBeVisible();
  const asked = server.seen.slice(before);
  expect(
    asked.filter((seen) => seen.path.endsWith('.js') && seen.path !== '/cart.js'),
  ).toHaveLength(HIDDEN_COUNT);
  for (const seen of asked) expect(seen).toMatchObject({ cookie: undefined, referer: undefined });
});
