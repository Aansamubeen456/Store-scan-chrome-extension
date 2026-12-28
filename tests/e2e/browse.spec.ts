// The product list in the real extension (SRS F7): search, filters, sort, a product's details and
// the selection, over a loaded catalog; the partial-results banner over a load still running;
// thumbnails and the "Formatted" description, loaded without cookies (DESIGN §9.8, §11.3); and the
// collection filter and order from the membership run (F6 step 4, D77).
import { expect, type Page, type Request } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { clickIcon, heading, openTab, test, unique, showSection } from './page-fixture';
import { FIXTURE_PRODUCTS, IMAGES, STORES } from './server';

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
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  const list = panel.locator('.browse');
  await expect(list.getByText(B.shown(TOTAL, TOTAL), { exact: false })).toBeVisible();
  return list;
}

const rowTitles = (list: ReturnType<Page['locator']>) =>
  list.locator('.browse__open').allInnerTexts();

test('[F7] [F7-acceptance] search, filters and sort combine; a product opens with its variants and plain-text description', async ({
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

test('[F7] [F7-acceptance] [D76] the selection survives a rescan of the same store', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  const list = await loaded(context, extensionId, panel, url);
  await list.getByRole('checkbox', { name: B.select('Fixture product 2') }).check();
  await expect(list.getByText(B.selected(1))).toBeVisible();

  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.locator('.jobs > li')).toHaveCount(2);
  await expect(panel.getByRole('button', { name: STRINGS.catalog.load })).toBeEnabled();
  const again = panel.locator('.browse');
  await expect(again.getByText(B.shown(TOTAL, TOTAL), { exact: false })).toBeVisible();
  await expect(again.getByText(B.selected(1))).toBeVisible();
  await expect(again.getByRole('checkbox', { name: B.select('Fixture product 2') })).toBeChecked();
});

test('[F7] [F7-acceptance] a load still running shows what it covers so far, and "no match" never means the store has none', async ({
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
  await showSection(panel, 'products');
  await expect(list.getByText(B.partial(2, 42))).toBeVisible();
  await expect(list.getByText(B.shown(2, 2), { exact: false })).toBeVisible();
  await list.getByRole('searchbox', { name: B.search }).fill('nothing like this');
  await expect(list.getByText(B.noMatchYet)).toBeVisible();
  await expect(list.getByText(B.noMatch, { exact: true })).toHaveCount(0);
});

const rowOf = (list: ReturnType<Page['locator']>, title: string) =>
  list.locator('.browse__row', {
    has: list.page().getByRole('button', { name: title, exact: true }),
  });

test('[F7] [D20] thumbnails: the store’s pictures are read by the panel without cookies or referrer; another host’s get a placeholder', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  const page = await openTab(context, url);
  // A cookie the store set for the shopper: no picture request may carry it (P9). With the click's
  // access, Chrome sends it even for an `<img crossorigin="anonymous">` (measured 2026-12-21), so
  // the store's pictures are never an `<img>` address.
  await page.evaluate(() => {
    document.cookie = 'cart=shopper-cart; path=/';
  });
  const before = server.seen.length;
  const list = await loaded(context, extensionId, panel, url);
  const width = (img: HTMLImageElement) => img.naturalWidth;

  // With CORS headers, without, or refused to an `<img>` (as a hotlink guard would): all the same.
  for (const title of ['Fixture product 1', 'Fixture product 2', 'Fixture product 3']) {
    const thumb = rowOf(list, title).locator('img.browse__thumb');
    await expect(thumb).toHaveAttribute('src', /^blob:chrome-extension:/);
    await expect(thumb).toHaveAttribute('crossorigin', 'anonymous');
    await expect(thumb).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect.poll(() => thumb.evaluate(width)).toBe(1);
  }
  // Another host: a placeholder, and nothing asked of it.
  await expect(
    rowOf(list, 'Fixture product 4').locator('.browse__thumb[data-image="unavailable"]'),
  ).toBeVisible();
  // Products without pictures hold the place.
  await expect(rowOf(list, 'Fixture product 5').locator('img')).toHaveCount(0);

  const pictures = server.seen.slice(before).filter((seen) => seen.path.startsWith('/cdn/shop/'));
  expect(pictures.map((seen) => seen.path).sort()).toEqual(
    [IMAGES.cors, IMAGES.fetchOnly, IMAGES.noCors].sort(),
  );
  for (const seen of pictures)
    expect(seen).toMatchObject({ cookie: undefined, referer: undefined });
  expect(server.seen.slice(before).filter((seen) => seen.host === 'img.test')).toEqual([]);
});

test('[F7] [D6] "Formatted" shows the description in a frame with no permissions: the store’s image inline, an outside one blocked and never asked for', async ({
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
  const list = await loaded(context, extensionId, panel, url);
  const asked: string[] = [];
  const onRequest = (request: Request) => asked.push(request.url());
  panel.on('request', onRequest);
  const before = server.seen.length;

  await list.getByRole('searchbox', { name: B.search }).fill('café');
  await list.getByRole('button', { name: 'Café shirt' }).click();
  const detail = panel.getByRole('article', { name: 'Café shirt' });
  const formatted = detail.getByRole('button', { name: B.detail.formatted });
  await expect(formatted).toHaveAttribute('aria-pressed', 'false');
  await formatted.click();
  await expect(formatted).toHaveAttribute('aria-pressed', 'true');
  await expect(detail.getByText(B.detail.formattedNote(1))).toBeVisible();

  const frame = detail.locator('iframe.browse__frame');
  await expect(frame).toHaveAttribute('sandbox', '');
  await expect(frame).toHaveAttribute('title', B.detail.formattedFrame);
  // The store's picture, once read, is in the frame as a `data:` address.
  await expect.poll(() => frame.getAttribute('srcdoc')).toContain('src="data:image/png;base64,');
  const srcdoc = (await frame.getAttribute('srcdoc')) ?? '';
  expect(srcdoc).toContain(B.detail.externalBlocked);
  expect(srcdoc).toContain('Content-Security-Policy');
  expect(srcdoc).not.toContain('tracker.test');
  expect(srcdoc).not.toContain('<script');

  // Back to plain text, as before.
  await formatted.click();
  await expect(detail.getByRole('region', { name: B.detail.description })).toBeVisible();
  panel.off('request', onRequest);
  expect(asked.filter((address) => address.includes('tracker.test'))).toEqual([]);
  const swatch = server.seen.slice(before).filter((seen) => seen.path === IMAGES.description);
  expect(swatch).toEqual([
    { host: STORES.online, path: IMAGES.description, cookie: undefined, referer: undefined },
  ]);
});

test('[F7] [F7-acceptance] [D77] the collection filter and collection order, from reading which products each collection holds', async ({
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
  const list = await loaded(context, extensionId, panel, url);
  await list.locator('summary', { hasText: B.filters(0) }).click();
  await expect(list.getByText(B.collectionNone)).toBeVisible();

  const section = panel.getByRole('region', { name: STRINGS.collections.heading });
  const before = server.seen.length;
  await showSection(panel, 'collections');
  await section.getByRole('button', { name: STRINGS.collections.membership }).click();
  await expect(
    section.getByText(`${STRINGS.jobs.membership} — ${STRINGS.jobs.state.completed}`),
  ).toBeVisible();
  await expect(section.getByText(STRINGS.collections.membershipRead(3, 3))).toBeVisible();
  await expect(section.getByText(STRINGS.collections.membershipMembers(5))).toBeVisible();
  // The list, then each collection's products: no `/cart.js`, no cookies, no referrer (R282, P9).
  const asked = server.seen.slice(before).filter((seen) => !seen.path.startsWith('/cdn/'));
  expect(asked).toEqual(
    [
      '/collections.json',
      '/collections/shirts/products.json',
      '/collections/all/products.json',
      '/collections/gifts/products.json',
    ].map((path) => ({ host: STORES.online, path, cookie: undefined, referer: undefined })),
  );

  await showSection(panel, 'products');
  const choice = list.getByRole('combobox', { name: B.collection, exact: true });
  await choice.selectOption({ label: 'Shirts (5)' });
  await expect(list.getByText(B.shown(5, TOTAL), { exact: false })).toBeVisible();
  await expect(list.locator('summary', { hasText: B.filters(1) })).toBeVisible();
  await list.getByLabel(B.sort).selectOption({ label: B.sorts.collection });
  expect(await rowTitles(list)).toEqual([
    'Fixture product 5',
    'Fixture product 4',
    'Fixture product 3',
    'Fixture product 2',
    'Fixture product 1',
  ]);
  // With another filter (AND), then the collection cleared: its order is no longer offered.
  await list.getByLabel(B.onSale).check();
  await expect(list.getByText(B.shown(2, TOTAL), { exact: false })).toBeVisible();
  await list.getByRole('button', { name: B.clearFilters }).click();
  await expect(list.getByText(B.shown(TOTAL, TOTAL), { exact: false })).toBeVisible();
  await expect(list.getByLabel(B.sort)).toHaveValue('store');
  await expect(
    list.getByLabel(B.sort).locator('option', { hasText: B.sorts.collection }),
  ).toHaveCount(0);
});

test('[F5] [D78] barcodes and weights for the selected products: one `.js` each, without cookies; only blanks filled', async ({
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
  const list = await loaded(context, extensionId, panel, url);
  for (const title of ['Fixture product 1', 'Fixture product 2', 'Fixture product 7']) {
    await list.getByRole('checkbox', { name: B.select(title), exact: true }).check();
  }
  // Said before it starts: one request per product.
  await expect(list.getByText(B.enrich.hint(3, 1_000))).toBeVisible();
  const before = server.seen.length;
  await list.getByRole('button', { name: B.enrich.selected(3) }).click();

  const products = panel.getByRole('region', { name: STRINGS.catalog.heading });
  await expect(
    products.getByText(`${STRINGS.jobs.enrich} — ${STRINGS.jobs.state.completed_with_gaps}`),
  ).toBeVisible();
  const E = STRINGS.catalog.enrichment;
  await expect(products.getByText(/^2 of 3 chosen products read/)).toBeVisible();
  // Product 1's barcode; both weights (this list has none); product 1's stock tracker.
  await expect(products.getByText(E.filled(1, 2, 1))).toBeVisible();
  await expect(products.getByText(E.priceDiffers(1))).toBeVisible();
  await expect(products.getByText(E.notFound(1))).toBeVisible();
  // No `/cart.js`, no cookies, no referrer (P9); the list's thumbnails aren't counted here.
  expect(server.seen.slice(before).filter((seen) => !seen.path.startsWith('/cdn/'))).toEqual(
    [1, 2, 7].map((n) => ({
      host: STORES.online,
      path: `/products/fixture-product-${n}.js`,
      cookie: undefined,
      referer: undefined,
    })),
  );

  await list.getByRole('button', { name: 'Fixture product 1', exact: true }).click();
  const detail = panel.getByRole('article', { name: 'Fixture product 1' });
  await expect(detail.getByRole('columnheader', { name: B.detail.barcode })).toBeVisible();
  await expect(detail.getByRole('cell', { name: '4006381300001' })).toBeVisible();
  await expect(detail.getByText(/filled from the product’s own data on /)).toBeVisible();
  // Product 2's price is the list's, not its `.js`'s.
  await detail.getByRole('button', { name: B.detail.back }).click();
  await list.getByRole('button', { name: 'Fixture product 2', exact: true }).click();
  const second = panel.getByRole('article', { name: 'Fixture product 2' });
  await expect(second.getByRole('cell', { name: 'PKR 1100.00' })).toBeVisible();
  await expect(second.getByRole('columnheader', { name: B.detail.barcode })).toHaveCount(0);
});

test('[F5] [D78] above the setting, enrichment asks before any request; Continue reads them all', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await panel.evaluate(() => chrome.storage.local.set({ 'setting:askBeforeEnrichment': 10 }));
  const url = unique(server.url(STORES.online, '/store.html'));
  const list = await loaded(context, extensionId, panel, url);
  await expect(list.getByText(B.enrich.hint(TOTAL, 10))).toBeVisible();
  const before = server.seen.length;
  await list.getByRole('button', { name: B.enrich.shown(TOTAL) }).click();

  const products = panel.getByRole('region', { name: STRINGS.catalog.heading });
  await expect(
    products.getByText(`${STRINGS.jobs.enrich} — ${STRINGS.jobs.state.paused}`),
  ).toBeVisible();
  await expect(products.getByText(STRINGS.catalog.ask.enrichment(TOTAL, null))).toBeVisible();
  const asked = () =>
    server.seen.slice(before).filter((seen) => seen.path.startsWith('/products/')).length;
  expect(asked()).toBe(0);
  // One enrichment at a time: a paused one is continued or cancelled first.
  await expect(list.getByRole('button', { name: B.enrich.shown(TOTAL) })).toBeDisabled();

  await products.getByRole('button', { name: STRINGS.catalog.ask.continue }).click();
  await expect(
    products.getByText(`${STRINGS.jobs.enrich} — ${STRINGS.jobs.state.completed_with_gaps}`),
  ).toBeVisible();
  expect(asked()).toBe(TOTAL);
  await expect(
    products.getByText(new RegExp(`^${TOTAL - 1} of ${TOTAL} chosen products`)),
  ).toBeVisible();
});
