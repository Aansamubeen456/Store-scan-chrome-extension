// The job engine's ground rules in the real extension (docs/DESIGN.md §4.6 step 3, §5.2): Chrome
// gives back a closed page's locks, and the next panel's start-up pauses the job it left running.
import { expect, type Page } from '@playwright/test';
import { CURSOR_VERSIONS } from '../../src/core/jobs/job';
import { pageUrl, test } from './extension';

const S1 = 'Click the Store Scan icon to connect this page.';

const heldNames = (page: Page): Promise<string[]> =>
  page.evaluate(async () =>
    ((await navigator.locks.query()).held ?? []).map((lock) => lock.name ?? ''),
  );

test('[D36] a closed panel page gives back its locks at once', async ({ context, extensionId }) => {
  const panel = await context.newPage();
  await panel.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(panel.getByText(S1)).toBeVisible();
  await panel.evaluate(() => {
    void navigator.locks.request('job:e2e', () => new Promise<void>(() => undefined));
  });
  const other = await context.newPage();
  await other.goto(pageUrl(extensionId, 'welcome/index.html'));
  await expect.poll(() => heldNames(other)).toContain('job:e2e');

  const closedAt = Date.now();
  await panel.close();
  await expect.poll(() => heldNames(other), { timeout: 5_000 }).not.toContain('job:e2e');
  // Measured from the test's side: includes the time Playwright takes to close the page.
  expect(Date.now() - closedAt).toBeLessThan(2_000);
});

test('[D37] start-up pauses a job a closed panel left running', async ({
  context,
  extensionId,
}) => {
  const first = await context.newPage();
  await first.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(first.getByText(S1)).toBeVisible();
  // A job row as a panel writes it just before it closes: running, with no one holding its lock.
  await first.evaluate(async (v) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('storescan');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('jobs', 'readwrite');
      tx.objectStore('jobs').put({
        id: 'left-running',
        type: 'catalog',
        storeKey: 'shop.example',
        scope: {},
        state: 'running',
        progress: { done: 3, unit: 'pages' },
        cursor: { v, page: 3 },
        errorSummary: { countsByReason: {}, first50: [] },
        settings: {},
        owner: {},
        extensionVersion: '0.0.1',
        createdAt: Date.now(),
        startedAt: Date.now(),
        checkpointAt: Date.now(),
        lastUsedAt: Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, CURSOR_VERSIONS.catalog);
  await first.close();

  const second = await context.newPage();
  await second.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(second.getByText(S1)).toBeVisible();
  const job = await second.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('storescan');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const row = await new Promise<{ state: string; stateReason?: string }>((resolve, reject) => {
      const request = db.transaction('jobs').objectStore('jobs').get('left-running');
      request.onsuccess = () => resolve(request.result as { state: string; stateReason?: string });
      request.onerror = () => reject(request.error);
    });
    db.close();
    return row;
  });
  expect(job).toMatchObject({ state: 'paused', stateReason: 'panel-closed' });
});
