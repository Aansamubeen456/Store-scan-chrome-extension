// The saved history backed up and imported in the real extension (SRS F13; docs/DESIGN.md §7.5): what
// real visits and loads saved comes back exactly, with the keyboard alone, and a file that isn't a
// backup changes nothing.
import { writeFile } from 'node:fs/promises';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { violations } from './axe';
import {
  clickIcon,
  heading,
  noteNames,
  openTab,
  savedBytes,
  stored,
  test,
  unique,
  showSection,
} from './page-fixture';
import { FIXTURE_PRODUCTS, STORES, type PageServer } from './server';

const H = STRINGS.history;
const B = H.backup;
const TOTAL = FIXTURE_PRODUCTS.length;
const TABLES = [
  'stores',
  'snapshots',
  'productRecords',
  'snapshotProducts',
  'collections',
  'memberships',
] as const;

const history = (panel: Page) => panel.locator('details.history');
const catalog = (panel: Page) =>
  panel.getByRole('region', { name: STRINGS.catalog.heading, exact: true });
const backup = (panel: Page) => history(panel).getByRole('group', { name: B.heading });
const answer = (panel: Page) => backup(panel).getByRole('status');
const openHistory = (panel: Page) =>
  history(panel).locator('summary', { hasText: H.heading }).click();
const saved = async (panel: Page): Promise<Record<string, unknown[]>> =>
  Object.fromEntries(
    await Promise.all(
      TABLES.map(async (table) => [table, (await stored(panel, table, null)) as unknown[]]),
    ),
  );

async function visit(
  context: BrowserContext,
  extensionId: string,
  panel: Page,
  server: PageServer,
  path: string,
): Promise<void> {
  const url = unique(server.url(STORES.online, path));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();
}

/** Chooses this file in the file window the button opens. */
async function choose(panel: Page, path: string, press: () => Promise<void>): Promise<void> {
  const chooser = panel.waitForEvent('filechooser');
  // Playwright doesn't wait until the page catches file windows, and a key press can overtake that:
  // the window is then cancelled unseen. One round trip to the page keeps the two in order.
  await panel.evaluate(() => undefined);
  await press();
  await (await chooser).setFiles(path);
}

test('[F13] a backup brings back everything after the history was deleted', async ({
  context,
  extensionId,
  panel,
  server,
}, testInfo) => {
  test.slow();
  await visit(context, extensionId, panel, server, '/products/with-apps');
  await showSection(panel, 'products');
  await catalog(panel).getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(catalog(panel).getByText(STRINGS.catalog.complete)).toBeVisible();
  // Barcodes change three of the saved products (D78).
  const list = catalog(panel).locator('.browse');
  for (const n of [1, 2, 3]) {
    const name = STRINGS.browse.select(`Fixture product ${n}`);
    await list.getByRole('checkbox', { name, exact: true }).check();
  }
  await list.getByRole('button', { name: STRINGS.browse.enrich.selected(3) }).click();
  const collections = panel.getByRole('region', { name: STRINGS.collections.heading, exact: true });
  await expect
    .poll(async () =>
      ((await stored(panel, 'snapshots', null)) as { enrichment?: { stop: unknown } }[]).some(
        ({ enrichment }) => enrichment?.stop === 'last-product',
      ),
    )
    .toBe(true);
  const read = collections.getByRole('button', { name: STRINGS.collections.membership });
  await showSection(panel, 'collections');
  await expect(read).toBeEnabled();
  await read.click();
  // The visit is saved whole once the page was looked at twice.
  await expect
    .poll(
      async () => {
        const rows = (await stored(panel, 'snapshots', null)) as {
          membership?: { done: boolean };
          apps?: { pages: { settled: boolean }[] };
        }[];
        return [
          rows.some(({ membership }) => membership?.done),
          rows.some(({ apps }) => apps?.pages.every(({ settled }) => settled)),
        ];
      },
      { timeout: 20_000 },
    )
    .toEqual([true, true]);

  await openHistory(panel);
  const before = await saved(panel);
  expect(before['productRecords']).toHaveLength(TOTAL);
  const names = await noteNames(panel);
  /** What the store was asked for: the product list fetches its own pictures again. */
  const asked = () => server.seen.map(({ path }) => path).filter((path) => !path.endsWith('.png'));
  const requests = asked();
  await backup(panel).getByRole('button', { name: B.save }).click();
  const holds = { stores: 1, visits: 1, loads: 2 };
  // The name is Playwright's here.
  await expect(answer(panel)).toHaveText(new RegExp(`^${B.saved('\\S+')} ${B.holds(holds)}$`));
  expect((await names())[0]).toMatch(/^StoreScan\/store-scan-history_[\d-]+\.zip$/);
  const [file] = await savedBytes(panel);
  if (file === undefined) throw new Error('no backup saved');
  const path = testInfo.outputPath('backup.zip');
  await writeFile(path, file);

  await history(panel).getByRole('button', { name: H.delete }).click();
  await history(panel).getByRole('button', { name: H.confirmDelete, exact: true }).click();
  await expect(history(panel).getByText(H.deleted)).toBeVisible();
  expect((await saved(panel))['productRecords']).toEqual([]);

  const bring = backup(panel).getByRole('button', { name: B.import });
  await choose(panel, path, () => bring.click());
  await expect(answer(panel)).toHaveText(B.imported(holds));
  expect(await saved(panel)).toEqual(before);
  // Nothing of it came from the store.
  expect(asked()).toEqual(requests);
  expect(await violations(panel)).toEqual([]);
  // It is there to look at at once: in the list of stores, and in the store's own view.
  await expect(history(panel).getByText(H.count(1))).toBeVisible();
  const store = history(panel).locator('details.saved-store');
  await store.locator('summary').click();
  await expect(store.getByText(new RegExp(`^${H.load.catalog}, .+ complete$`))).toBeVisible();
  await showSection(panel, 'products');
  await expect(catalog(panel).getByText(STRINGS.catalog.latest)).toBeVisible();

  // Again: all of it is here.
  await choose(panel, path, () => bring.click());
  await expect(answer(panel)).toHaveText(`${B.nothingNew} ${B.known(3)}`);
  expect(await saved(panel)).toEqual(before);
});

test('[F13] a file that is no backup says so with the keyboard alone, and adds nothing', async ({
  context,
  extensionId,
  panel,
  server,
}, testInfo) => {
  await openHistory(panel);
  await backup(panel).getByRole('button', { name: B.save }).click();
  await expect(answer(panel)).toHaveText(B.nothing);

  await visit(context, extensionId, panel, server, '/store.html');
  await expect.poll(async () => (await saved(panel))['snapshots']?.length).toBe(1);
  const before = await saved(panel);
  const path = testInfo.outputPath('photo.zip');
  await writeFile(path, 'not a zip');
  const bring = backup(panel).getByRole('button', { name: B.import });
  await bring.focus();
  await choose(panel, path, () => panel.keyboard.press('Enter'));
  await expect(answer(panel)).toHaveText(B.notABackup);
  await expect(bring).toBeFocused();
  expect((await saved(panel))['snapshots']?.length).toBe(before['snapshots']?.length);
  expect(await violations(panel)).toEqual([]);
});
