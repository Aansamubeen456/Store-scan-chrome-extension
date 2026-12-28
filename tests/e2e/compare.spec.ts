// Two saved loads compared in the real extension (SRS F13; docs/DESIGN.md §7.6): the store changes
// between them, and the panel says how, product by product or collection by collection, without asking
// the store anything, and saves it as a file.
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { parse } from 'csv-parse/sync';
import { countText, summaryText, type ChangeWords } from '../../src/core/history/compare-words';
import { STRINGS } from '../../src/shared/strings';
import { violations } from './axe';
import {
  clickIcon,
  heading,
  noteNames,
  openTab,
  savedFiles,
  stored,
  test,
  unique,
  showSection,
} from './page-fixture';
import { FIXTURE_COLLECTIONS, FIXTURE_PRODUCTS, STORES, type PageServer } from './server';

const W = STRINGS.compare;
const H = STRINGS.history;
const TOTAL = FIXTURE_PRODUCTS.length;

const catalog = (panel: Page) =>
  panel.getByRole('region', { name: STRINGS.catalog.heading, exact: true });
const compare = (panel: Page) => catalog(panel).getByRole('group', { name: W.heading });
const WORDS = { of: 'products', currency: 'PKR', presence: 'sure' } as const;
const LISTS = { of: 'collections', currency: null, presence: 'sure' } as const;
const count = (name: string, items: number, parts = 0) => countText(name, { items, parts }, WORDS);
/** What the panel says first: how many came, went or changed, and how many didn't. */
const said = (changed: number, same: number, words: ChangeWords) =>
  summaryText({ items: Array.from({ length: changed }), same }, words);
const summary = (changed: number, same: number) => said(changed, same, WORDS);

/** What the store was asked for: the product list fetches its own pictures, a comparison shows none. */
const asked = (server: PageServer) =>
  server.seen.map(({ path }) => path).filter((path) => !path.endsWith('.png'));

/** The fixture product `n` (from 1), changed. */
const product = (n: number, change: object = {}, variant: object = {}) => {
  const one = FIXTURE_PRODUCTS[n - 1];
  if (one === undefined) throw new Error(`no product ${n}`);
  return { ...one, variants: one.variants.map((v) => ({ ...v, ...variant })), ...change };
};

/** The store after a while: among its first ten products, some came, went or changed. */
function changed(): unknown[] {
  const rest = FIXTURE_PRODUCTS.slice(10).map((_, i) => product(i + 11));
  return [
    // Before all others: the list says so by its order too.
    product(1, { id: 7_900_000_000_001, handle: 'brand-new', title: 'Brand new coat' }),
    product(1, {}, { price: '900.00' }),
    product(2, {}, { price: '1200.00', compare_at_price: '1500.00' }),
    product(3, { handle: 'renamed-product', updated_at: '2026-12-24T00:00:00Z' }),
    // Only the time of the answer moved: no change (F5, spike 12).
    product(4, { updated_at: '2026-12-24T00:00:00Z' }),
    // Made again under its own handle.
    product(5, { id: 7_900_000_000_005 }),
    product(6, {}, { available: true }),
    product(7, { title: '', tags: ['fixture', 'sold'], vendor: 'Someone else' }),
    // Product 8 is gone. The same amount, written another way:
    product(9, {}, { price: '1800', compare_at_price: '2300.0' }),
    product(10, { body_html: '<p>Rewritten.</p>' }),
    ...rest,
  ];
}

async function open(
  context: BrowserContext,
  extensionId: string,
  panel: Page,
  server: PageServer,
): Promise<void> {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.profile.heading)).toBeVisible();
}

/** Loads the product list, and waits until the `nth` load of all is over. */
async function load(panel: Page, nth: number): Promise<void> {
  await showSection(panel, 'products');
  await catalog(panel).getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect
    .poll(
      async () =>
        ((await stored(panel, 'snapshots', null)) as { kind: string; status: string }[]).filter(
          ({ kind, status }) => kind === 'catalog' && status !== 'in-progress',
        ).length,
    )
    .toBe(nth);
}

test.afterEach(({ server }) => {
  server.listProducts(null);
  server.listCollections(null);
});

test('[F13] [F13-acceptance] [D60] says what changed between two loads, and asks the store nothing for it', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  // Some 20 s of clicks and loads by itself; more beside other tests.
  test.slow();
  await open(context, extensionId, panel, server);
  await load(panel, 1);
  await expect(catalog(panel).getByText(W.once)).toBeVisible();
  await expect(compare(panel)).toHaveCount(0);
  server.listProducts(changed());
  await load(panel, 2);

  const block = compare(panel);
  await expect(block.getByLabel(W.after).locator('option')).toHaveCount(1);
  await expect(block.getByLabel(W.before).locator('option')).toHaveCount(1);
  await expect(block.getByText(W.onlySaved)).toBeVisible();
  const before = asked(server);
  await block.getByRole('button', { name: W.run, exact: true }).click();
  // 1, 2, 3, 6, 7 and 10 changed; "brand new", 5 twice (gone, and made again) and 8.
  await expect(block.getByRole('status')).toHaveText(summary(10, TOTAL - 8));
  await expect(block.getByText(/^Changes between .+ and .+\. When in that time/)).toBeVisible();
  const groups = block.locator('.changes__groups button');
  await expect(groups).toHaveText([
    count(W.all, 10),
    count(W.groups.added, 2),
    count(W.groups.gone, 2),
    count(W.groups['price-down'], 1, 1),
    count(W.groups['price-up'], 1, 1),
    count(W.groups['sale-started'], 1, 1),
    count(W.groups['compare-at'], 1, 1),
    count(W.groups.available, 1, 1),
    count(W.groups.handle, 1),
    count(W.groups.title, 1),
    count(W.groups.description, 1),
    count(W.groups.tags, 1),
    count(W.groups.details, 1),
  ]);
  // The later load's order, then what is only in the earlier one.
  const rows = block.locator('[data-product]');
  await expect(rows.first()).toHaveText('Brand new coat');
  await expect(block.locator('.browse__facts').nth(1)).toHaveText(
    [W.fromTo('PKR 1000.00', 'PKR 900.00'), W.groups['price-down']].join(' · '),
  );

  expect(await violations(panel)).toEqual([]);

  await block.getByRole('button', { name: new RegExp(`^${W.groups.gone}`) }).click();
  await expect(rows).toHaveText(['Fixture product 5', 'Fixture product 8']);
  await rows.first().click();
  await expect(block.getByText(W.sameHandle)).toBeVisible();
  await expect(block.getByText(W.goneHint)).toBeVisible();
  await block.getByRole('button', { name: W.back }).click();
  await expect(rows.first()).toBeFocused();

  await groups.first().click();
  await rows.nth(2).click();
  const detail = block.getByRole('article', { name: 'Fixture product 2' });
  await expect(detail.locator('.changes__variants > li')).toHaveCount(1);
  await expect(
    detail.getByRole('listitem').filter({ hasText: /^Price|^Sale|^Compare/ }),
  ).toHaveText([
    W.value(W.fields.price, 'PKR 1100.00', 'PKR 1200.00'),
    W.groups['sale-started'],
    W.value(W.fields.compareAtPrice, W.none, 'PKR 1500.00'),
  ]);
  expect(await violations(panel)).toEqual([]);
  expect(asked(server)).toEqual(before);
  await expect(block.locator('img')).toHaveCount(0);
  // Nothing of it is saved either: it is worked out again from the two loads.
  const jobs = (await stored(panel, 'jobs', null)) as { type: string }[];
  expect(jobs.map(({ type }) => type)).toEqual(['catalog', 'catalog']);
});

test('[F13] a load with gaps never makes a product "no longer public"', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await open(context, extensionId, panel, server);
  await load(panel, 1);
  // 250 variants, as many as Shopify lists: the rest may be cut, so the load is incomplete.
  const [first] = product(1).variants;
  const many = Array.from({ length: 250 }, (_, n) => ({ ...first, id: 9_000 + n, title: `S${n}` }));
  server.listProducts([
    product(1, { variants: many }),
    ...FIXTURE_PRODUCTS.slice(2).map((_, i) => product(i + 3)),
  ]);
  await load(panel, 2);
  const block = compare(panel);
  await block.getByRole('button', { name: W.run, exact: true }).click();
  await expect(block.getByText(W.gaps(false, true))).toBeVisible();
  await expect(block.getByText(W.cut(1))).toBeVisible();
  await expect(block.locator('.changes__groups button')).toHaveText([
    count(W.all, 1),
    count(W.groups.notSeenAfter, 1),
  ]);
  await expect(block.getByText(W.groups.gone)).toHaveCount(0);
});

test('[F13] [D60] with the keyboard, from History, for one collection; choosing another load starts over', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  test.slow();
  await open(context, extensionId, panel, server);
  await load(panel, 1);
  await load(panel, 2);
  const collections = panel.getByRole('region', { name: STRINGS.collections.heading, exact: true });
  await showSection(panel, 'collections');
  await collections.getByRole('button', { name: STRINGS.collections.load }).click();
  const one = collections.getByRole('button', { name: STRINGS.collections.loadOne('Shirts') });
  for (const nth of [1, 2]) {
    await expect(one).toBeEnabled();
    await one.click();
    await expect
      .poll(
        async () =>
          ((await stored(panel, 'snapshots', null)) as { kind: string; status: string }[]).filter(
            ({ kind, status }) => kind === 'collection' && status === 'complete',
          ).length,
      )
      .toBe(nth);
  }

  const history = panel.locator('details.history');
  await history.locator('summary', { hasText: H.heading }).click();
  const store = history.locator('details.saved-store');
  await store.locator('summary').click();
  const block = store.getByRole('group', { name: W.heading });
  // The newest load first, whatever it is of; each says so, and is compared only with its own kind.
  const [later, earlier] = [block.getByLabel(W.after), block.getByLabel(W.before)];
  await expect(later.locator('option')).toHaveText([
    new RegExp(`^${H.load.collection('Shirts')}, `),
    new RegExp(`^${H.load.catalog}, `),
  ]);
  await expect(earlier.locator('option')).toHaveText([
    new RegExp(`^${H.load.collection('Shirts')}, `),
  ]);
  const run = block.getByRole('button', { name: W.run, exact: true });
  await run.focus();
  await panel.keyboard.press('Enter');
  await expect(block.getByRole('status')).toHaveText(summary(0, 5));
  await expect(run).toBeFocused();

  await later.selectOption({ index: 1 });
  await expect(earlier.locator('option')).toHaveText([new RegExp(`^${H.load.catalog}, `)]);
  await expect(block.getByRole('status')).toHaveText('');
  await run.click();
  await expect(block.getByRole('status')).toHaveText(summary(0, TOTAL));

  // A load that goes takes its comparison with it.
  const loads = store.locator('.saved-store__loads > li').filter({ hasText: H.load.catalog });
  await loads
    .first()
    .getByRole('button', { name: H.deleteOne(H.load.catalog) })
    .click();
  await loads.first().getByRole('button', { name: H.confirmDelete, exact: true }).click();
  await expect(loads).toHaveCount(1);
  await expect(later.locator('option')).toHaveCount(1);
  await expect(block.getByRole('status')).toHaveText('');
  await showSection(panel, 'products');
  await expect(catalog(panel).getByText(W.once)).toBeVisible();
});

test('[F13] the comparison is still there after a visit to another tab', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await open(context, extensionId, panel, server);
  await load(panel, 1);
  server.listProducts(changed());
  await load(panel, 2);
  const block = compare(panel);
  await block.getByRole('button', { name: W.run, exact: true }).click();
  await block.getByRole('button', { name: new RegExp(`^${W.groups.title}`) }).click();
  await block.locator('[data-product]').click();
  await expect(block.getByText(W.value(W.fields.title, 'Fixture product 7', W.none))).toBeVisible();
  await expect(block.getByText(W.tags(['sold'], ['summer']))).toHaveCount(0);

  const shop = context.pages().find((page) => page.url().includes(STORES.online));
  const other = await openTab(context, unique(server.url('other.test', '/plain.html')));
  await expect(compare(panel)).toHaveCount(0);
  await shop?.bringToFront();
  await expect(block.getByText(W.value(W.fields.title, 'Fixture product 7', W.none))).toBeVisible();
  await block.getByRole('button', { name: W.back }).click();
  await expect(block.locator('[data-product]')).toHaveCount(1);
  await other.close();
});

test('[F13] [F8] saves the changes as a file with its report: all of them, then one kind as JSON', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  test.slow();
  const names = await noteNames(panel);
  await open(context, extensionId, panel, server);
  await load(panel, 1);
  server.listProducts(changed());
  await load(panel, 2);
  const block = compare(panel);
  await block.getByRole('button', { name: W.run, exact: true }).click();
  const opener = block.getByRole('button', { name: W.save.open, exact: true });
  await opener.focus();
  await panel.keyboard.press('Enter');
  await expect(opener).toHaveAttribute('aria-expanded', 'true');
  const form = block.getByRole('region', { name: W.save.heading });
  // Every kind is shown, so there is nothing to choose between yet.
  await expect(form.getByRole('radio', { name: W.all })).toHaveCount(0);
  expect(await violations(panel)).toEqual([]);
  const save = form.getByRole('button', { name: W.save.start, exact: true });
  await save.click();
  await expect.poll(async () => (await savedFiles(panel)).length).toBe(2);

  await block.getByRole('button', { name: new RegExp(`^${W.groups['price-down']}`) }).click();
  await expect(
    form.getByRole('radio', { name: W.save.only(W.groups['price-down']) }),
  ).toBeChecked();
  await form.getByRole('radio', { name: W.save.formats.json }).check();
  await save.click();
  await expect.poll(async () => (await savedFiles(panel)).length).toBe(4);
  await expect(form.getByRole('status')).toContainText(STRINGS.export.saved('').trim());

  const [csv = '', report = '', json = ''] = await savedFiles(panel);
  const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[];
  const K = W.file.columns;
  expect(new Set(rows.map((row) => row[K.productId])).size).toBe(10);
  expect(rows[0]).toMatchObject({ [K.change]: W.groups.added, [K.title]: 'Brand new coat' });
  expect(rows[1]).toMatchObject({
    [K.change]: W.groups['price-down'],
    [K.before]: '1000.00',
    [K.after]: '900.00',
    [K.currency]: 'PKR',
  });
  expect(rows.at(-1)).toMatchObject({ [K.change]: W.groups.gone, [K.title]: 'Fixture product 8' });
  expect(report).toContain(`${summary(10, TOTAL - 8)}\n`);
  expect(report).toContain(`${W.report.rows}: ${rows.length}\n`);
  const { changes } = JSON.parse(json) as { changes: { change: string }[] };
  expect(changes).toMatchObject([{ change: 'price-down', title: 'Fixture product 1' }]);
  // Without the test server's port, and the time.
  const plain = (name: string) =>
    name
      .replace(/^.*\//, '')
      .replace(/-\d+_changes/, '_changes')
      .replace(/_\d{4}-[\d-]+/, '');
  const base = `${STORES.online}_changes_PKR`;
  expect((await names()).map(plain)).toEqual([
    `${base}.csv`,
    `${base}_report.txt`,
    `${base}.json`,
    `${base}_report.txt`,
  ]);
});

test('[F13] [F6] two collection lists: what came, went or was renamed, and the products in each', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  test.slow();
  await open(context, extensionId, panel, server);
  // Its products give the names: a membership run keeps only ids (D77).
  await load(panel, 1);
  const section = panel.getByRole('region', { name: STRINGS.collections.heading, exact: true });
  /** Reads the list and what each collection holds; until the `nth` run is over. */
  const loadList = async (nth: number): Promise<void> => {
    const read = section.getByRole('button', { name: STRINGS.collections.membership });
    await expect(read).toBeEnabled();
    await read.click();
    await expect
      .poll(
        async () =>
          ((await stored(panel, 'snapshots', null)) as { membership?: { done: boolean } }[]).filter(
            ({ membership }) => membership?.done,
          ).length,
      )
      .toBe(nth);
  };
  await showSection(panel, 'collections');
  await loadList(1);
  await expect(section.getByText(W.once)).toBeVisible();
  const [shirts, all, gifts] = FIXTURE_COLLECTIONS;
  if (shirts === undefined || all === undefined || gifts === undefined) throw new Error('three');
  server.listCollections([
    { ...gifts, id: 500_000_000_009, handle: 'winter', title: 'Winter' },
    { ...shirts, products_count: 43, listed: [6, 4, 3, 2, 1] },
    { ...all, title: 'Everything' },
  ]);
  await loadList(2);

  const block = section.getByRole('group', { name: W.heading });
  const before = asked(server);
  await block.getByRole('button', { name: W.run, exact: true }).click();
  await expect(block.getByRole('status').first()).toHaveText(said(4, 0, LISTS));
  const rows = block.locator('[data-product]');
  await expect(rows).toHaveText(['Winter', 'Shirts', 'Everything', 'Gifts']);
  const groups = block.locator('.changes__groups button');
  await expect(groups.filter({ hasText: W.groups['members-added'] })).toHaveText(
    countText(W.groups['members-added'], { items: 1, parts: 1 }, LISTS),
  );
  expect(await violations(panel)).toEqual([]);
  await rows.nth(1).click();
  const detail = block.getByRole('article', { name: 'Shirts' });
  await expect(detail.getByRole('listitem')).toHaveText([
    W.value(W.fields.productsCount, '42', '43'),
    W.membersAdded(1),
    W.membersGone(1),
    'Café shirt',
    'Fixture product 5',
  ]);
  expect(await violations(panel)).toEqual([]);
  await detail.getByRole('button', { name: W.back }).click();
  await expect(rows.nth(1)).toBeFocused();

  await block.getByRole('button', { name: W.save.open, exact: true }).click();
  const form = block.getByRole('region', { name: W.save.heading });
  await form.getByRole('button', { name: W.save.start, exact: true }).click();
  await expect.poll(async () => (await savedFiles(panel)).length).toBe(2);
  expect(asked(server)).toEqual(before);
  const [csv = ''] = await savedFiles(panel);
  const K = W.file.columns;
  const moved = (parse(csv, { bom: true, columns: true }) as Record<string, string>[]).filter(
    (row) => row[K.productId] !== '',
  );
  expect(moved.map((row) => [row[K.change], row[K.title], row[K.productTitle]])).toEqual([
    [W.groups['members-added'], 'Shirts', 'Café shirt'],
    [W.groups['members-gone'], 'Shirts', 'Fixture product 5'],
  ]);
});
