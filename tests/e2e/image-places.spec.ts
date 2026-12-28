// Where saved images go, whose sites they may come from, and what a finished job still offers (SRS
// F11; docs/DESIGN.md §9.4, §9.6, §12.2), in the real extension. Two of Chrome's own windows can't be
// clicked by a test: its permission question and its folder picker. Stand-ins answer those here; the
// folder they give is a real one, in the browser's private file system.
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import {
  clickIcon,
  closeSettings,
  heading,
  noteNames,
  openSettings,
  openTab,
  savedBytes,
  test,
  unique,
  showSection,
} from './page-fixture';
import { ELSEWHERE, IMAGES, PNG, STORES, type PageServer } from './server';

const I = STRINGS.images;
const SITE = 'img.test';

test.afterEach(({ server }) => {
  server.moveElsewhere(null);
  server.missing.clear();
});

/** What Chrome was asked for, and whether the click was still being handled then. */
interface Asked {
  origins: string[];
  inClick: boolean;
}

/** Chrome's permissions as a test plays them; the panel starts anew so that it meets them. */
async function playPermissions(panel: Page, answer: boolean): Promise<() => Promise<Asked[]>> {
  await panel.addInitScript((granted) => {
    const has = new Set<string>();
    const asked: Asked[] = [];
    const added: ((now: object) => void)[] = [];
    const removed: ((now: object) => void)[] = [];
    Object.assign(window, { asked });
    const of = ({ origins = [] }: chrome.permissions.Permissions): string[] => origins;
    const stub = {
      getAll: () => Promise.resolve({ permissions: [], origins: [...has] }),
      contains: (what: chrome.permissions.Permissions) =>
        Promise.resolve(of(what).every((origin) => has.has(origin))),
      request: (what: chrome.permissions.Permissions) => {
        // \`event\` is set only while the browser is in the click's handler: after any \`await\`, or a
        // timer, it is gone, and Chrome would refuse to ask.
        asked.push({ origins: of(what), inClick: window.event?.type === 'click' });
        if (!granted) return Promise.resolve(false);
        const fresh = of(what).filter((origin) => !has.has(origin));
        for (const origin of fresh) has.add(origin);
        setTimeout(() => added.forEach((tell) => tell({ origins: fresh })), 0);
        return Promise.resolve(true);
      },
      remove: (what: chrome.permissions.Permissions) => {
        for (const origin of of(what)) has.delete(origin);
        setTimeout(() => removed.forEach((tell) => tell({ origins: of(what) })), 0);
        return Promise.resolve(true);
      },
      onAdded: { addListener: (tell: () => void) => added.push(tell), removeListener: () => 0 },
      onRemoved: { addListener: (tell: () => void) => removed.push(tell), removeListener: () => 0 },
    };
    Object.defineProperty(chrome, 'permissions', { value: stub, configurable: true });
  }, answer);
  await panel.reload();
  await expect(panel.getByRole('heading', { name: STRINGS.appName })).toBeVisible();
  return () => panel.evaluate(() => (window as unknown as { asked: Asked[] }).asked);
}

/** The store's products loaded, and the "Save images" dialog open for all of them. */
async function openDialog(
  context: BrowserContext,
  extensionId: string,
  panel: Page,
  server: PageServer,
) {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  const list = panel.locator('.browse');
  await list.getByRole('button', { name: I.open, exact: true }).click();
  const dialog = list.getByRole('region', { name: I.heading });
  await expect(dialog.getByText(I.count(4))).toBeVisible();
  return dialog;
}

const ended = (panel: Page, how: 'completed' | 'completed_with_gaps') =>
  // "Finished" is also how "Finished with gaps" begins.
  panel.getByText(new RegExp(`${STRINGS.jobs.images} — ${STRINGS.jobs.state[how]}(?! with)`));
const siteList = (panel: Page) => openSettings(panel, STRINGS.settings.groups.siteAccess);
/** A stand-in for Chrome's folder picker; \`files\` reads what is in the folder it gave. */
async function playPicker(panel: Page): Promise<() => Promise<Record<string, string>>> {
  await panel.evaluate(async () => {
    const all = await navigator.storage.getDirectory();
    const folder = await all.getDirectoryHandle('My pictures', { create: true });
    Object.assign(window, { folder, showDirectoryPicker: () => Promise.resolve(folder) });
  });
  return () =>
    panel.evaluate(async () => {
      const found: Record<string, string> = {};
      const read = async (from: FileSystemDirectoryHandle, path: string): Promise<void> => {
        for await (const [name, handle] of from as unknown as AsyncIterable<
          [string, FileSystemDirectoryHandle | FileSystemFileHandle]
        >) {
          if (handle.kind === 'directory') await read(handle, `${path}${name}/`);
          else {
            const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
            found[`${path}${name}`] = btoa(
              Array.from(bytes, (b) => String.fromCharCode(b)).join(''),
            );
          }
        }
      };
      await read((window as unknown as { folder: FileSystemDirectoryHandle }).folder, '');
      return found;
    });
}

test('[F11] [D57] an image on another site: Chrome is asked inside the click, for that site only', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const site = server.url(SITE, '').replace(/\/$/, '');
  server.moveElsewhere(`${site}${ELSEWHERE.picture}`);
  const asked = await playPermissions(panel, true);
  await noteNames(panel);
  const dialog = await openDialog(context, extensionId, panel, server);
  const others = dialog.getByRole('group', { name: I.otherSites.heading(1) });
  await expect(others.getByText(new URL(site).host, { exact: true })).toBeVisible();
  // Said before Chrome asks, and with the user's own way out.
  await expect(others.getByText(I.otherSites.asks)).toBeVisible();
  await expect(others.getByText(I.otherSites.cookies)).toBeVisible();
  await expect(others.getByLabel(I.otherSites.remember)).not.toBeChecked();

  await dialog.getByRole('button', { name: I.start, exact: true }).click();
  await expect(ended(panel, 'completed')).toBeVisible();
  expect(await asked()).toEqual([{ origins: [`${site}/*`], inClick: true }]);
  await expect(panel.getByText(/^In Downloads\/StoreScan\/shop\.test/)).toHaveCount(1);
  // Not remembered: gone with the job.
  await expect((await siteList(panel)).getByText(STRINGS.siteAccess.none)).toBeVisible();
  await closeSettings(panel);

  // Remembered: it stays until the user revokes it, and isn't asked about again.
  await dialog.getByLabel(I.otherSites.remember).check();
  await dialog.getByRole('button', { name: I.start, exact: true }).click();
  await expect(ended(panel, 'completed')).toHaveCount(2);
  await expect(others.getByText(I.otherSites.asks)).toHaveCount(0);
  const list = await siteList(panel);
  await expect(list.getByText(site)).toBeVisible();
  await list.getByRole('button', { name: STRINGS.siteAccess.revokeOne(site) }).click();
  await expect(list.getByText(STRINGS.siteAccess.none)).toBeVisible();
  // Its button is gone, the keyboard's place isn't.
  await expect(list.getByRole('group', { name: STRINGS.siteAccess.heading })).toBeFocused();
  await closeSettings(panel);
  await expect(others.getByText(I.otherSites.asks)).toBeVisible();
});

test('[F11] access refused: Chrome saves that image itself, and one that is no image can be deleted', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  server.moveElsewhere(server.url(SITE, ELSEWHERE.picture));
  await playPermissions(panel, false);
  const names = await noteNames(panel);
  const dialog = await openDialog(context, extensionId, panel, server);
  await dialog.getByRole('button', { name: I.start, exact: true }).click();
  await expect(ended(panel, 'completed')).toBeVisible();
  const saved = await names();
  expect(saved.filter((name) => name.endsWith('.zip'))).toHaveLength(1);
  expect(saved.filter((name) => name.endsWith('/fixture-product-4/photo.png'))).toHaveLength(1);
  const files = await savedBytes(panel);
  expect(files.some((bytes) => Buffer.from(bytes).equals(PNG))).toBe(true);

  // The address turns out to be a page.
  server.moveElsewhere(server.url(SITE, ELSEWHERE.page));
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  const list = panel.locator('.browse');
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
  await expect
    .poll(async () => {
      const open = list.getByRole('button', { name: I.open, exact: true });
      return (await open.getAttribute('aria-expanded')) === 'false';
    })
    .toBe(true);
  await list.getByRole('button', { name: I.open, exact: true }).click();
  await list
    .getByRole('region', { name: I.heading })
    .getByRole('button', { name: I.start, exact: true })
    .click();
  await expect(ended(panel, 'completed_with_gaps')).toBeVisible();
  const before = (await savedBytes(panel)).length;
  const remove = panel.getByRole('button', { name: I.deleteStrays(1) });
  await remove.click();
  await expect(remove).toHaveCount(0);
  const left = await panel.evaluate(
    async () => (await chrome.downloads.search({ state: 'complete', exists: true })).length,
  );
  expect(left).toBe(before - 1);
});

test('[F11] single files in a folder the user chose, which the next job remembers', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  const folder = await playPicker(panel);
  const dialog = await openDialog(context, extensionId, panel, server);
  await dialog.getByLabel(I.otherSites.leaveOut).check();
  await dialog.getByLabel(I.delivery).selectOption({ label: I.deliveries.individual });
  await dialog.getByLabel(I.location).selectOption({ label: I.locations.folder });
  const start = dialog.getByRole('button', { name: I.startSingles, exact: true });
  await expect(dialog.getByText(I.noFolder)).toBeVisible();
  await expect(start).toBeDisabled();
  // Chosen in Settings, the open dialog has it too (F14).
  const settings = await openSettings(panel, STRINGS.settings.groups.images);
  await expect(settings.getByLabel(I.location)).toHaveValue('folder');
  await settings.getByRole('button', { name: I.chooseFolder }).click();
  await expect(settings.getByText(I.chosen('My pictures'))).toBeVisible();
  await closeSettings(panel);
  await expect(dialog.getByText(I.chosen('My pictures'))).toBeVisible();
  await start.click();
  await expect(ended(panel, 'completed_with_gaps')).toBeVisible();
  // Nothing went through Chrome's downloads.
  expect(await names()).toEqual([]);
  const files = await folder();
  const inside = (path: string): string => path.split('/').slice(3).join('/');
  expect(Object.keys(files).map(inside).toSorted()).toEqual([
    'fixture-product-1/fixture-1.png',
    'fixture-product-2/no-cors.png',
    'fixture-product-3/fetch-only.png',
    expect.stringMatching(/_manifest\.csv$/),
    expect.stringMatching(/_report\.txt$/),
  ]);
  const [first = ''] = Object.entries(files)
    .filter(([path]) => path.endsWith('fixture-1.png'))
    .map(([, bytes]) => bytes);
  expect(first).toBe(PNG.toString('base64'));
  await expect(panel.getByText(/^In My pictures\/StoreScan\/shop\.test/)).toBeVisible();

  // The row says where, and never "in your Downloads folder".
  await expect(panel.getByText(I.saved(''))).toHaveCount(2);
  await expect(panel.getByText(STRINGS.export.saved(''))).toHaveCount(0);

  // Closed and opened again, the dialog still knows it.
  const open = panel.locator('.browse').getByRole('button', { name: I.open, exact: true });
  await open.click();
  await expect(dialog).toHaveCount(0);
  await open.click();
  await expect(dialog.getByText(I.chosen('My pictures'))).toBeVisible();
});

test('[F11] "Retry failed" saves what is there by now, beside the first files', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  server.missing.add(IMAGES.fetchOnly);
  const names = await noteNames(panel);
  const dialog = await openDialog(context, extensionId, panel, server);
  await dialog.getByLabel(I.otherSites.leaveOut).check();
  await dialog.getByRole('button', { name: I.start, exact: true }).click();
  await expect(ended(panel, 'completed_with_gaps')).toBeVisible();
  const [zip = ''] = await names();
  const retry = panel.getByRole('button', { name: I.retry(1) });
  await expect(retry).toBeVisible();
  server.missing.clear();
  await retry.click();
  await expect(ended(panel, 'completed')).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect((await names())[2]).toBe(zip.replace(/\.zip$/, '_retry.zip'));
  // The one image left out stays left out: that was the user's choice, not a failure.
  const csv = (await savedBytes(panel)).map((bytes) => new TextDecoder().decode(bytes));
  expect(csv.some((text) => text.includes(I.report.retry))).toBe(true);
});
