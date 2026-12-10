import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, expect, test as base, type BrowserContext, type Worker } from '@playwright/test';
import { extensionIdFromKey, type Manifest } from '../../scripts/manifest';

const dist = resolve('dist');

// Playwright can't open the real side panel, so the panel page is opened as a tab (§13.2).
const test = base.extend<{ context: BrowserContext; serviceWorker: Worker; extensionId: string }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take an object pattern.
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    });
    await use(context);
    await context.close();
  },
  serviceWorker: async ({ context }, use) => {
    const [running] = context.serviceWorkers();
    await use(running ?? (await context.waitForEvent('serviceworker')));
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
});

test('[D22] the extension loads with the ID fixed by its manifest key', async ({ extensionId }) => {
  const manifest = JSON.parse(readFileSync(resolve(dist, 'manifest.json'), 'utf8')) as Manifest;
  expect(extensionId).toBe(extensionIdFromKey(manifest.key as string));
});

test('[D61] the built manifest carries the package version', async () => {
  const built = JSON.parse(readFileSync(resolve(dist, 'manifest.json'), 'utf8')) as Manifest;
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  expect(built.version).toBe(pkg.version);
});

test('[F1] a panel without a click shows "click the icon" (S1)', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/panel/index.html`);
  await expect(page.getByRole('heading', { name: 'Store Scan' })).toBeVisible();
  await expect(page.getByText('Click the Store Scan icon to connect this page.')).toBeVisible();
});

test('[D12] the panel follows the stored hand-off and later messages for its window', async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/panel/index.html`);
  const windowId = await page.evaluate(async () => (await chrome.windows.getCurrent()).id);
  expect(windowId).toBeDefined();

  // What the service worker does after a click (§4.2 step 3), done here because a test can't click
  // the toolbar icon. First the stored hand-off, read when the panel starts:
  await serviceWorker.evaluate(
    (id) => chrome.storage.session.set({ [`connect:${id}`]: { tabId: 41, windowId: id, at: 1 } }),
    windowId as number,
  );
  await page.reload();
  await expect(page.getByText('Tab 41.', { exact: false })).toBeVisible();

  // Then a message to the open panel. One for another window is ignored.
  await serviceWorker.evaluate((id) => {
    void chrome.runtime.sendMessage({ type: 'connect', tabId: 99, windowId: id + 1000, at: 2 });
  }, windowId as number);
  await serviceWorker.evaluate((id) => {
    void chrome.runtime.sendMessage({ type: 'connect', tabId: 42, windowId: id, at: 3 });
  }, windowId as number);
  await expect(page.getByText('Tab 42.', { exact: false })).toBeVisible();
  await expect(page.getByText('Tab 99.', { exact: false })).toHaveCount(0);
});
