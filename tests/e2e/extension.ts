// The extension under test, loaded unpacked into Playwright's bundled Chromium (docs/DESIGN.md
// §13.2). Playwright can't open the real side panel, so tests open the panel page as a tab.
import { chromium, test as base, type BrowserContext, type Worker } from '@playwright/test';
import { OUT_DIR } from '../../scripts/out-dir';

export const dist = OUT_DIR;

/**
 * `folder`: another build than the one under test everywhere else (updates.spec.ts). `profile`: a
 * prepared profile folder (netlog.ts) instead of a new one that Playwright removes.
 */
export async function launchExtension(
  extraArgs: readonly string[] = [],
  folder: string = dist,
  profile = '',
  options: Parameters<typeof chromium.launchPersistentContext>[1] = {},
): Promise<BrowserContext> {
  return chromium.launchPersistentContext(profile, {
    ...options,
    channel: 'chromium',
    args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`, ...extraArgs],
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
