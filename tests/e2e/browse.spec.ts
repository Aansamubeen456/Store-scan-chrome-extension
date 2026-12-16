// The product list in the real extension (SRS F7): search, filters, sort, a product's details and
// the selection, over a loaded catalog; the partial-results banner over a load still running.
import { expect, type Page, type Request } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { clickIcon, heading, openTab, test, unique } from './page-fixture';
import { FIXTURE_PRODUCTS, STORES } from './server';

const B = STRINGS.browse;
const TOTAL = FIXTURE_PRODUCTS.length;

/** Opens the fixture store, loads its product list, and returns the list's part of the panel. */
async function loaded(
  context: Parameters<typeof openTab>[0],
  extensionId: string,
  panel: Page,
  url: string,
) {
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  const list = panel.locator('.browse');
  await expect(list.getByText(B.shown(TOTAL, TOTAL), { exact: false })).toBeVisible();
  return list;
}

const rowTitles = (list: ReturnType<Page['locator']>) =>
  list.locator('.browse__open').allInnerTexts();

test('[F7] search, filters and sort combine; a product opens with its variants and plain-text description', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  const list = await loaded(context, extensionId, panel, url);
  const search = list.getByRole('searchbox', { name: B.search });

  // Accents and capitals don't matter.
  await search.fill('CAFE');
  await expect(list.getByText(B.shown(1, TOTAL), { exact: false })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Café shirt' })).toBeVisible();
  await search.fill('');

  // Two filters at once (AND): Kasur Looms, on sale.
  await list.locator('summary', { hasText: B.filters(0) }).click();
  await list.getByLabel(B.vendor).selectOption({ label: 'Kasur Looms (14)' });
  await list.getByLabel(B.onSale).check();
  await expect(list.locator('summary', { hasText: B.filters(2) })).toBeVisible();
  await expect(list.getByText(B.shown(4, TOTAL), { exact: false })).toBeVisible();
  await list.getByLabel(B.sort).selectOption({ label: B.sorts['price-high'] });
  expect(await rowTitles(list)).toEqual([
    'Fixture product 41',
    'Fixture product 29',
    'Fixture product 17',
    'Fixture product 5',
  ]);
  // Every price carries its currency; the sale shows its discount.
  await expect(
    list.getByText(`PKR 1400.00 · ${B.availabilityOf.available} · ${B.discount(26)} · Kasur Looms`),
  ).toBeVisible();

  // Select what is shown; the selection outlives the filters.
  await list.getByRole('button', { name: B.selectShown(4) }).click();
  await expect(list.getByText(B.selected(4))).toBeVisible();
  await list.getByRole('button', { name: B.clearFilters }).click();
  await list.getByLabel(B.sort).selectOption({ label: B.sorts.store });
  await expect(list.getByText(B.shown(TOTAL, TOTAL), { exact: false })).toBeVisible();
  await expect(list.getByText(B.selected(4))).toBeVisible();
  await expect(
    list.getByRole('checkbox', { name: B.select('Fixture product 1'), exact: true }),
  ).not.toBeChecked();

  // A product's details: nothing the description names is fetched.
  const asked: string[] = [];
  const onRequest = (request: Request) => asked.push(request.url());
  panel.on('request', onRequest);
  await search.fill('café');
  await list.getByRole('button', { name: 'Café shirt' }).click();
  const detail = panel.getByRole('article', { name: 'Café shirt' });
  await expect(detail.getByRole('heading', { name: 'Café shirt' })).toBeVisible();
  await expect(detail.getByText(B.detail.handle('fixture-product-6'))).toBeVisible();
  const cells = detail.getByRole('row').nth(1).getByRole('cell');
  await expect(cells).toHaveText(['M', 'PKR 1500.00', 'PKR 0.00', 'FX-6-M', B.detail.no]);
  await expect(detail.getByText(B.availabilityOf['not-available'])).toBeVisible();
  // Line breaks kept: toHaveText would fold them into spaces.
  expect(await detail.getByRole('region', { name: B.detail.description }).innerText()).toBe(
    'Made up for tests.\nLawn\nCotton',
  );
  panel.off('request', onRequest);
  expect(asked.filter((address) => address.includes('tracker.test'))).toEqual([]);
  expect(await panel.locator('body').innerText()).not.toMatch(/in stock/i);

  // Back to the list as it was, with the focus on the product just closed.
  await detail.getByRole('button', { name: B.detail.back }).click();
  await expect(list.getByRole('searchbox', { name: B.search })).toHaveValue('café');
  await expect(list.getByText(B.shown(1, TOTAL), { exact: false })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Café shirt' })).toBeFocused();
  expect(await panel.locator('body').innerText()).not.toMatch(/in stock/i);
});

test('[F7] [D76] the list stays as it was after switching to another tab and back', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  const list = await loaded(context, extensionId, panel, url);
  const store = context.pages().find((page) => page.url() === url);
  if (store === undefined) throw new Error('store tab not found');
  await list.getByRole('searchbox', { name: B.search }).fill('kasur');
  await list.getByLabel(B.sort).selectOption({ label: B.sorts['price-high'] });
  await expect(list.getByText(B.shown(14, TOTAL), { exact: false })).toBeVisible();

  const other = await context.newPage();
  await other.bringToFront();
  await expect(panel.locator('.browse')).toHaveCount(0);
  await other.close();
  await store.bringToFront();
  const again = panel.locator('.browse');
  await expect(again.getByText(B.shown(14, TOTAL), { exact: false })).toBeVisible();
  await expect(again.getByRole('searchbox', { name: B.search })).toHaveValue('kasur');
  await expect(again.getByLabel(B.sort)).toHaveValue('price-high');
});

test('[F7] [D76] the selection survives a rescan of the same store', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  const list = await loaded(context, extensionId, panel, url);
  await list.getByRole('checkbox', { name: B.select('Fixture product 2') }).check();
  await expect(list.getByText(B.selected(1))).toBeVisible();

  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.locator('.jobs > li')).toHaveCount(2);
  await expect(panel.getByRole('button', { name: STRINGS.catalog.load })).toBeEnabled();
  const again = panel.locator('.browse');
  await expect(again.getByText(B.shown(TOTAL, TOTAL), { exact: false })).toBeVisible();
  await expect(again.getByText(B.selected(1))).toBeVisible();
  await expect(again.getByRole('checkbox', { name: B.select('Fixture product 2') })).toBeChecked();
});

test('[F7] a load still running shows what it covers so far, and "no match" never means the store has none', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  const { origin, host: storeKey } = new URL(url);
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  // Two of the store's 42 products saved by a load that hasn't finished.
  await panel.evaluate(
    async ({ origin, storeKey, products }) => {
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const open = indexedDB.open('storescan');
        open.onsuccess = () => done(open.result);
        open.onerror = () => fail(open.error);
      });
      const now = Date.now();
      await new Promise<void>((done, fail) => {
        const tx = db.transaction(['snapshots', 'productRecords', 'snapshotProducts'], 'readwrite');
        tx.objectStore('snapshots').put({
          id: 'running-load',
          storeKey,
          kind: 'catalog',
          origin,
          market: '/',
          currency: 'PKR',
          currencyConfirmed: true,
          requestMode: 'public',
          source: ['products.json'],
          jobId: 'running-job',
          extensionVersion: '0.0.1',
          startedAt: now - 1_000,
          finishedAt: now,
          status: 'in-progress',
          pinned: 0,
          report: {
            reported: 42,
            received: 2,
            pagesRead: 1,
            failedPages: [],
            duplicates: 0,
            variantsMayBeCut: [],
            warnings: {},
            stop: null,
            emptyButReported: false,
          },
        });
        products.forEach((product, i) => {
          tx.objectStore('productRecords').put({ hash: `v1:seeded-${i}`, product });
          tx.objectStore('snapshotProducts').put({
            snapshotId: 'running-load',
            productId: product.id,
            hash: `v1:seeded-${i}`,
            fetchIndex: i,
            page: 1,
            source: 'products.json',
            fetchedAt: now,
          });
        });
        tx.oncomplete = () => done();
        tx.onerror = () => fail(tx.error);
      });
      db.close();
    },
    {
      origin,
      storeKey,
      products: [1, 2].map((n) => ({
        id: String(7_000_000_000_000 + n),
        handle: `fixture-product-${n}`,
        title: `Fixture product ${n}`,
        tags: [],
        options: [],
        variants: [{ id: String(n), options: ['M'], price: '1000.00', available: true }],
        images: [],
      })),
    },
  );
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  const list = panel.locator('.browse');
  await expect(list.getByText(B.partial(2, 42))).toBeVisible();
  await expect(list.getByText(B.shown(2, 2), { exact: false })).toBeVisible();
  await list.getByRole('searchbox', { name: B.search }).fill('nothing like this');
  await expect(list.getByText(B.noMatchYet)).toBeVisible();
  await expect(list.getByText(B.noMatch, { exact: true })).toHaveCount(0);
});
