// Page states with no network (SRS B5, F1, F2 special cases; docs/DESIGN.md §4, §13.2).
import { expect } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { clickIcon, heading, openTab, OTHER, SHOP, test, unique } from './page-fixture';

test('[F1] [D35] a page shows "click the icon" until the icon is clicked, then what it is', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(SHOP, '/store.html'));
  await openTab(context, url);
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();

  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await panel.getByText(STRINGS.signalsFound).click();
  await expect(panel.getByText(STRINGS.shopifyShop('fixture-store.myshopify.com'))).toBeVisible();
  await expect(panel.getByText(STRINGS.signal['store-object'])).toBeVisible();
  await expect(panel.getByText(STRINGS.signal['cdn-files'])).toBeVisible();
});

test('[D14] [F2-acceptance] a booby-trapped window.Shopify runs none of its getters', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(SHOP, '/booby-trap.html'));
  const page = await openTab(context, url);
  await clickIcon(context, extensionId, url);

  // Data properties only: the consent API is there, but no store name (a getter) and no theme
  // editor (a getter). The trap's own source text does name myshopify.com addresses, and reading
  // text runs no page code, so that signal is found. (This host's /meta.json answers as an online
  // store does, so the store check calls it one.)
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await panel.getByText(STRINGS.signalsFound).click();
  await expect(panel.getByText(STRINGS.signal['consent-api'])).toBeVisible();
  await expect(panel.getByText(STRINGS.signal['myshopify-address'])).toBeVisible();
  await expect(panel.getByText(STRINGS.shopifyShop('').trim(), { exact: false })).toHaveCount(0);
  await expect(panel.getByText(STRINGS.themeEditor)).toHaveCount(0);
  expect(
    await page.evaluate(() => (window as unknown as { __trapCalls: number }).__trapCalls),
  ).toBe(0);
});

const SPECIAL_CASES = [
  { name: 'the theme editor', path: '/theme-editor.html', shows: [STRINGS.themeEditor] },
  { name: 'the Shopify admin', path: '/admin/products', shows: [STRINGS.shopifyAdmin] },
  {
    name: 'a site with a Buy Button',
    path: '/buy-button.html',
    shows: [STRINGS.buyButton, STRINGS.buyButtonShop('fixture-shop.myshopify.com')],
  },
  {
    name: 'a site that is not Shopify (S2)',
    path: '/plain.html',
    shows: [STRINGS.notShopify, STRINGS.signalsChecked],
    unfolds: STRINGS.topFrameOnly,
  },
] as const;

for (const { name, path, shows, ...more } of SPECIAL_CASES) {
  test(`[F2] ${name} gets its own view`, async ({ context, extensionId, panel, server }) => {
    const url = unique(server.url(SHOP, path));
    await openTab(context, url);
    await clickIcon(context, extensionId, url);
    for (const text of shows) await expect(panel.getByText(text, { exact: true })).toBeVisible();
    if (!('unfolds' in more)) return;
    await expect(panel.getByText(more.unfolds)).toBeHidden();
    await panel.getByText(STRINGS.signalsChecked).click();
    await expect(panel.getByText(more.unfolds)).toBeVisible();
  });
}

test('[F1] Chrome’s own pages can’t be scanned (S0), nor a blank tab once clicked', async ({
  context,
  extensionId,
  panel,
}) => {
  await openTab(context, 'chrome://version');
  await expect(panel.getByText(STRINGS.restricted)).toBeVisible();

  // Chrome refuses a blank tab in the same words as a page without access (checked 2026-12-11),
  // so it reads as S1 until a click shows that even a click gives no access.
  await (await context.newPage()).bringToFront();
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  await clickIcon(context, extensionId, 'about:blank');
  await expect(panel.getByText(STRINGS.restricted)).toBeVisible();
});

test('[F1] a PDF tab can’t be scanned (S0), once its click lets the probe see it', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(SHOP, '/doc.pdf'));
  // Opened by the extension, as the M0.5 spike did: a test page's goto would download it.
  const tabId = await panel.evaluate(
    async (address) => (await chrome.tabs.create({ url: address })).id as number,
    url,
  );
  // A click before the PDF's navigation commits gets no access, as for any page.
  await expect
    .poll(() => panel.evaluate(async (id) => (await chrome.tabs.get(id)).status, tabId))
    .toBe('complete');
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();

  await clickIcon(context, extensionId, url);
  await expect(panel.getByText(STRINGS.restricted)).toBeVisible();
  await expect(panel.getByText(STRINGS.restrictedPdf)).toBeVisible();
});

test('[F1] the panel follows tab switches and loses a tab that moves to another site', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(SHOP, '/store.html'));
  const store = await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();

  // Another tab, never clicked.
  await openTab(context, unique(server.url(OTHER, '/plain.html')));
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();

  // Back to the clicked tab: its access is still there.
  await store.bringToFront();
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();

  // The same site keeps access; another site loses it.
  await store.goto(unique(server.url(SHOP, '/plain.html')));
  await expect(heading(panel, STRINGS.notShopify)).toBeVisible();
  await store.goto(unique(server.url(OTHER, '/store.html')));
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
});

test('[F1] a page still loading shows "Waiting for page…", and "Scan anyway" after 20 s', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  test.setTimeout(60_000);
  const url = unique(server.url(SHOP, '/slow.html'));
  // Chrome drops a grant made in the first moments after a page commits (measured 2026-12-11: a
  // click just after DOMContentLoaded lost access; one 1 s later kept it for 21 s while the page
  // loaded). A user clicks once the page has appeared.
  const page = await openTab(context, url, 'domcontentloaded');
  await page.waitForTimeout(1_000);
  await clickIcon(context, extensionId, url);
  await expect(panel.getByText(STRINGS.waiting)).toBeVisible();
  const scanAnyway = panel.getByRole('button', { name: STRINGS.scanAnyway });
  await expect(scanAnyway).toHaveCount(0);

  await expect(scanAnyway).toBeVisible({ timeout: 25_000 });
  // A DOM click: bringing the panel's tab to the front would make it follow itself.
  await scanAnyway.dispatchEvent('click');
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
});

test('[D14] a page that doesn’t answer within 2 s is reported, not waited on', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(SHOP, '/plain.html'));
  const page = await openTab(context, url);
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  // The page's own code blocks its main thread for 8 s, as a page stuck in a loop would.
  await page.evaluate(() => {
    setTimeout(() => {
      const end = Date.now() + 8_000;
      while (Date.now() < end) {
        // Busy.
      }
    }, 0);
  });
  await clickIcon(context, extensionId, url);
  await expect(panel.getByText(STRINGS.noAnswer)).toBeVisible({ timeout: 6_000 });
});

test('[D12] a hand-off binds the panel of its own window only', async ({
  context,
  serviceWorker,
  panel,
  server,
}) => {
  await openTab(context, 'chrome://version');
  await expect(panel.getByText(STRINGS.restricted)).toBeVisible();
  const restrictedTab = await panel.evaluate(
    async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id,
  );
  const windowId = await panel.evaluate(async () => (await chrome.windows.getCurrent()).id);
  await openTab(context, unique(server.url(SHOP, '/plain.html')));
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();

  // What the service worker sends after a click (§4.2 step 3). One for another window is ignored…
  const send = (target: { tabId: number; windowId: number }) =>
    serviceWorker.evaluate(({ tabId, windowId: id }) => {
      void chrome.runtime.sendMessage({
        v: 1,
        type: 'connect',
        tabId,
        windowId: id,
        at: Date.now(),
      });
    }, target);
  await send({ tabId: restrictedTab as number, windowId: (windowId as number) + 1000 });
  await panel.waitForTimeout(500);
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();

  // …one for this window binds its tab, even with another tab in front.
  await send({ tabId: restrictedTab as number, windowId: windowId as number });
  await expect(panel.getByText(STRINGS.restricted)).toBeVisible();
});
