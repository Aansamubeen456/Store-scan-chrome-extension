// A newer version in place of an older one (SRS F0; docs/DESIGN.md §14.4): what the user saved is still
// there. Until there is a release, the older one is this build itself, under a lower number. Before a
// release, STORESCAN_PREVIOUS names the last release's ZIP (docs/qa/release.md).
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import type { Manifest } from '../../scripts/manifest';
import { releasesIn, sha256 } from '../../scripts/release';
import { STRINGS } from '../../src/shared/strings';
import { dist, pageUrl } from './extension';
import {
  clickIcon,
  closeSettings,
  heading,
  openPanelTab,
  openSettings,
  openTab,
  PAGE_SWITCHES,
  stored,
  unique,
  showSection,
} from './page-fixture';
import { STORES, startPageServer } from './server';

const S = STRINGS.settings;
const PREVIOUS = process.env['STORESCAN_PREVIOUS'];
const TABLES = ['stores', 'snapshots', 'productRecords', 'snapshotProducts', 'jobs'] as const;

/** Unpacks a release, once its hash is the one CHANGELOG.md gives for its version. */
async function unpack(path: string, folder: string): Promise<void> {
  const zip = readFileSync(path);
  const { version } = await (async () => {
    for (const entry of await new ZipReader(new Uint8ArrayReader(zip)).getEntries()) {
      if (entry.directory) continue;
      const bytes = await entry.getData(new Uint8ArrayWriter(), { useWebWorkers: false });
      mkdirSync(dirname(join(folder, entry.filename)), { recursive: true });
      writeFileSync(join(folder, entry.filename), bytes);
    }
    return JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as Manifest;
  })();
  const release = releasesIn(readFileSync('CHANGELOG.md', 'utf8')).find(
    (one) => one.version === version,
  );
  expect(sha256(zip), `the hash of ${version} in CHANGELOG.md`).toBe(release?.sha256);
}

const kept = async (panel: Page) => ({
  settings: Object.fromEntries(
    Object.entries(
      await panel.evaluate(() => chrome.storage.local.get<Record<string, unknown>>(null)),
    ).filter(([key]) => key.startsWith('setting:')),
  ),
  tables: Object.fromEntries(
    await Promise.all(
      TABLES.map(async (table) => [table, (await stored(panel, table, null)) as unknown[]]),
    ),
  ) as Record<(typeof TABLES)[number], unknown[]>,
});

/** What chrome://extensions itself uses for its switch and its Reload button. */
interface ExtensionsPage {
  developerPrivate: {
    updateProfileConfiguration(change: { inDeveloperMode: boolean }): Promise<void>;
    reload(id: string, options: { failQuietly: boolean }): Promise<void>;
  };
}

async function onExtensionsPage(
  context: BrowserContext,
  act: (id: string) => Promise<void>,
  id = '',
): Promise<void> {
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  await page.evaluate(act, id);
  await page.close();
}

/** Installed as the team does it: "Load unpacked" with Developer mode on, which Chromium remembers. */
async function loadUnpacked(context: BrowserContext, folder: string): Promise<string> {
  await onExtensionsPage(context, () =>
    (chrome as unknown as ExtensionsPage).developerPrivate.updateProfileConfiguration({
      inDeveloperMode: true,
    }),
  );
  const cdp = await context.browser()?.newBrowserCDPSession();
  // Not in Playwright's list of commands yet.
  const send = cdp?.send.bind(cdp) as unknown as (
    method: string,
    params: object,
  ) => Promise<{ id: string }>;
  return (await send('Extensions.loadUnpacked', { path: folder })).id;
}

const launch = (profile: string): Promise<BrowserContext> =>
  chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    args: PAGE_SWITCHES,
    ignoreDefaultArgs: ['--disable-extensions'],
  });

async function openPanel(context: BrowserContext, id: string): Promise<Page> {
  const panel = await context.newPage();
  await panel.goto(pageUrl(id, 'panel/index.html'));
  await expect(panel.getByRole('heading', { name: STRINGS.appName })).toBeVisible();
  return panel;
}

const versionOf = (panel: Page): Promise<string> =>
  panel.evaluate(() => chrome.runtime.getManifest().version);

test('[D61] [D22] [F0] an update in the same folder keeps the history and the settings', async () => {
  test.slow();
  const work = mkdtempSync(join(tmpdir(), 'storescan-upgrade-'));
  const [folder, profile] = [join(work, 'extension'), join(work, 'profile')];
  const server = await startPageServer();
  let context: BrowserContext | null = null;
  try {
    if (PREVIOUS === undefined) cpSync(dist, folder, { recursive: true });
    else await unpack(PREVIOUS, folder);
    context = await launch(profile);
    const id = await loadUnpacked(context, folder);
    const panel = await openPanelTab(context, id);
    const older = await versionOf(panel);
    const requests = await openSettings(panel, S.groups.requests);
    await requests.getByLabel(S.labels.politeness).selectOption('gentle');
    await closeSettings(panel);
    const url = unique(server.url(STORES.online, '/store.html'));
    await openTab(context, url);
    await clickIcon(context, id, url);
    await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
    await showSection(panel, 'products');
    await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
    await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
    const before = await kept(panel);
    expect(before.settings).toEqual({ 'setting:politeness': 'gentle' });
    expect(before.tables.productRecords.length).toBeGreaterThan(0);

    // The folder is emptied first, as docs/install.md says, then Reload.
    rmSync(folder, { recursive: true });
    cpSync(dist, folder, { recursive: true });
    if (PREVIOUS === undefined) {
      const path = join(folder, 'manifest.json');
      const manifest = JSON.parse(readFileSync(path, 'utf8')) as Manifest;
      writeFileSync(path, JSON.stringify({ ...manifest, version: `${manifest.version}.1` }));
    }
    await onExtensionsPage(
      context,
      (one) =>
        (chrome as unknown as ExtensionsPage).developerPrivate.reload(one, { failQuietly: true }),
      id,
    );

    for (const start of ['after Reload', 'after a restart']) {
      if (start === 'after a restart') {
        await context.close();
        context = await launch(profile);
      }
      const after = await openPanel(context, id);
      expect((await versionOf(after)).localeCompare(older, 'en', { numeric: true }), start).toBe(1);
      await after.locator('.history > summary').click();
      await expect(after.getByText('shop.test').first()).toBeVisible();
      expect(await kept(after), start).toEqual(before);
      // The first-run page is for a first run.
      expect(
        context.pages().some((page) => page.url().includes('/welcome/')),
        start,
      ).toBe(false);
    }
  } finally {
    await context?.close();
    await server.close();
    rmSync(work, { recursive: true, force: true });
  }
});
