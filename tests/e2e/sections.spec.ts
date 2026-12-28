// A store's view in tabs (docs/DESIGN.md §12.5, D90): one section shows at a time, the others stay as
// they were and go on working, and the tabs say what needs the user.
import { expect } from '@playwright/test';
import { SECTIONS } from '../../src/panel/sections';
import { STRINGS } from '../../src/shared/strings';
import {
  clickIcon,
  heading,
  openTab,
  OTHER,
  SHOP,
  showSection,
  test,
  unique,
} from './page-fixture';
import { STORES } from './server';

const S = STRINGS.sections;

test('[D90] [D60] a store’s tabs: one stop for Tab, arrow keys between them, and only the chosen one shows', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  const tabs = panel.getByRole('tablist', { name: S.label }).getByRole('tab');
  await expect(tabs).toHaveText(SECTIONS.map((id) => new RegExp(`^${S.names[id]}`)));
  const chosen = panel.getByRole('tab', { selected: true });
  const shown = panel.getByRole('tabpanel');
  await expect(chosen).toHaveText(S.names.overview);
  await expect(shown).toHaveCount(1);
  await expect(shown).toHaveAccessibleName(S.names.overview);

  await chosen.focus();
  for (const [key, id] of [
    ['ArrowRight', 'products'],
    ['End', 'screenshots'],
    ['ArrowRight', 'overview'],
    ['ArrowLeft', 'screenshots'],
    ['Home', 'overview'],
  ] as const) {
    await panel.keyboard.press(key);
    await expect(chosen).toHaveAccessibleName(S.names[id]);
    await expect(chosen).toBeFocused();
    await expect(shown).toHaveCount(1);
    await expect(shown).toHaveAccessibleName(S.names[id]);
  }
  // The next Tab leaves the tabs for what the section holds.
  await panel.keyboard.press('ArrowRight');
  await panel.keyboard.press('Tab');
  await expect(panel.getByRole('button', { name: STRINGS.catalog.load })).toBeFocused();
});

test('[D90] a hidden section keeps what was done in it and its job goes on; its tab says so', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await panel.evaluate(() => chrome.storage.local.set({ 'setting:askBeforeEnrichment': 10 }));
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  const products = panel.getByRole('tab', { name: S.names.products });
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await showSection(panel, 'overview');
  await expect(panel.locator('.catalog__latest')).toBeHidden();
  // Finished while it was hidden, and there when the tab is opened again.
  await expect(
    panel.locator('.catalog__latest').getByText(STRINGS.catalog.complete),
  ).toBeAttached();
  await expect(products).toHaveAccessibleName(S.names.products);
  await showSection(panel, 'products');
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();

  const list = panel.locator('.browse');
  // Where the list was left, with its rows there at once.
  const rows = list.locator('.browse__scroll');
  await rows.evaluate((element) => element.scrollTo(0, 900));
  await expect(list.getByRole('button', { name: 'Fixture product 16', exact: true })).toBeVisible();
  await showSection(panel, 'images');
  await expect(rows).toBeHidden();
  // Two frames, for the hidden list's size to be noticed.
  await panel.evaluate(
    () => new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next))),
  );
  await showSection(panel, 'products');
  await expect(list.getByRole('button', { name: 'Fixture product 16', exact: true })).toBeVisible({
    timeout: 50,
  });
  expect(await rows.evaluate((element) => element.scrollTop)).toBe(900);
  const search = list.getByRole('searchbox', { name: STRINGS.browse.search });
  await search.fill('Fixture product 1');
  await search.fill('');
  await list.getByRole('button', { name: /^Add barcodes and weights/ }).click();
  // It asks first, so it waits: the tab says that from everywhere.
  await showSection(panel, 'apps');
  await expect(products).toHaveAccessibleName(`${S.names.products} ${S.marks.waiting.said}`);
  await expect(products).toHaveAttribute('title', S.marks.waiting.title);
  await showSection(panel, 'products');
  await search.fill('Fixture product 2');
  await showSection(panel, 'images');
  await showSection(panel, 'products');
  await expect(search).toHaveValue('Fixture product 2');
  await panel.getByRole('button', { name: STRINGS.jobs.cancel }).click();
  await expect(products).toHaveAccessibleName(S.names.products);
});

test('[D90] [F4] the Apps tab says how many were found; the chosen tab stays for the next store, and other pages have none', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(SHOP, '/apps.html'));
  const page = await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(panel.getByRole('tab', { name: S.names.apps })).toHaveAccessibleName(
    `${S.names.apps} 3`,
  );
  await showSection(panel, 'apps');
  const section = panel.getByRole('region', { name: STRINGS.apps.heading });
  await expect(section).toBeVisible();

  await page.goto(unique(server.url(SHOP, '/store.html')));
  await expect(section.getByText(STRINGS.apps.count(0, 0))).toBeVisible();
  await expect(panel.getByRole('tab', { selected: true })).toHaveAccessibleName(S.names.apps);

  // Not a store: what works on any page, one below the other.
  const other = unique(server.url(OTHER, '/plain.html'));
  await openTab(context, other);
  await clickIcon(context, extensionId, other);
  await expect(heading(panel, STRINGS.notShopify)).toBeVisible();
  await expect(panel.getByRole('tab')).toHaveCount(0);
  await expect(panel.getByRole('heading', { name: STRINGS.pageImages.heading })).toBeVisible();
  await expect(panel.getByRole('heading', { name: STRINGS.screenshots.heading })).toBeVisible();

  await page.bringToFront();
  await expect(panel.getByRole('tab', { selected: true })).toHaveAccessibleName(S.names.apps);
});
