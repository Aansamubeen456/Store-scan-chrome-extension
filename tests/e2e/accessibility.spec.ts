// Accessibility (SRS B8; docs/DESIGN.md §13.9, D60): axe-core checks every view M1's panel can
// show against the WCAG 2.1 A and AA rules — each page state S0–S6, the store profile and theme
// (F2, F3), a loaded product list with its job and report (F5), the product browser with its
// filters open and one product's details with its picture and formatted description (F7), a
// loaded collection list, one collection and the membership run with the collection filter (F6,
// F7), the "Scan anyway" wait (F1), the
// history section with its confirm step open (F13) — and the welcome page (F0). Any violation fails
// the test. axe can't see the focus ring, so one test here goes through the panel with Tab. The rest
// of keyboard-only use, and what a screen reader announces, is for `docs/qa/keyboard.md`.
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { pageUrl } from './extension';
import { clickIcon, heading, openTab, OTHER, test, unique } from './page-fixture';
import { IMAGES, STORES } from './server';
import { violations } from './axe';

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

/** Presses Tab through the whole panel; says how each control that has focus shows it. */
async function focusRings(panel: Page) {
  // Start above everything: Tab otherwise goes on from the last click.
  await panel.evaluate(() => {
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
  });
  const rings: { control: string; ring: string; cutBy: string[] }[] = [];
  for (let presses = 0; presses < 400; presses += 1) {
    await panel.keyboard.press('Tab');
    // A frame's ring is drawn by the panel, a moment after focus goes into it.
    if (await panel.evaluate(() => document.activeElement?.tagName === 'IFRAME')) {
      await expect(panel.locator('iframe.browse__frame')).toHaveCSS('outline-style', 'solid');
    }
    const stop = await panel.evaluate(() => {
      const control = document.activeElement;
      if (control === null || control === document.body) return 'end';
      if (control.hasAttribute('data-tabbed')) return 'end';
      const style = getComputedStyle(control);
      if (control.matches('input[type="date"]')) {
        // Its day, month and year are stops of one control; for its calendar button, the last of
        // them, Chrome draws a ring of its own.
        if (!control.matches(':focus-visible')) return 'skip';
      } else {
        control.setAttribute('data-tabbed', '');
      }
      const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      const box = control.getBoundingClientRect();
      const cutBy: string[] = [];
      for (let at = control.parentElement; at !== null; at = at.parentElement) {
        if (getComputedStyle(at).overflow === 'visible') continue;
        const edge = at.getBoundingClientRect();
        if (box.left - reach < edge.left || box.right + reach > edge.right) cutBy.push('side');
        if (box.top - reach < edge.top || box.bottom + reach > edge.bottom) cutBy.push('end');
      }
      const name = (control.textContent || control.getAttribute('type')) ?? '';
      return {
        control: `${control.tagName} ${control.className} ${name.slice(0, 30)}`,
        ring: `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor}`,
        cutBy,
      };
    });
    if (stop === 'end') break;
    if (stop !== 'skip') rings.push(stop);
  }
  await panel.evaluate(() => {
    for (const control of document.querySelectorAll('[data-tabbed]')) {
      control.removeAttribute('data-tabbed');
    }
  });
  return rings;
}

test('[D60] every control reached with Tab shows a thick ring, black on light and white on dark, that nothing cuts off', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  test.setTimeout(60_000);
  // As narrow as Chrome's side panel gets.
  await panel.setViewportSize({ width: 360, height: 700 });
  await loadedStore(context, extensionId, panel, unique(server.url(STORES.online, '/store.html')));
  const list = panel.locator('.browse');
  const check = async (atLeast: number) => {
    for (const [colorScheme, ring] of [
      ['light', '3px solid rgb(0, 0, 0)'],
      ['dark', '3px solid rgb(255, 255, 255)'],
    ] as const) {
      await panel.emulateMedia({ colorScheme });
      const rings = await focusRings(panel);
      expect(rings.length).toBeGreaterThanOrEqual(atLeast);
      expect(rings.filter((one) => one.ring !== ring || one.cutBy.length > 0)).toEqual([]);
    }
  };

  // The list with its filters and the export dialog open, collections and history below it.
  await list.locator('summary', { hasText: STRINGS.browse.filters(0) }).click();
  await list.getByRole('button', { name: STRINGS.export.open }).click();
  await panel.locator('summary', { hasText: STRINGS.history.heading }).click();
  await panel.locator('summary', { hasText: STRINGS.appList.heading }).click();
  await check(50);

  // One product's details. Tab scrolled the list, and only the rows on screen are drawn.
  await list.locator('.browse__scroll').evaluate((rows) => rows.scrollTo(0, 0));
  await list.getByRole('button', { name: 'Fixture product 1', exact: true }).click();
  await panel.getByRole('button', { name: STRINGS.browse.detail.formatted }).click();
  // Until its document is there, a frame drops the focus Tab gives it for a moment.
  await expect(panel.frameLocator('iframe.browse__frame').locator('body')).not.toBeEmpty();
  await check(8);
  // The formatted description's ring goes when focus moves on.
  await expect(panel.locator('iframe.browse__frame')).toHaveCSS('outline-style', 'none');
});

test('[D60] [F7] a formatted description keeps the keyboard’s focus when its pictures arrive', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await panel.route(`**${IMAGES.description}*`, async (route) => {
    await held;
    await route.continue();
  });
  await loadedStore(context, extensionId, panel, unique(server.url(STORES.online, '/store.html')));
  await panel.locator('.browse__open').nth(5).click();
  await panel.getByRole('button', { name: STRINGS.browse.detail.formatted }).press('Enter');
  const frame = panel.locator('iframe.browse__frame');
  // `toBeFocused` wants the panel's own document to have focus; here the frame's has it.
  const focusedTag = () => panel.evaluate(() => document.activeElement?.tagName);
  await expect(
    panel.frameLocator('iframe.browse__frame').getByText(STRINGS.browse.detail.storeImageReading),
  ).toBeVisible();
  // Chrome doesn't stop at every frame with Tab, so the focus is put there.
  await frame.focus();
  await expect.poll(focusedTag).toBe('IFRAME');
  await expect(frame).toHaveCSS('outline-style', 'solid');

  // The pictures are shown by giving the frame a new document.
  release();
  await expect(
    panel.frameLocator('iframe.browse__frame').locator('img[src^="data:"]').first(),
  ).toBeVisible();
  await expect.poll(focusedTag).toBe('IFRAME');
  await expect(frame).toHaveCSS('outline-style', 'solid');
  await panel.keyboard.press('Tab');
  await expect(panel.getByRole('button', { name: STRINGS.collections.load })).toBeFocused();
  await expect(frame).toHaveCSS('outline-style', 'none');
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
  const rule = dialog.getByLabel(STRINGS.export.shopify.collectionColumn);
  await rule.selectOption('mostSpecific');
  await expect(dialog.getByText(STRINGS.export.shopify.needsRun)).toBeVisible();
  expect(await violations(panel)).toEqual([]);
  await rule.selectOption('none');
  await dialog.getByRole('button', { name: STRINGS.export.start, exact: true }).click();
  await expect(panel.getByRole('button', { name: STRINGS.export.check.saveAnyway })).toBeVisible();
  expect(await violations(panel)).toEqual([]);
});

test('[D60] [F6] the collection list’s export dialog: no WCAG 2.1 A or AA violations', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await loadedStore(context, extensionId, panel, unique(server.url(STORES.online, '/store.html')));
  const collections = panel.getByRole('region', { name: STRINGS.collections.heading });
  await collections.getByRole('button', { name: STRINGS.collections.load }).click();
  await collections.getByRole('button', { name: STRINGS.export.collections.open }).click();
  await expect(
    collections.getByRole('region', { name: STRINGS.export.collections.heading }),
  ).toBeVisible();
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
