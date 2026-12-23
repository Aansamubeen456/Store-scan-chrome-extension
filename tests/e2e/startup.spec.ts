import { readFileSync } from 'node:fs';
import { expect, test as plain, type Page } from '@playwright/test';
import { launchExtension, pageUrl, serviceWorkerOf, test } from './extension';
import { QUIET_CHROMIUM, networkAddresses, quietProfile } from './netlog';

const S1 = 'Click the Store Scan icon to connect this page.';

/** The database as the browser holds it: version, tables, keys and indexes. */
async function databaseLayout(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('storescan');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tables: Record<string, unknown> = {};
    const names = [...db.objectStoreNames];
    if (names.length > 0) {
      const tx = db.transaction(names, 'readonly');
      for (const name of names) {
        const store = tx.objectStore(name);
        const indexes: Record<string, unknown> = {};
        for (const index of [...store.indexNames]) indexes[index] = store.index(index).keyPath;
        tables[name] = { keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes };
      }
    }
    const version = db.version;
    db.close();
    return { version, tables };
  });
}

// The §7.2 table, written out here rather than imported, so the test checks the code against the
// design and not against itself.
const SCHEMA_V1 = {
  version: 1,
  tables: {
    collections: { keyPath: ['snapshotId', 'collectionId'], autoIncrement: false, indexes: {} },
    diagnostics: { keyPath: 'id', autoIncrement: false, indexes: { time: 'time' } },
    fingerprints: { keyPath: null, autoIncrement: false, indexes: {} },
    handles: { keyPath: 'name', autoIncrement: false, indexes: {} },
    hostGrants: { keyPath: 'origin', autoIncrement: false, indexes: {} },
    jobItems: {
      keyPath: ['jobId', 'seq'],
      autoIncrement: false,
      indexes: { jobPart: ['jobId', 'part'], jobStatus: ['jobId', 'status'] },
    },
    jobs: {
      keyPath: 'id',
      autoIncrement: false,
      indexes: { state: 'state', storeKey: 'storeKey' },
    },
    memberships: {
      keyPath: ['snapshotId', 'collectionId', 'productId'],
      autoIncrement: false,
      indexes: { snapshotProduct: ['snapshotId', 'productId'] },
    },
    productRecords: { keyPath: 'hash', autoIncrement: false, indexes: {} },
    snapshotProducts: {
      keyPath: ['snapshotId', 'productId'],
      autoIncrement: false,
      indexes: { hash: 'hash', snapshotFetchIndex: ['snapshotId', 'fetchIndex'] },
    },
    snapshots: {
      keyPath: 'id',
      autoIncrement: false,
      indexes: {
        deleteAfter: 'deleteAfter',
        pinned: 'pinned',
        storeKindFinished: ['storeKey', 'kind', 'finishedAt'],
      },
    },
    stores: {
      keyPath: 'storeKey',
      autoIncrement: false,
      indexes: { lastUsedAt: 'lastUsedAt', myshopifyDomain: 'myshopifyDomain' },
    },
  },
};

test('[D30] installing opens the local welcome page and stores no settings', async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  const welcomeUrl = pageUrl(extensionId, 'welcome/index.html');
  const welcome =
    context.pages().find((page) => page.url() === welcomeUrl) ??
    (await context.waitForEvent('page', (page) => page.url() === welcomeUrl));
  await expect(welcome.getByRole('heading', { name: 'Welcome to Store Scan' })).toBeVisible();
  await expect(welcome.getByText('or for stores you own or have permission to copy')).toBeVisible();
  await expect(welcome.getByRole('listitem')).toHaveCount(3);

  // Defaults apply on read (§12.1): a fresh install has nothing in storage.
  const stored = await serviceWorker.evaluate(() => chrome.storage.local.get(null));
  expect(stored).toEqual({});
});

test('[D42] the first panel opening creates the database with the §7.2 layout', async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  const panel = await context.newPage();
  await panel.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(panel.getByText(S1)).toBeVisible();

  expect(await databaseLayout(panel)).toEqual(SCHEMA_V1);
  // The version that made the data is recorded for an older version to name (D62).
  const stored = await serviceWorker.evaluate(() => chrome.storage.local.get(null));
  expect(Object.keys(stored)).toEqual(['data:madeBy']);
});

test('[D42] an open panel closes its connection when another window upgrades the database', async ({
  context,
  extensionId,
}) => {
  const panel = await context.newPage();
  await panel.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(panel.getByText(S1)).toBeVisible();

  // A newer build in another window asks for version 2. If the panel kept its connection, this
  // upgrade would wait ("blocked") instead of finishing.
  const other = await context.newPage();
  await other.goto(pageUrl(extensionId, 'welcome/index.html'));
  const outcome = await other.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const request = indexedDB.open('storescan', 2);
        request.onblocked = () => resolve('blocked');
        request.onsuccess = () => {
          request.result.close();
          resolve('upgraded');
        };
        request.onerror = () => resolve('error');
      }),
  );
  expect(outcome).toBe('upgraded');
  await expect(
    panel.getByText('Store Scan was updated in another window. Close and reopen this panel.'),
  ).toBeVisible();
});

test('[D62] data from a newer version: the panel says which version, starts nothing, deletes nothing', async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  // Data a future Store Scan 9.9.9 made: database version 2 with a row of its own.
  const other = await context.newPage();
  await other.goto(pageUrl(extensionId, 'welcome/index.html'));
  await other.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('storescan', 2);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('future').put('kept', 'row');
        };
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
        request.onerror = () => reject(request.error);
      }),
  );
  await serviceWorker.evaluate(() => chrome.storage.local.set({ 'data:madeBy': '9.9.9' }));

  const panel = await context.newPage();
  await panel.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(
    panel.getByText(
      'This data was made by a newer Store Scan (version 9.9.9). Install that version or newer.',
    ),
  ).toBeVisible();
  await expect(panel.getByText(S1)).toHaveCount(0);

  const kept = await panel.evaluate(
    () =>
      new Promise<{ version: number; row: unknown }>((resolve, reject) => {
        const request = indexedDB.open('storescan');
        request.onsuccess = () => {
          const db = request.result;
          const get = db.transaction('future').objectStore('future').get('row');
          get.onsuccess = () => {
            db.close();
            resolve({ version: db.version, row: get.result });
          };
        };
        request.onerror = () => reject(request.error);
      }),
  );
  expect(kept).toEqual({ version: 2, row: 'kept' });
});

plain(
  '[F0-acceptance] a fresh install, its welcome page and the first panel opening make zero network requests',
  // eslint-disable-next-line no-empty-pattern -- Playwright test functions take an object pattern.
  async ({}, testInfo) => {
    const netLog = testInfo.outputPath('netlog.json');
    const context = await launchExtension(
      [`--log-net-log=${netLog}`, ...QUIET_CHROMIUM],
      undefined,
      quietProfile(testInfo.outputPath('profile')),
    );
    try {
      const serviceWorker = await serviceWorkerOf(context);
      const extensionId = new URL(serviceWorker.url()).host;
      const welcomeUrl = pageUrl(extensionId, 'welcome/index.html');
      const welcome =
        context.pages().find((page) => page.url() === welcomeUrl) ??
        (await context.waitForEvent('page', (page) => page.url() === welcomeUrl));
      await expect(welcome.getByRole('heading', { name: 'Welcome to Store Scan' })).toBeVisible();

      const panel = await context.newPage();
      await panel.goto(pageUrl(extensionId, 'panel/index.html'));
      await expect(panel.getByText(S1)).toBeVisible();
    } finally {
      await context.close();
    }
    expect(networkAddresses(readFileSync(netLog, 'utf8'))).toEqual([]);
  },
);
