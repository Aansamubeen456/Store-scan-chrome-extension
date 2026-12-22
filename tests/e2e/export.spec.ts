// Exports in the real extension (SRS F8, F11; docs/DESIGN.md §8.1, §9.6): the dialog, the built
// worker, and files Chrome really saved, read back from the disk.
import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { parse } from 'csv-parse/sync';
import { STRINGS } from '../../src/shared/strings';
import { clickIcon, heading, openTab, test, unique } from './page-fixture';
import { FIXTURE_PRODUCTS, STORES } from './server';

const E = STRINGS.export;
const TOTAL = FIXTURE_PRODUCTS.length;

/**
 * Notes the names our code asks Chrome for: Playwright saves every download under a name of its
 * own, in a folder of its own, so the names on disk aren't Chrome's.
 */
async function noteNames(panel: Page): Promise<() => Promise<string[]>> {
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

/** The saved files' contents, oldest first. */
async function savedFiles(panel: Page): Promise<string[]> {
  const paths = await panel.evaluate(async () =>
    (await chrome.downloads.search({ orderBy: ['startTime'], state: 'complete' })).map(
      (item) => item.filename,
    ),
  );
  return Promise.all(paths.map((path) => readFile(path, 'utf8')));
}

test('[F8] exports the products shown, in their order, as a CSV with its report, then JSON', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();

  const list = panel.locator('.browse');
  await list.getByRole('searchbox', { name: STRINGS.browse.search }).fill('Fixture product 1');
  await list
    .getByLabel(STRINGS.browse.sort)
    .selectOption({ label: STRINGS.browse.sorts['price-high'] });
  const shown = await list.locator('.browse__open').allInnerTexts();
  expect(shown.length).toBeGreaterThan(1);
  expect(shown.length).toBeLessThan(TOTAL);

  await list.getByRole('button', { name: E.open }).click();
  const dialog = list.getByRole('region', { name: E.heading });
  await expect(dialog.getByLabel(E.scopes.filtered(shown.length))).toBeChecked();
  await expect(dialog.getByText(E.prices('PKR'))).toBeVisible();
  // Complete, with a confirmed currency: nothing to agree to.
  await expect(dialog.getByLabel(E.anyway)).toHaveCount(0);
  const start = dialog.getByRole('button', { name: E.start, exact: true });
  await start.click();
  const done = (as: 'analysis-csv' | 'json') =>
    panel.getByText(`${STRINGS.jobs.exportAs(as)} — ${STRINGS.jobs.state.completed}`);
  await expect(done('analysis-csv')).toBeVisible();

  await dialog.getByLabel(E.scopes.all(TOTAL)).check();
  await dialog.getByLabel(E.formats.json).check();
  await start.click();
  await expect(done('json')).toBeVisible();

  const [csvName = '', csvReport, jsonName = '', jsonReport] = await names();
  expect(csvName).toMatch(
    /^StoreScan\/[a-z0-9.-]+\/\d{4}-\d\d-\d\d_\d{4}_filtered\/[a-z0-9.-]+_filtered_PKR_[\d-]+\.csv$/,
  );
  expect(csvReport).toBe(csvName.replace('.csv', '_report.txt'));
  expect(jsonName).toMatch(/_all\/[a-z0-9.-]+_all_PKR_[\d-]+\.json$/);
  expect(jsonReport).toBe(jsonName.replace('.json', '_report.txt'));

  const [csv = '', report = '', json = ''] = await savedFiles(panel);
  const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[];
  expect([...new Set(rows.map((row) => row['Title']))]).toEqual(shown);
  expect(report).toContain(`Products written: ${shown.length}\n`);
  expect(report).toContain('Currency: PKR, confirmed by the store’s cart\n');
  expect((JSON.parse(json) as { products: unknown[] }).products).toHaveLength(TOTAL);
});

test('[F8] [F6] a loaded collection exports on its own, in its own order', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  const collections = panel.getByRole('region', { name: STRINGS.collections.heading });
  await collections.getByRole('button', { name: STRINGS.collections.load }).click();
  await collections.getByRole('button', { name: STRINGS.collections.loadOne('Shirts') }).click();
  await expect(collections.getByText(STRINGS.collections.loaded(5, true))).toBeVisible();

  await collections.getByRole('button', { name: E.openCollection('Shirts') }).click();
  const dialog = collections.getByRole('region', { name: E.heading });
  await expect(dialog.getByLabel(E.scopes.collection(5))).toBeChecked();
  await dialog.getByRole('button', { name: E.start, exact: true }).click();
  await expect(
    collections.getByText(
      `${STRINGS.jobs.exportAs('analysis-csv')} — ${STRINGS.jobs.state.completed}`,
    ),
  ).toBeVisible();
  expect((await names())[0]).toContain('_collection-shirts_PKR_');
  const [csv = '', report = ''] = await savedFiles(panel);
  const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[];
  expect(new Set(rows.map((row) => row['Handle'])).size).toBe(5);
  expect(report).toContain('Collection: Shirts (shirts)\n');
});

test('[F8] [D11] the Shopify import CSV: its warnings, the import check, "Save anyway" and its report', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();

  const list = panel.locator('.browse');
  await list.getByRole('button', { name: E.open }).click();
  const dialog = list.getByRole('region', { name: E.heading });
  await expect(dialog.getByText(E.notForShopify)).toBeVisible();
  await dialog.getByLabel(E.formats['shopify-csv']).check();
  await expect(dialog.getByText(E.notForShopify)).toHaveCount(0);
  for (const line of [E.shopify.provisional, E.shopify.unchanged, E.shopify.drafts]) {
    await expect(dialog.getByText(line)).toBeVisible();
  }
  // Typed letter by letter: only a whole code is taken, and it is kept as a setting.
  const target = dialog.getByLabel(E.shopify.target);
  await target.pressSequentially('us');
  await expect(target).toHaveValue('US');
  await expect(dialog.getByText(E.shopify.otherCurrency('USD', 'PKR'))).toHaveCount(0);
  await target.pressSequentially('d');
  await expect(dialog.getByText(E.shopify.otherCurrency('USD', 'PKR'))).toBeVisible();
  await dialog.getByLabel(E.shopify.status).selectOption({ label: E.shopify.statuses.active });
  await expect(dialog.getByText(E.shopify.active)).toBeVisible();
  // Looking something up in another tab and coming back leaves the dialog as it was.
  const other = await context.newPage();
  await expect(dialog).toHaveCount(0);
  await other.close();
  await expect(dialog.getByLabel(E.formats['shopify-csv'])).toBeChecked();
  await expect(dialog.getByLabel(E.shopify.target)).toHaveValue('USD');
  await dialog.getByLabel(E.shopify.headers).selectOption({ label: E.shopify.headerSets.current });

  // The made-up store serves its pictures over http, which Shopify can't import.
  await dialog.getByRole('button', { name: E.start, exact: true }).click();
  const row = panel.locator('.jobs__row', { hasText: STRINGS.jobs.exportAs('shopify-csv') });
  const anyway = row.getByRole('button', { name: E.check.saveAnyway });
  await expect(anyway).toBeVisible();
  await expect(row.locator('.jobs__problems')).toContainText('fixture-product-1');
  expect(await savedFiles(panel)).toEqual([]);
  await anyway.click();
  await expect(row).toContainText(STRINGS.jobs.state.completed);

  const [csv = '', report = ''] = await savedFiles(panel);
  expect(csv.startsWith('Title,URL handle,')).toBe(true);
  const rows = parse(csv, { columns: true }) as Record<string, string>[];
  expect(new Set(rows.map((one) => one['URL handle'])).size).toBe(TOTAL);
  const first = rows.filter((one) => one['Title'] !== '');
  expect(first).toHaveLength(TOTAL);
  for (const one of first) {
    expect(one).toMatchObject({ Status: 'active', 'Published on online store': 'FALSE' });
  }
  expect(report).toContain('Format: Shopify import CSV, current column names, status active\n');
  expect(report).toContain('You chose “Save anyway”.');
  expect(report).toContain(E.shopify.otherCurrency('USD', 'PKR'));
});
