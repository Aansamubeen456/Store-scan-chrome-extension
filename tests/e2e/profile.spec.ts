// The store profile and saved profiles in the real extension (SRS F2 Output, step 4, fallback;
// F13): each value with its source, the home page read when the page's own object couldn't be,
// a revisit's saved profile shown "as of", and the history setting and delete-all.
import { expect, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { clickIcon, heading, openTab, test, unique } from './page-fixture';
import { STORES, type PageServer } from './server';

const exactly = (text: string): RegExp =>
  new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

/** The value cell of one row of the profile card. */
const value = (panel: Page, label: keyof typeof STRINGS.profile.label) =>
  panel
    .locator('.profile__row')
    .filter({ has: panel.locator('dt', { hasText: exactly(STRINGS.profile.label[label]) }) })
    .locator('dd');

/** Rows in one of the extension's database tables, read from the panel page. */
const rows = (panel: Page, table: 'stores' | 'snapshots'): Promise<number> =>
  panel.evaluate(
    (name) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('storescan');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const count = db.transaction(name).objectStore(name).count();
          count.onerror = () => reject(count.error);
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
        };
      }),
    table,
  );

const homeRequests = (server: PageServer, host: string) =>
  server.seen.filter((seen) => seen.host === host && seen.path === '/');

async function visit(page: Page, extensionId: string, url: string): Promise<void> {
  const context = page.context();
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
}

const openHistory = (panel: Page) =>
  panel.locator('summary', { hasText: exactly(STRINGS.history.heading) }).click();

test('[F2] [F2-acceptance] the profile card names the source of every value; counts are store-reported', async ({
  extensionId,
  panel,
  server,
}) => {
  const before = homeRequests(server, STORES.online).length;
  await visit(panel, extensionId, unique(server.url(STORES.online, '/store.html')));
  await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();

  const meta = STRINGS.profile.source.meta;
  const page = STRINGS.profile.source.page;
  const shown: [keyof typeof STRINGS.profile.label, string][] = [
    ['name', `Fixture Store (${meta})`],
    ['domain', `shop.test (${meta})`],
    ['myshopifyDomain', `fixture-store.myshopify.com (${meta})`],
    ['country', `PK (${meta})`],
    ['marketCountry', `US (${page})`],
    ['baseCurrency', `PKR (${meta})`],
    ['viewingCurrency', `USD (${page})`],
    ['locale', `en (${page})`],
    ['marketRoot', `/ (${page})`],
    ['productCount', `42 (${meta})`],
    ['collectionCount', `3 (${meta})`],
  ];
  for (const [label, text] of shown) await expect(value(panel, label)).toHaveText(text);
  await expect(value(panel, 'name')).toHaveAttribute('title', STRINGS.profile.sourceTitle.meta);
  await expect(value(panel, 'locale')).toHaveAttribute('title', STRINGS.profile.sourceTitle.page);
  // The page had its own Shopify object: its home page isn't asked.
  expect(homeRequests(server, STORES.online).slice(before)).toHaveLength(0);
});

test('[F2] [F2-acceptance] /meta.json 404: the profile comes from the page alone; the counts are unknown', async ({
  extensionId,
  panel,
  server,
}) => {
  const before = homeRequests(server, STORES.hydrogen).length;
  await visit(panel, extensionId, unique(server.url(STORES.hydrogen, '/store.html')));
  await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();

  const page = STRINGS.profile.source.page;
  await expect(value(panel, 'myshopifyDomain')).toHaveText(`fixture-store.myshopify.com (${page})`);
  await expect(value(panel, 'viewingCurrency')).toHaveText(`USD (${page})`);
  for (const count of ['productCount', 'collectionCount'] as const) {
    await expect(value(panel, count)).toHaveText(STRINGS.profile.unknown);
    await expect(value(panel, count)).toHaveAttribute('title', STRINGS.profile.unknownTitle);
  }
  // Only /meta.json gives these: nothing else stands in for them (P1).
  for (const row of ['name', 'domain', 'country', 'baseCurrency'] as const) {
    await expect(value(panel, row)).toHaveCount(0);
  }
  // The page had its own Shopify object: no home page request.
  expect(homeRequests(server, STORES.hydrogen).slice(before)).toHaveLength(0);
});

test('[F2] [D14] a page whose Shopify object can’t be read: the home page fills the gaps', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const before = homeRequests(server, STORES.online).length;
  const url = unique(server.url(STORES.online, '/booby-trap.html'));
  await visit(panel, extensionId, url);
  await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();

  const home = STRINGS.profile.source.home;
  await expect(value(panel, 'viewingCurrency')).toHaveText(`PKR (${home})`);
  await expect(value(panel, 'viewingCurrency')).toHaveAttribute(
    'title',
    STRINGS.profile.sourceTitle.home,
  );
  await expect(value(panel, 'marketCountry')).toHaveText(`PK (${home})`);
  // The trap page's own data property wins over the home page's copy.
  await expect(value(panel, 'locale')).toHaveText(`en (${STRINGS.profile.source.page})`);
  await expect(value(panel, 'name')).toHaveText(`Fixture Store (${STRINGS.profile.source.meta})`);
  // One request for the home page, without the shopper's cookies or a referrer (D20).
  expect(homeRequests(server, STORES.online).slice(before)).toEqual([
    { host: STORES.online, path: '/', cookie: undefined, referer: undefined },
  ]);
  const page = context.pages().find((open) => open.url() === url);
  expect(
    await page?.evaluate(() => (window as unknown as { __trapCalls: number }).__trapCalls),
  ).toBe(0);
});

test('[F2] [F13] a revisit shows the saved profile "as of" while it checks, then the fresh one', async ({
  extensionId,
  panel,
  server,
}) => {
  await visit(panel, extensionId, unique(server.url(STORES.online, '/store.html')));
  await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();
  await expect.poll(() => rows(panel, 'snapshots')).toBe(1);
  expect(await rows(panel, 'stores')).toBe(1);

  const release = server.hold(STORES.online);
  try {
    await visit(panel, extensionId, unique(server.url(STORES.online, '/store.html')));
    await expect(panel.getByText(STRINGS.checking)).toBeVisible();
    const saved = panel.getByRole('heading', { name: /^Saved profile, as of / });
    await expect(saved).toBeVisible();
    await expect(value(panel, 'name')).toHaveText(`Fixture Store (${STRINGS.profile.source.meta})`);
  } finally {
    release();
  }
  await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();
  await expect(panel.getByRole('heading', { name: /^Saved profile, as of / })).toHaveCount(0);
  // The same profile again: the saved one is marked seen, not copied.
  await panel.waitForTimeout(500);
  expect(await rows(panel, 'snapshots')).toBe(1);
  expect(await rows(panel, 'stores')).toBe(1);
});

test('[F13] with history off, a visit reads and saves nothing', async ({
  extensionId,
  panel,
  server,
}) => {
  await openHistory(panel);
  const keep = panel.getByLabel(STRINGS.history.keep);
  await expect(keep).toBeChecked();
  await keep.uncheck();
  await expect(panel.getByText(STRINGS.history.off)).toBeVisible();

  await visit(panel, extensionId, unique(server.url(STORES.online, '/store.html')));
  await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();
  await panel.waitForTimeout(500);
  expect(await rows(panel, 'snapshots')).toBe(0);
  expect(await rows(panel, 'stores')).toBe(0);
});

test('[F13] delete all history asks first, then removes every store and profile', async ({
  extensionId,
  panel,
  server,
}) => {
  await visit(panel, extensionId, unique(server.url(STORES.online, '/store.html')));
  await expect.poll(() => rows(panel, 'snapshots')).toBe(1);

  await openHistory(panel);
  await expect(panel.getByText(STRINGS.history.count(1))).toBeVisible();
  await expect(panel.getByText(STRINGS.history.uninstall)).toBeVisible();
  const deleteAll = panel.getByRole('button', { name: STRINGS.history.delete });

  await deleteAll.click();
  await expect(panel.getByText(STRINGS.history.confirm)).toBeVisible();
  await panel.getByRole('button', { name: STRINGS.history.cancel }).click();
  expect(await rows(panel, 'snapshots')).toBe(1);

  await deleteAll.click();
  await panel.getByRole('button', { name: STRINGS.history.confirmDelete, exact: true }).click();
  await expect(panel.getByText(STRINGS.history.deleted)).toBeVisible();
  await expect(panel.getByText(STRINGS.history.count(0))).toBeVisible();
  expect(await rows(panel, 'snapshots')).toBe(0);
  expect(await rows(panel, 'stores')).toBe(0);
});
