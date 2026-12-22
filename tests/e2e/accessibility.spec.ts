// Accessibility (SRS B8; docs/DESIGN.md §13.9, D60): axe-core checks every view M1's panel can
// show against the WCAG 2.1 A and AA rules — each page state S0–S6, the store profile and theme
// (F2, F3), a loaded product list with its job and report (F5), the product browser with its
// filters open and one product's details with its picture and formatted description (F7), a
// loaded collection list, one collection and the membership run with the collection filter (F6,
// F7), the "Scan anyway" wait (F1), the
// history section with its confirm step open (F13) — and the welcome page (F0). Any violation fails the test. What axe can't check (keyboard-only
// use, visible focus, what a screen reader announces) is for `docs/qa/keyboard.md`.
import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { pageUrl } from './extension';
import { clickIcon, heading, openTab, OTHER, test, unique } from './page-fixture';
import { STORES } from './server';

const WCAG_21_A_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** axe's findings on the page as it is now, short enough to read in a failed test's output. */
async function violations(page: Page) {
  const { violations: found } = await new AxeBuilder({ page }).withTags(WCAG_21_A_AA).analyze();
  return found.map(({ id, impact, help, nodes }) => ({
    id,
    impact,
    help,
    targets: nodes.map((node) => node.target.join(' ')),
  }));
}

/** Pages that a click shows as one page state: the state's heading, and text only it shows. */
const STATES = [
  { name: 'S2, not a Shopify store', host: OTHER, path: '/plain.html', shows: STRINGS.notShopify },
  {
    name: 'S4, a headless store',
    host: STORES.hydrogen,
    path: '/headless.html',
    shows: STRINGS.storeHeadless.confirmed,
  },
  {
    name: 'S5, the store’s password page',
    host: STORES.closed,
    path: '/password',
    shows: STRINGS.storePassword,
  },
  {
    name: 'S6, a store that limits requests',
    host: STORES.limited,
    path: '/store.html',
    shows: STRINGS.storeLimited,
  },
] as const;

for (const { name, host, path, shows } of STATES) {
  test(`[D60] ${name}: no WCAG 2.1 A or AA violations`, async ({
    context,
    extensionId,
    panel,
    server,
  }) => {
    const url = unique(server.url(host, path));
    await openTab(context, url);
    await clickIcon(context, extensionId, url);
    await expect(heading(panel, shows)).toBeVisible();
    expect(await violations(panel)).toEqual([]);
  });
}

test('[D60] S1 before a click and S0 on Chrome’s own pages: no WCAG 2.1 A or AA violations', async ({
  context,
  panel,
  server,
}) => {
  await openTab(context, unique(server.url(OTHER, '/plain.html')));
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  expect(await violations(panel)).toEqual([]);

  await openTab(context, 'chrome://version');
  await expect(panel.getByText(STRINGS.restricted)).toBeVisible();
  expect(await violations(panel)).toEqual([]);
});

/** S3, the click's store with its profile and theme, with its product list loaded. */
async function loadedStore(
  context: BrowserContext,
  extensionId: string,
  panel: Page,
  url: string,
): Promise<void> {
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
}

test('[D60] S3 with its profile and theme, then a loaded product list, its filters and one product: no WCAG 2.1 A or AA violations', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();
  await expect(heading(panel, STRINGS.theme.heading)).toBeVisible();
  expect(await violations(panel)).toEqual([]);

  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  expect(await violations(panel)).toEqual([]);

  // The product list with its filters open, then one product's details (F7).
  const list = panel.locator('.browse');
  await list.locator('summary', { hasText: STRINGS.browse.filters(0) }).click();
  await list.getByLabel(STRINGS.browse.onSale).check();
  expect(await violations(panel)).toEqual([]);
  await list.getByRole('button', { name: STRINGS.browse.clearFilters }).click();
  await list.getByRole('button', { name: 'Fixture product 1', exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'Fixture product 1' })).toBeVisible();
  await expect(panel.locator('.browse__gallery img')).toHaveCount(1);
  expect(await violations(panel)).toEqual([]);
  await panel.getByRole('button', { name: STRINGS.browse.detail.formatted }).click();
  await expect(panel.locator('iframe.browse__frame')).toBeVisible();
  expect(await violations(panel)).toEqual([]);
});

test('[D60] [F8] the export dialog, its Shopify choices and an export waiting for "Save anyway": no WCAG 2.1 A or AA violations', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await loadedStore(context, extensionId, panel, unique(server.url(STORES.online, '/store.html')));
  const list = panel.locator('.browse');
  await list.getByRole('button', { name: STRINGS.export.open }).click();
  const dialog = list.getByRole('region', { name: STRINGS.export.heading });
  await expect(dialog).toBeVisible();
  expect(await violations(panel)).toEqual([]);
  // The Shopify CSV's own choices, then the problems its import check found (§8.5).
  await dialog.getByLabel(STRINGS.export.formats['shopify-csv']).check();
  await expect(dialog.getByLabel(STRINGS.export.shopify.target)).toBeVisible();
  await dialog.getByRole('button', { name: STRINGS.export.start, exact: true }).click();
  await expect(panel.getByRole('button', { name: STRINGS.export.check.saveAnyway })).toBeVisible();
  expect(await violations(panel)).toEqual([]);
});

test('[D60] S3 with collections loaded, the list filtered by one, then history with its confirm step open: no WCAG 2.1 A or AA violations', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await loadedStore(context, extensionId, panel, unique(server.url(STORES.online, '/store.html')));
  const list = panel.locator('.browse');

  // The collection list with its filter, and one collection loaded (F6).
  const collections = panel.getByRole('region', { name: STRINGS.collections.heading });
  await collections.getByRole('button', { name: STRINGS.collections.load }).click();
  await expect(collections.getByText(STRINGS.catalog.complete)).toBeVisible();
  await collections.getByRole('button', { name: STRINGS.collections.loadOne('Shirts') }).click();
  await expect(collections.getByText(STRINGS.collections.loaded(5, true))).toBeVisible();
  expect(await violations(panel)).toEqual([]);

  // Which products each collection holds, and the product list filtered by one (F6 step 4, F7).
  await collections.getByRole('button', { name: STRINGS.collections.membership }).click();
  await expect(collections.getByText(STRINGS.collections.membershipMembers(5))).toBeVisible();
  await list.locator('summary', { hasText: STRINGS.browse.filters(0) }).click();
  await list
    .getByRole('combobox', { name: STRINGS.browse.collection, exact: true })
    .selectOption({ label: 'Shirts (5)' });
  await list
    .getByLabel(STRINGS.browse.sort)
    .selectOption({ label: STRINGS.browse.sorts.collection });
  expect(await violations(panel)).toEqual([]);

  await panel.locator('summary', { hasText: STRINGS.history.heading }).click();
  await panel.getByRole('button', { name: STRINGS.history.delete }).click();
  await expect(panel.getByText(STRINGS.history.confirm)).toBeVisible();
  expect(await violations(panel)).toEqual([]);
});

test('[D60] the wait for a page still loading, with "Scan anyway": no WCAG 2.1 A or AA violations', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  test.setTimeout(60_000);
  const url = unique(server.url(STORES.online, '/slow.html'));
  // A click in the first moments after a page commits loses its access (SRS R228).
  const page = await openTab(context, url, 'domcontentloaded');
  await page.waitForTimeout(1_000);
  await clickIcon(context, extensionId, url);
  await expect(panel.getByRole('button', { name: STRINGS.scanAnyway })).toBeVisible({
    timeout: 25_000,
  });
  expect(await violations(panel)).toEqual([]);
});

test('[D60] the welcome page: no WCAG 2.1 A or AA violations', async ({ context, extensionId }) => {
  const welcome = await context.newPage();
  await welcome.goto(pageUrl(extensionId, 'welcome/index.html'));
  await expect(heading(welcome, STRINGS.welcomeTitle)).toBeVisible();
  expect(await violations(welcome)).toEqual([]);

  // The check can fail: a button with no name, planted in our own page, is found. A Chrome or
  // axe change that stopped axe running in extension pages would fail here, not pass silently.
  await welcome.evaluate(() => document.body.append(document.createElement('button')));
  expect((await violations(welcome)).map((found) => found.id)).toEqual(['button-name']);
});
