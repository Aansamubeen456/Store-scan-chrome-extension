// Theme detection in the real extension (SRS F3, F15; docs/DESIGN.md §4.6 step 2): the bundled
// theme list seeded at start-up and kept when a newer copy is stored, F3's labels with their
// sources, and only a list entry giving an official name and a Theme Store link.
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { clickIcon, heading, openTab, stored, test, unique } from './page-fixture';
import { STORES } from './server';

const BUNDLED = (JSON.parse(readFileSync('data/fingerprints.json', 'utf8')) as { version: number })
  .version;
const PAGE = STRINGS.profile.source.page;
const LIST = STRINGS.theme.listSource;

const theme = (panel: Page) => panel.getByRole('region', { name: STRINGS.theme.heading });

async function visit(panel: Page, extensionId: string, url: string): Promise<void> {
  const context = panel.context();
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
}

/** Stores a list as if an update had arrived (F15, M3), written from the panel page. */
const storeList = (panel: Page, list: unknown) =>
  panel.evaluate(
    (value) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('storescan');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('fingerprints', 'readwrite');
          tx.objectStore('fingerprints').put(
            { list: value, source: 'updated', storedAt: Date.now() },
            'active',
          );
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    list,
  );

test('[F3] [F15] [D68] a Theme Store theme: what it reports, its official name and link, an update', async ({
  extensionId,
  panel,
  server,
}) => {
  // Start-up seeded the bundled list (§4.6 step 2). The connect prompt shows once it is done.
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  expect(await stored(panel, 'fingerprints', 'active')).toMatchObject({
    source: 'bundled',
    list: {
      version: BUNDLED,
      themes: [{ themeStoreId: 887 }, { themeStoreId: 849 }, { themeStoreId: 2481 }],
    },
  });

  // A newer copy, checked today, so "Update available" doesn't depend on the day the test runs.
  // Its developer name is the test's own, to show which copy labelled the theme.
  const today = new Date().toISOString().slice(0, 10);
  await storeList(panel, {
    version: BUNDLED,
    publishedAt: today,
    compatibleExtensionVersions: { min: '0.0.1' },
    apps: [],
    themes: [
      {
        themeStoreId: 887,
        schemaName: 'Dawn',
        name: 'Dawn',
        developer: 'Test Developer',
        url: 'https://themes.shopify.com/themes/dawn',
        latestVersion: '16.2.0',
        checkedAt: today,
      },
    ],
  });
  await panel.reload();
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  // Start-up keeps a stored copy at least as new as the bundled one.
  expect(await stored(panel, 'fingerprints', 'active')).toMatchObject({
    source: 'updated',
    list: { version: BUNDLED },
  });

  await visit(panel, extensionId, unique(server.url(STORES.online, '/store.html')));
  await expect(heading(panel, STRINGS.theme.heading)).toBeVisible();
  await expect(theme(panel).locator('li')).toHaveText([
    `${STRINGS.theme.reports('Dawn', '15.0.0')} (${PAGE})`,
    `${STRINGS.theme.themeStore('Dawn', 'Test Developer')} (${LIST}) ${STRINGS.theme.themeStoreLink}`,
    `${STRINGS.theme.renamed('Copy of Dawn')} (${PAGE})`,
    `${STRINGS.theme.update('15.0.0', '16.2.0')} (${LIST})`,
  ]);
  await expect(theme(panel).locator('li').first()).toHaveAttribute(
    'title',
    STRINGS.profile.sourceTitle.page,
  );
  await expect(theme(panel).locator('li').nth(1)).toHaveAttribute(
    'title',
    STRINGS.theme.listSourceTitle(today),
  );
  const link = theme(panel).getByRole('link', { name: STRINGS.theme.themeStoreLink });
  await expect(link).toHaveAttribute('href', 'https://themes.shopify.com/themes/dawn');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noreferrer');
  await expect(theme(panel).getByText(STRINGS.theme.served, { exact: true })).toBeVisible();

  // The saved profile records which list was in use (F15); the labels themselves aren't stored.
  await expect
    .poll(() => stored(panel, 'snapshots', null))
    .toMatchObject([
      { fingerprintVersion: BUNDLED, profile: { theme: { value: { themeStoreId: 887 } } } },
    ]);
});

test('[F3] [F3-acceptance] a renamed copy installed outside the Theme Store, not the live theme: neutral labels', async ({
  extensionId,
  panel,
  server,
}) => {
  await visit(panel, extensionId, unique(server.url(STORES.online, '/dev-theme.html')));
  await expect(heading(panel, STRINGS.theme.heading)).toBeVisible();
  await expect(theme(panel).locator('li')).toHaveText([
    `${STRINGS.theme.reports('Dawn', '15.4.1')} (${PAGE})`,
    `${STRINGS.theme.outside} (${PAGE})`,
    `${STRINGS.theme.renamed('Shop theme 2026')} (${PAGE})`,
    `${STRINGS.theme.notLive('development')} (${PAGE})`,
  ]);
  // No list entry, so no official name and no link (F3 acceptance).
  await expect(theme(panel).getByRole('link')).toHaveCount(0);
});

test('[F3] a headless store has no Online Store theme, even with no profile to show', async ({
  extensionId,
  panel,
  server,
}) => {
  // Shopify's Oxygen files and no `window.Shopify`: headless, with no value for a profile card.
  await visit(panel, extensionId, unique(server.url(STORES.hydrogen, '/headless.html')));
  await expect(heading(panel, STRINGS.storeHeadless.confirmed)).toBeVisible();
  await expect(heading(panel, STRINGS.profile.heading)).toHaveCount(0);
  await expect(theme(panel).locator('li')).toHaveText([STRINGS.theme.headless]);
  await expect(theme(panel).getByText(STRINGS.theme.served)).toHaveCount(0);
});
