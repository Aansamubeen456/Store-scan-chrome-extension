// The fixture for tests that read pages (docs/DESIGN.md §4, §13.2). The panel page is opened as a
// tab in the same window as the test pages, so it follows them as the side panel would; the toolbar
// icon is clicked for real through the DevTools protocol. Every `.test` name is the local server.
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { launchExtension, pageUrl, test as base } from './extension';
import { startPageServer, type PageServer } from './server';

export const SHOP = 'shop.test';
export const OTHER = 'other.test';

export const test = base.extend<{ panel: Page }, { server: PageServer }>({
  server: [
    // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take an object pattern.
    async ({}, use) => {
      const server = await startPageServer();
      await use(server);
      await server.close();
    },
    { scope: 'worker' },
  ],
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take an object pattern.
  context: async ({}, use) => {
    const context = await launchExtension([
      '--host-resolver-rules=MAP *.test 127.0.0.1',
      // Lets the DevTools protocol click the toolbar icon (Extensions.triggerAction), §13.2.
      '--enable-unsafe-extension-debugging',
    ]);
    await use(context);
    await context.close();
  },
  panel: async ({ context, extensionId }, use) => {
    // The welcome tab opens on install (F0). Wait for it, then close every tab, so no tab opens or
    // takes the front behind a test's back, and the only blank tab is one a test makes.
    await expect
      .poll(() => context.pages().some((page) => page.url().endsWith('/welcome/index.html')))
      .toBe(true);
    for (const page of context.pages()) await page.close();
    const panel = await context.newPage();
    await panel.goto(pageUrl(extensionId, 'panel/index.html'));
    await expect(panel.getByRole('heading', { name: STRINGS.appName })).toBeVisible();
    // This tab stands in for the side panel. A click still opens Chrome's real one beside it
    // (measured 2026-12-11), and two panels would each check the store, so the real one is turned
    // off: the service worker's open is refused and its hand-off still goes out.
    await panel.evaluate(() => chrome.sidePanel.setOptions({ enabled: false }));
    await use(panel);
  },
});

let serial = 0;
/** Each tab gets its own address, so the click finds the right one. */
export const unique = (url: string): string => `${url}?n=${++serial}`;

export async function openTab(
  context: BrowserContext,
  url: string,
  waitUntil: 'load' | 'domcontentloaded' = 'load',
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url, { waitUntil });
  await page.bringToFront();
  return page;
}

/** A real click on the toolbar icon in the tab showing `url`: it grants activeTab (§13.2). */
export async function clickIcon(
  context: BrowserContext,
  extensionId: string,
  url: string,
): Promise<void> {
  const browser = context.browser();
  if (browser === null) throw new Error('No browser to send the click through.');
  const cdp = await browser.newBrowserCDPSession();
  try {
    // triggerAction wants the tab target, which the default target list leaves out.
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    const target = targetInfos.find((info) => info.type === 'tab' && info.url === url);
    if (target === undefined) throw new Error(`No tab shows ${url}`);
    await cdp.send('Extensions.triggerAction', { id: extensionId, targetId: target.targetId });
  } finally {
    await cdp.detach();
  }
}

export const heading = (panel: Page, name: string) =>
  panel.getByRole('heading', { name, exact: true });
