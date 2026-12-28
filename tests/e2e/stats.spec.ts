// The product list's statistics and the store's best-selling order in the real extension (SRS F7,
// F7b; docs/DESIGN.md §6.5): the numbers follow the filters, and the store is asked for its sorted page
// only on a press, one page at a time, without cookies.
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { violations } from './axe';
import { clickIcon, openTab, test, unique, showSection } from './page-fixture';
import { BEST_SELLING, FIXTURE_PRODUCTS, STORES, type PageServer } from './server';

const B = STRINGS.browse;
const S = B.stats;
const R = B.bestsellers;
const TOTAL = FIXTURE_PRODUCTS.length;

async function loaded(
  context: BrowserContext,
  extensionId: string,
  panel: Page,
  server: PageServer,
): Promise<{ list: ReturnType<Page['locator']>; store: Page }> {
  const url = unique(server.url(STORES.online, '/store.html'));
  const store = await openTab(context, url);
  await store.evaluate(() => {
    document.cookie = 'cart=shopper-cart; path=/';
  });
  await clickIcon(context, extensionId, url);
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  const list = panel.locator('.browse');
  await expect(list.getByText(B.shown(TOTAL, TOTAL), { exact: false })).toBeVisible();
  return { list, store };
}

const titles = (list: ReturnType<Page['locator']>) => list.locator('.browse__open').allInnerTexts();
const titleOf = (n: number): string => FIXTURE_PRODUCTS[n - 1]?.title ?? '';
const listing = (server: PageServer) =>
  server.seen.filter(({ path }) => path.startsWith('/collections/all?'));

test.afterEach(({ server }) => server.showListing('data'));

test('[F7] the statistics: of all products, then of those a filter leaves', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const { list } = await loaded(context, extensionId, panel, server);
  const asked = server.seen.length;
  const stats = list.locator('details.stats');
  const summary = stats.locator('> summary');
  await summary.focus();
  await panel.keyboard.press('Enter');
  await expect(stats.getByText(S.ofAll(TOTAL))).toBeVisible();
  const figure = (label: string) =>
    stats.locator('.stats__figures > div').filter({ has: panel.getByText(label, { exact: true }) });
  const says = async (of: Record<string, string>): Promise<void> => {
    for (const [label, value] of Object.entries(of)) {
      await expect(figure(label).locator('dd')).toHaveText(value);
    }
  };
  await says({
    [S.products]: '42',
    [S.low]: 'PKR 1000.00',
    [S.median]: 'PKR 3050.00',
    [S.high]: 'PKR 5100.00',
    [S.onSale]: '11 (26%)',
    [S.notAvailable]: '7 (17%)',
  });
  const table = (name: string) =>
    stats.getByRole('table').filter({ has: panel.getByRole('columnheader', { name }) });
  await expect(table(S.vendors).locator('tbody tr')).toHaveText([
    /^Fixture Store\s*14 \(33%\)$/,
    /^Indus Threads\s*14 \(33%\)$/,
    /^Kasur Looms\s*14 \(33%\)$/,
  ]);
  await expect(table(S.tags).locator('tbody tr')).toHaveText([
    /^fixture\s*42 \(100%\)$/,
    /^summer\s*9 \(21%\)$/,
  ]);

  // The months: a sentence and a table for everyone, the columns under a pointer.
  const said = stats.locator('.stats__say');
  await expect(said).toHaveText(S.most(S.month('Jan 2026', 4)));
  const columns = stats.locator('.stats__columns');
  await expect(columns.locator('> span')).toHaveCount(12);
  await columns.scrollIntoViewIfNeeded();
  const box = await columns.boundingBox();
  if (box === null) throw new Error('no columns');
  await panel.mouse.move(box.x + box.width - 3, box.y + 10);
  await expect(said).toHaveText(S.month('Dec 2026', 3));
  await panel.mouse.move(box.x + 3, box.y - 200);
  await expect(said).toHaveText(S.most(S.month('Jan 2026', 4)));
  await stats.getByText(S.asTable).click();
  await expect(table(S.monthHeading).locator('tbody tr')).toHaveCount(12);
  await expect(table(S.monthHeading).locator('tbody tr').first()).toHaveText(/^Dec 2026\s*3$/);
  expect(await violations(panel)).toEqual([]);

  // Three products have a variant for 5,000 or more: the numbers are theirs now. One of them counts at
  // its smaller size, for 4,800.
  await list.getByText(B.filters(0)).click();
  await list.getByLabel(B.priceMin).fill('5000');
  await expect(stats.getByText(S.ofShown(3, TOTAL))).toBeVisible();
  await says({ [S.products]: '3', [S.low]: 'PKR 4800.00', [S.median]: 'PKR 5000.00' });
  await list.getByLabel(B.priceMin).fill('9000');
  await expect(stats.getByText(S.nothing)).toBeVisible();
  // Nothing of this asked the store anything.
  expect(server.seen.slice(asked).filter(({ path }) => !path.endsWith('.png'))).toEqual([]);
});

test('[F7] [R216] the best-selling order: one page for each press, without cookies, and an order only', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const { list } = await loaded(context, extensionId, panel, server);
  const block = list.getByRole('group', { name: R.heading });
  const sort = list.getByLabel(B.sort);
  await expect(sort.locator('option', { hasText: B.sorts.bestsellers })).toHaveCount(0);
  await expect(block.getByText(R.hint)).toBeVisible();
  expect(listing(server)).toEqual([]);

  const read = block.getByRole('button', { name: R.read });
  await read.focus();
  await panel.keyboard.press('Enter');
  // Ten a page, and one that the product list doesn't have.
  await expect(block.getByRole('status')).toHaveText(R.top(11));
  await expect(block.getByText(R.notLoaded(1))).toBeVisible();
  await expect(sort).toHaveValue('bestsellers');
  const [first = 0, second = 0, third = 0] = BEST_SELLING;
  expect((await titles(list)).slice(0, 3)).toEqual([first, second, third].map(titleOf));
  const facts = list.locator('.browse__facts');
  await expect(facts.nth(0)).toContainText(R.rank(1));
  // The one that isn't loaded keeps its place.
  await expect(facts.nth(1)).toContainText(R.rank(3));

  const next = block.getByRole('button', { name: R.readNext });
  await expect(next).toBeFocused();
  await panel.keyboard.press('Enter');
  await expect(block.getByRole('status')).toHaveText(R.top(21));
  await expect(next).toBeFocused();
  // Last: axe itself takes the focus away.
  expect(await violations(panel)).toEqual([]);
  expect(listing(server)).toEqual(
    ['?sort_by=best-selling', '?sort_by=best-selling&page=2'].map((query) => ({
      host: STORES.online,
      path: `/collections/all${query}`,
      cookie: undefined,
      referer: undefined,
    })),
  );

  // Another order, and back: nothing is asked for again.
  await sort.selectOption('store');
  await expect(facts.nth(0)).not.toContainText('best-selling');
  expect((await titles(list))[0]).toBe(titleOf(1));
  await sort.selectOption('bestsellers');
  expect((await titles(list))[0]).toBe(titleOf(first));
  expect(listing(server)).toHaveLength(2);
});

test('[F7] without Shopify’s data the links give the order; with neither, the panel says why', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  server.showListing('nothing');
  const { list, store } = await loaded(context, extensionId, panel, server);
  const block = list.getByRole('group', { name: R.heading });
  await block.getByRole('button', { name: R.read }).click();
  await expect(block.getByRole('status')).toHaveText(R.notOffered(R.missed['no-products']));
  await expect(block.getByRole('button')).toHaveCount(0);
  expect(await violations(panel)).toEqual([]);

  // A new panel asks again: what was read is kept only while it is open.
  server.showListing('links');
  await panel.reload();
  await store.bringToFront();
  await clickIcon(context, extensionId, store.url());
  await showSection(panel, 'products');
  await block.getByRole('button', { name: R.read }).click();
  // The link in the menu is no bestseller.
  await expect(block.getByRole('status')).toHaveText(R.top(11));
  await expect(block.getByText(R.byLinks)).toBeVisible();
  expect((await titles(list)).slice(0, 2)).toEqual(BEST_SELLING.slice(0, 2).map(titleOf));
});

test('[F7] a page that names none of the loaded products changes no order, and says so', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const others = FIXTURE_PRODUCTS.map((one, n) => ({ ...one, id: 7_500_000_000_000 + n }));
  server.listProducts(others);
  try {
    const { list } = await loaded(context, extensionId, panel, server);
    const block = list.getByRole('group', { name: R.heading });
    await block.getByRole('button', { name: R.read }).click();
    await expect(block.getByText(R.notLoaded(11))).toBeVisible();
    const sort = list.getByLabel(B.sort);
    await expect(sort).toHaveValue('store');
    await expect(sort.locator('option', { hasText: B.sorts.bestsellers })).toHaveCount(0);
    expect((await titles(list))[0]).toBe(titleOf(1));
  } finally {
    server.listProducts(null);
  }
});
