// The saved stores in the real extension (SRS F13; docs/DESIGN.md §7.2, §7.4): what is kept of each,
// the space it takes, pins, the offer to delete older product lists, and deleting one load or one
// store — from any place it is shown, with the keyboard, and with the disk nearly full; and what
// changed in a store between two visits.
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { violations } from './axe';
import { clickIcon, heading, openTab, stored, test, unique, showSection } from './page-fixture';
import { FIXTURE_PRODUCTS, STORES, type PageServer } from './server';

const H = STRINGS.history;
const TOTAL = FIXTURE_PRODUCTS.length;

const history = (panel: Page) => panel.locator('details.history');
const catalog = (panel: Page) =>
  panel.getByRole('region', { name: STRINGS.catalog.heading, exact: true });
/** One store's entry in the list. */
const entry = (panel: Page, host: string) =>
  history(panel).locator('details.saved-store').filter({ hasText: host });
const openHistory = (panel: Page) =>
  history(panel).locator('summary', { hasText: H.heading }).click();
const rows = async (panel: Page, table: string): Promise<Record<string, unknown>[]> =>
  (await stored(panel, table, null)) as Record<string, unknown>[];
/** What a store is kept under: its host as the browser shows it, here with the test server's port. */
const keyOf = (server: PageServer, host: string): string => new URL(server.url(host, '/')).host;
const used = /^Saved data: about \d+ KB\.$/;

async function visit(
  context: BrowserContext,
  extensionId: string,
  panel: Page,
  server: PageServer,
  host: string,
): Promise<void> {
  const url = unique(server.url(host, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();
}

/** Loads the product list, and waits until the `nth` load of all is saved. */
async function load(panel: Page, nth: number): Promise<void> {
  await showSection(panel, 'products');
  await catalog(panel).getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect
    .poll(
      async () =>
        (await rows(panel, 'snapshots')).filter(
          ({ kind, status }) => kind === 'catalog' && status === 'complete',
        ).length,
    )
    .toBe(nth);
  await expect(catalog(panel).getByText(STRINGS.catalog.complete)).toBeVisible();
}

test('[F13] [F13-acceptance] lists the saved stores with their visits, loads and size; deleting one takes all of it', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await visit(context, extensionId, panel, server, STORES.hydrogen);
  await visit(context, extensionId, panel, server, STORES.online);
  await openHistory(panel);
  await expect(history(panel).getByText(H.count(2))).toBeVisible();
  // What a load will save is said before it starts; then the open list shows it by itself.
  await showSection(panel, 'products');
  await expect(catalog(panel).getByText(/^Loading saves up to about \d+ KB/)).toBeVisible();
  await load(panel, 1);

  await expect(history(panel).getByText(used)).toBeVisible();
  await expect(history(panel).getByText(/^This disk has .+ free\.$/)).toBeVisible();
  const store = entry(panel, STORES.online);
  await expect(store.locator('summary')).toHaveText(/^Fixture Store.*about \d+ KB$/);
  await store.locator('summary').click();
  await expect(store.getByText(/^Last used /)).toBeVisible();
  // Both addresses are the same Shopify store: shown together, each with its own data.
  const hydrogen = keyOf(server, STORES.hydrogen);
  await expect(store.getByText(H.sameStore([hydrogen]))).toBeVisible();
  await expect(store.getByText(H.visitProducts(42))).toBeVisible();
  await expect(
    store.getByText(new RegExp(`^${H.load.catalog}, .+ — ${H.products(TOTAL)}, complete$`)),
  ).toBeVisible();

  const online = keyOf(server, STORES.online);
  await store.getByRole('button', { name: H.deleteStoreOne(online) }).click();
  await expect(store.getByText(H.confirmStore(online))).toBeVisible();
  await store.getByRole('button', { name: H.confirmDelete, exact: true }).click();
  await expect(history(panel).getByText(H.storeDeleted(online))).toBeVisible();
  await expect(history(panel).getByText(H.count(1))).toBeVisible();
  await expect(entry(panel, STORES.online)).toHaveCount(0);
  // The store’s own view follows: nothing is left of its load.
  await expect(catalog(panel).getByText(STRINGS.catalog.latest)).toHaveCount(0);

  for (const table of ['productRecords', 'snapshotProducts', 'jobs', 'jobItems']) {
    expect(await rows(panel, table), table).toEqual([]);
  }
  for (const table of ['stores', 'snapshots']) {
    expect(
      (await rows(panel, table)).map(({ storeKey }) => storeKey),
      table,
    ).toEqual([hydrogen]);
  }
});

test('[F13] older product lists are offered for deletion, never a pinned one; nothing goes unasked', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await visit(context, extensionId, panel, server, STORES.online);
  for (const nth of [1, 2, 3]) await load(panel, nth);
  await expect(catalog(panel).getByText(H.older(1, 5))).toHaveCount(0);
  await openHistory(panel);
  await history(panel).getByLabel(H.keepLoads).fill('1');
  // Said under the latest load too, where the user is.
  await expect(catalog(panel).getByText(H.older(2, 1))).toBeVisible();
  expect((await rows(panel, 'snapshots')).filter(({ kind }) => kind === 'catalog')).toHaveLength(3);

  const store = entry(panel, STORES.online);
  await store.locator('summary').click();
  const loads = store.locator('.saved-store__loads > li');
  await expect(loads).toHaveCount(3);
  const oldest = loads.last();
  await oldest.getByRole('button', { name: H.pinOne(H.load.catalog) }).click();
  await expect(oldest.getByText(new RegExp(`, ${H.pinned}$`))).toBeVisible();
  await expect(oldest.getByRole('button', { name: H.unpinOne(H.load.catalog) })).toBeVisible();
  await expect(catalog(panel).getByText(H.older(1, 1))).toBeVisible();

  const offer = catalog(panel).locator('.older-loads');
  await offer.getByRole('button', { name: H.deleteOlder(1) }).click();
  await expect(offer.getByText(H.confirmOlder(1))).toBeVisible();
  await offer.getByRole('button', { name: H.confirmDelete, exact: true }).click();
  await expect(offer.getByText(H.loadDeleted(1))).toBeVisible();
  await expect(loads).toHaveCount(2);
  const left = (await rows(panel, 'snapshots')).filter(({ kind }) => kind === 'catalog');
  expect(left.map(({ pinned }) => pinned).sort()).toEqual([0, 1]);
  // The products are the same in every load: they were saved once, and stay for those left (D18).
  expect(await rows(panel, 'productRecords')).toHaveLength(TOTAL);
});

test('[F13] [D60] deleting one load with the keyboard: Cancel comes first, and focus goes to the answer', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await visit(context, extensionId, panel, server, STORES.online);
  await load(panel, 1);
  await openHistory(panel);
  await expect(history(panel).getByText(used)).toBeVisible();
  const store = entry(panel, STORES.online);
  await store.locator('summary').focus();
  await panel.keyboard.press('Enter');
  const remove = store.getByRole('button', { name: H.deleteOne(H.load.catalog) });
  await remove.focus();
  await panel.keyboard.press('Enter');
  await expect(store.getByRole('button', { name: H.cancel })).toBeFocused();
  await expect(store.getByText(/^This frees about \d+ KB/)).toBeVisible();
  await panel.keyboard.press('Enter');
  await expect(remove).toBeFocused();
  expect((await rows(panel, 'snapshots')).some(({ kind }) => kind === 'catalog')).toBe(true);

  await panel.keyboard.press('Enter');
  await panel.keyboard.press('Shift+Tab');
  await expect(store.getByRole('button', { name: H.confirmDelete, exact: true })).toBeFocused();
  await panel.keyboard.press('Enter');
  const answer = history(panel).getByText(H.loadDeleted(1));
  await expect(answer).toBeFocused();
  await expect(store.getByText(H.noLoads)).toBeVisible();
  // The store stays, with its visit.
  await expect(history(panel).getByText(H.count(1))).toBeVisible();
  expect(await rows(panel, 'productRecords')).toEqual([]);
});

test('[F13] [D44] with history off, a load is listed as kept for a day, and can go at once', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await openHistory(panel);
  await panel.getByLabel(H.keep).uncheck();
  await visit(context, extensionId, panel, server, STORES.online);
  await load(panel, 1);
  await expect(history(panel).getByText(H.count(0))).toBeVisible();
  const store = entry(panel, STORES.online);
  await store.locator('summary').click();
  await expect(store.getByText(H.notListed)).toBeVisible();
  await expect(store.getByText(/ deleted after .+ unless you use it$/)).toBeVisible();
  // It goes by itself: there is nothing to pin.
  await expect(store.getByRole('button', { name: H.pin })).toHaveCount(0);
  const online = keyOf(server, STORES.online);
  await store.getByRole('button', { name: H.deleteStoreOne(online) }).click();
  await store.getByRole('button', { name: H.confirmDelete, exact: true }).click();
  await expect(history(panel).getByText(H.storeDeleted(online))).toBeVisible();
  expect(await rows(panel, 'snapshots')).toEqual([]);
});

test('[F13] a disk nearly full is said where a load starts and in History', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const session = await context.newCDPSession(panel);
  await session.send('Storage.overrideQuotaForOrigin', {
    origin: `chrome-extension://${extensionId}`,
    quotaSize: 500_000_000,
  });
  await visit(context, extensionId, panel, server, STORES.online);
  const low = /^This disk is nearly full: \d+(\.\d+)? MB free\./;
  await showSection(panel, 'products');
  await expect(catalog(panel).getByText(low)).toBeVisible();
  await openHistory(panel);
  await expect(history(panel).getByText(low)).toBeVisible();
});

test('[F13] [F4] what changed in the store since the last visit: its theme, apps and counts', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  // Each visit waits for the page's second look at its apps.
  test.slow();
  const C = H.changed;
  const withTheme = (version: string) => (page: string) =>
    page.replace(
      "locale: 'en',",
      `locale: 'en', theme: { id: 7, name: 'Spring', schema_name: 'Dawn', schema_version: '${version}' },`,
    );
  /** Opens the page and looks at it; returns once `nth` visits hold their page's whole reading. */
  const look = async (nth: number): Promise<void> => {
    const url = unique(server.url(STORES.online, '/products/with-apps'));
    await openTab(context, url);
    await clickIcon(context, extensionId, url);
    await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();
    await expect
      .poll(
        async () =>
          (await rows(panel, 'snapshots')).filter((row) => {
            const { apps } = row as { apps?: { pages?: { settled: boolean }[] } };
            return row['kind'] === 'profile' && apps?.pages?.every(({ settled }) => settled);
          }).length,
        { timeout: 20_000 },
      )
      .toBe(nth);
  };
  const news = panel.getByRole('region', { name: C.heading });
  try {
    server.rewrite(withTheme('15.0.0'));
    await look(1);
    await expect(news).toHaveCount(0);

    // The store updates its theme, and one app takes another's place.
    server.rewrite((text) =>
      withTheme('15.2.0')(text)
        .replace(/https:\/\/static\.klaviyo\.com[^"]+/, 'https://code.tidio.co/shop.js')
        .replace('window._klOnsite = [];', '')
        .replace('"published_products_count":42', '"published_products_count":45'),
    );
    await look(2);
  } finally {
    server.rewrite(null);
  }
  const lines = [
    C.theme('Dawn 15.0.0 “Spring”', 'Dawn 15.2.0 “Spring”'),
    C.fact(C.facts.productCount, '42', '45'),
    C.appGone('Klaviyo: Email Marketing & SMS'),
    C.appSeen('Tidio: AI Chatbot & Live Chat'),
  ];
  const listed = async (list: ReturnType<Page['locator']>) => (await list.allInnerTexts()).sort();
  await expect(news.getByRole('listitem')).toHaveCount(lines.length);
  expect(await listed(news.getByRole('listitem'))).toEqual([...lines].sort());
  expect(await violations(panel)).toEqual([]);

  // The same under the visit in the saved history.
  await openHistory(panel);
  const store = entry(panel, STORES.online);
  await store.locator('summary').click();
  await expect(store.getByText(C.sinceBefore)).toHaveCount(1);
  for (const line of lines) await expect(store.getByText(line)).toBeVisible();
  await expect(store.getByText(C.note)).toBeVisible();
});
