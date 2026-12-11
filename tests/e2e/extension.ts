// The extension under test, loaded unpacked into Playwright's bundled Chromium (docs/DESIGN.md
// §13.2). Playwright can't open the real side panel, so tests open the panel page as a tab.
import { resolve } from 'node:path';
import { chromium, test as base, type BrowserContext, type Worker } from '@playwright/test';

export const dist = resolve('dist');

export async function launchExtension(extraArgs: readonly string[] = []): Promise<BrowserContext> {
  return chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, ...extraArgs],
  });
}

export async function serviceWorkerOf(context: BrowserContext): Promise<Worker> {
  const [running] = context.serviceWorkers();
  return running ?? (await context.waitForEvent('serviceworker'));
}

export const test = base.extend<{
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
}>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take an object pattern.
  context: async ({}, use) => {
    const context = await launchExtension();
    await use(context);
    await context.close();
  },
  serviceWorker: async ({ context }, use) => {
    await use(await serviceWorkerOf(context));
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
});

export const pageUrl = (extensionId: string, path: string): string =>
  `chrome-extension://${extensionId}/${path}`;
