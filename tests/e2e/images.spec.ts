// Saving product images in the real extension (SRS F9, F11; docs/DESIGN.md §9): the dialog, real
// requests through the panel, the built ZIP worker, and ZIPs Chrome really saved, read back from
// the disk.
import { TextWriter, Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { parse } from 'csv-parse/sync';
import { STRINGS } from '../../src/shared/strings';
import {
  clickIcon,
  heading,
  noteNames,
  openTab,
  savedBytes,
  test,
  unique,
  showSection,
} from './page-fixture';
import { FIXTURE_PRODUCTS, IMAGES, PNG, STORES, type PageServer } from './server';

const I = STRINGS.images;
const TOTAL = FIXTURE_PRODUCTS.length;

async function openStore(
  context: BrowserContext,
  extensionId: string,
  panel: Page,
  server: PageServer,
): Promise<void> {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
}

const rowsOf = (csv: string): Record<string, string>[] =>
  parse(csv, { bom: true, columns: true }) as Record<string, string>[];

async function readZip(bytes: Uint8Array | undefined) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes ?? new Uint8Array()));
  const files = new Map<string, Uint8Array>();
  let rows: Record<string, string>[] = [];
  for (const entry of await reader.getEntries()) {
    if (entry.directory) continue;
    if (entry.filename === 'manifest.csv') {
      rows = rowsOf(await entry.getData(new TextWriter()));
    } else files.set(entry.filename, await entry.getData(new Uint8ArrayWriter()));
  }
  await reader.close();
  return { files, rows };
}

const ended = (panel: Page, how: 'completed' | 'completed_with_gaps') =>
  // "Finished" is also how "Finished with gaps" begins.
  panel.getByText(new RegExp(`${STRINGS.jobs.images} — ${STRINGS.jobs.state[how]}(?! with)`));

test('[F9] [F11] [D85] saves the images of every product as a ZIP, with its list and a report', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  await openStore(context, extensionId, panel, server);
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();

  const list = panel.locator('.browse');
  await list.getByRole('button', { name: I.open, exact: true }).click();
  const dialog = list.getByRole('region', { name: I.heading });
  // Four products have one image each; the fourth's is on another site (F11), and left out here.
  await expect(dialog.getByText(I.count(4))).toBeVisible();
  await expect(dialog.getByText(I.without(TOTAL - 4))).toBeVisible();
  await dialog.getByLabel(I.otherSites.leaveOut).check();
  await expect(dialog.getByText(I.count(3))).toBeVisible();
  await expect(dialog.getByText(I.imagesOnly)).toBeVisible();
  await expect(dialog.getByText(I.example('fixture-product-1/fixture-1.jpg'))).toBeVisible();
  const before = server.seen.length;
  await dialog.getByRole('button', { name: I.start, exact: true }).click();
  await expect(ended(panel, 'completed_with_gaps')).toBeVisible();
  await expect(panel.getByText(I.jobReasons['finished-with-gaps'])).toBeVisible();

  const [zipName = '', reportName] = await names();
  expect(zipName).toMatch(
    /^StoreScan\/[a-z0-9.-]+\/\d{4}-\d\d-\d\d_\d{4}_images-all\/[a-z0-9.-]+_images-all_[\d-]+\.zip$/,
  );
  expect(reportName).toBe(zipName.replace('.zip', '_report.txt'));
  // The job names both files. (Playwright saves them under names of its own.)
  await expect(panel.getByText(I.saved(''))).toHaveCount(2);

  const [zip, report] = await savedBytes(panel);
  const { files, rows } = await readZip(zip);
  expect([...files.keys()].toSorted()).toEqual([
    'fixture-product-1/fixture-1.png',
    'fixture-product-2/no-cors.png',
    'fixture-product-3/fetch-only.png',
  ]);
  for (const bytes of files.values()) expect(Buffer.from(bytes)).toEqual(Buffer.from(PNG));
  expect(rows.map((row) => row['Status'])).toEqual(['saved', 'saved', 'saved', 'skipped']);
  expect(rows[3]?.['Original URL']).toBe(IMAGES.elsewhere);
  const text = new TextDecoder().decode(report);
  expect(text).toContain('Images saved: 3\n');
  expect(text).toContain('fixture-product-4, image 1: on another site');

  // Each asked for once, without the shopper's cookie or our address; the other site not at all.
  const asked = server.seen.slice(before).filter(({ path }) => path.endsWith('.png'));
  expect(asked.map(({ path }) => path).toSorted()).toEqual(
    [IMAGES.cors, IMAGES.fetchOnly, IMAGES.noCors].toSorted(),
  );
  for (const { cookie, referer } of asked)
    expect([cookie, referer]).toEqual([undefined, undefined]);
});

test('[F11] [D9] [D24] converts to the type asked for, in the built extension’s own worker', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  await openStore(context, extensionId, panel, server);
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  const list = panel.locator('.browse');
  await list.getByRole('button', { name: 'Fixture product 1', exact: true }).click();
  await list.getByRole('button', { name: I.openProduct }).click();
  const dialog = list.getByRole('region', { name: I.heading });
  // Nothing about converting until it is asked for.
  await expect(dialog.getByLabel(I.maxSide)).toHaveValue('');
  await expect(dialog.getByLabel(I.quality)).toHaveCount(0);
  await expect(dialog.getByText(I.detailsLost)).toHaveCount(0);
  await dialog.getByLabel(I.saveAs).selectOption({ label: I.formats.jpeg });
  await expect(dialog.getByText(I.backgroundHint)).toBeVisible();
  await expect(dialog.getByText(I.detailsLost)).toBeVisible();
  await dialog.getByLabel(I.background).fill('#ffcc00');
  // Held to its range, and shown so when the field is left.
  const quality = dialog.getByLabel(I.quality);
  await quality.fill('20');
  await quality.blur();
  await expect(quality).toHaveValue('50');
  await dialog.getByLabel(I.maxSide).fill('800');
  await expect(dialog.getByText(I.example('fixture-product-1/fixture-1.jpg'))).toBeVisible();
  // One image: a file of its own (F11).
  await expect(dialog.getByText(I.single)).toBeVisible();
  await dialog.getByRole('button', { name: I.startSingles, exact: true }).click();
  await expect(ended(panel, 'completed')).toBeVisible();
  expect((await names())[0]).toMatch(/\/fixture-product-1\/fixture-1\.jpg$/);
  const [image, csv, report] = await savedBytes(panel);
  expect([...(image ?? [])].slice(0, 3)).toEqual([0xff, 0xd8, 0xff]);
  const rows = rowsOf(new TextDecoder().decode(csv));
  expect(rows[0]).toMatchObject({
    'File type': 'jpeg',
    Note: expect.stringMatching(/^converted from PNG/),
  });
  const text = new TextDecoder().decode(report);
  expect(text).toContain('Images converted or made smaller: 1\n');
  expect(text).toContain('files written here: 50%.');
  expect(text).toContain('#ffcc00');
});

test('[F9] one product’s images, named from a template, and once for the same picture', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  await openStore(context, extensionId, panel, server);
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  const list = panel.locator('.browse');
  await list.getByRole('button', { name: 'Fixture product 1', exact: true }).click();
  await list.getByRole('button', { name: I.openProduct }).click();
  const dialog = list.getByRole('region', { name: I.heading });
  await expect(dialog.getByText(I.count(1))).toBeVisible();
  await dialog.getByLabel(I.names).selectOption({ label: I.nameRules.template });
  await dialog.getByLabel(I.template, { exact: true }).fill('{title} {position}');
  await dialog.getByLabel(/^Folders/).selectOption({ label: I.folderNames.flat });
  await expect(dialog.getByText(I.example('Fixture product 1 01.jpg'))).toBeVisible();
  await dialog.getByLabel(I.addManifest).uncheck();
  await dialog.getByRole('button', { name: I.startSingles, exact: true }).click();
  await expect(ended(panel, 'completed')).toBeVisible();
  // The image and the report: no list, as asked.
  const [image = '', report = '', ...more] = await names();
  expect(more).toEqual([]);
  expect(image).toMatch(/_images-fixture-product-1\/Fixture product 1 01\.png$/);
  expect(report).toMatch(/_report\.txt$/);
  expect(Buffer.from((await savedBytes(panel))[0] ?? [])).toEqual(Buffer.from(PNG));
});

test('[F9] the Shopify export offers its products’ images, and a collection has its own', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  await openStore(context, extensionId, panel, server);
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  const list = panel.locator('.browse');
  await list.getByRole('searchbox', { name: STRINGS.browse.search }).fill('Fixture product 2');
  await list.getByRole('button', { name: STRINGS.export.open }).click();
  const exporting = list.getByRole('region', { name: STRINGS.export.heading });
  await exporting.getByLabel(STRINGS.export.formats['shopify-csv']).check();
  await exporting.getByRole('button', { name: I.openFromExport }).click();
  const dialog = list.getByRole('region', { name: I.heading });
  await expect(dialog.getByRole('radio').nth(1)).toBeChecked();
  await expect(dialog.getByText(I.count(1))).toBeVisible();
  // The keyboard goes where the click pointed.
  await expect(list.getByRole('button', { name: I.open, exact: true })).toBeFocused();

  const collections = panel.getByRole('region', { name: STRINGS.collections.heading });
  await showSection(panel, 'collections');
  await collections.getByRole('button', { name: STRINGS.collections.load }).click();
  await collections.getByRole('button', { name: STRINGS.collections.loadOne('Shirts') }).click();
  await expect(collections.getByText(STRINGS.collections.loaded(5, true))).toBeVisible();
  await collections.getByRole('button', { name: I.openCollection('Shirts') }).click();
  const ofShirts = collections.getByRole('region', { name: I.heading });
  await ofShirts.getByLabel(I.otherSites.leaveOut).check();
  await ofShirts.getByRole('button', { name: I.start, exact: true }).click();
  // Listed with the collections, not with the product list.
  await expect(ended(collections as unknown as Page, 'completed_with_gaps')).toBeVisible();
  expect((await names())[0]).toContain('_images-collection-shirts_');
});
