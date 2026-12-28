// The collections in the real extension (SRS F6; docs/DESIGN.md §6.1, §6.4, §12.3): a click, then
// "Load the collection list" — `collections.json` until a short page — then one collection's
// products in its own order, all without cookies or referrer (P9).
import { expect } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { clickIcon, heading, openTab, test, unique, showSection } from './page-fixture';
import { FIXTURE_COLLECTIONS, STORES } from './server';

test('[F6] lists the collections, finds one, and loads its products in its own order', async ({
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
  const section = panel.getByRole('region', { name: STRINGS.collections.heading });
  const before = server.seen.length;

  await showSection(panel, 'collections');
  await section.getByRole('button', { name: STRINGS.collections.load }).click();
  const total = FIXTURE_COLLECTIONS.length;
  await expect(section.getByText(STRINGS.collections.count(total, total))).toBeVisible();
  await expect(section.getByText(STRINGS.catalog.complete)).toBeVisible();
  await expect(
    section.getByText(`${STRINGS.jobs.collectionsList} — ${STRINGS.jobs.state.completed}`),
  ).toBeVisible();
  await expect(section.getByText(STRINGS.collections.shown(total, total))).toBeVisible();
  // The store's own count, shown as a hint only (F6 step 1).
  await expect(section.getByText(STRINGS.collections.storeSays(42))).toBeVisible();
  // A listed `all` is labelled as the whole catalog, once (SRS R274).
  await expect(section.getByText(STRINGS.collections.allIsCatalog)).toHaveCount(1);

  await section.getByRole('searchbox', { name: STRINGS.collections.filter }).fill('shir');
  await expect(section.getByText(STRINGS.collections.shown(1, 1))).toBeVisible();
  await section.getByRole('button', { name: STRINGS.collections.loadOne('Shirts') }).click();
  await expect(section.getByText(STRINGS.collections.loaded(5, true))).toBeVisible();
  await expect(
    section.getByText(`${STRINGS.jobs.collection('Shirts')} — ${STRINGS.jobs.state.completed}`),
  ).toBeVisible();

  expect(server.seen.slice(before)).toEqual([
    { host: STORES.online, path: '/collections.json', cookie: undefined, referer: undefined },
    { host: STORES.online, path: '/cart.js', cookie: undefined, referer: undefined },
    {
      host: STORES.online,
      path: '/collections/shirts/products.json',
      cookie: undefined,
      referer: undefined,
    },
  ]);
  // The product list's own section shows no collection load as its latest (F13).
  await expect(panel.locator('.catalog__latest')).toHaveCount(0);
});

test('[F6] a collection the store doesn’t publish says so, and saves nothing', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  const section = panel.getByRole('region', { name: STRINGS.collections.heading });
  await showSection(panel, 'collections');
  await section.getByRole('button', { name: STRINGS.collections.load }).click();
  await expect(section.getByText(STRINGS.catalog.complete)).toBeVisible();

  // The list was read, then the store stopped publishing a collection.
  server.hideCollection('gifts');
  await section.getByRole('button', { name: STRINGS.collections.loadOne('Gifts') }).click();
  await expect(section.getByText(STRINGS.jobs.reason['collection-not-published'])).toBeVisible();
  await expect(
    section.getByText(`${STRINGS.jobs.collection('Gifts')} — ${STRINGS.jobs.state.failed}`),
  ).toBeVisible();
  await expect(section.getByText(STRINGS.collections.loaded(0, true))).toHaveCount(0);
});
