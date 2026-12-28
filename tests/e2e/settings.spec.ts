// The Settings screen in the real extension (SRS F14; docs/DESIGN.md §12.1, §12.4): every setting on it,
// saved on this computer and nowhere else; the settings as a file, which never applies unseen; the way
// back to the defaults; light and dark; the log; the shortcut; and About.
import { writeFile } from 'node:fs/promises';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { SETTING_KEYS } from '../../src/core/settings/schema';
import { STRINGS } from '../../src/shared/strings';
import { violations } from './axe';
import { pageUrl } from './extension';
import {
  clickIcon,
  closeSettings,
  heading,
  noteNames,
  openSettings,
  openTab,
  savedFiles,
  stored,
  test,
  unique,
  showSection,
} from './page-fixture';
import { STORES, type PageServer } from './server';

const S = STRINGS.settings;
const F = S.file;
const L = S.log;
const groups = [
  ...Object.values(S.groups),
  S.shortcut.heading,
  F.heading,
  S.reset.heading,
  S.about.heading,
];

const inStorage = (panel: Page): Promise<Record<string, unknown>> =>
  panel.evaluate(() => chrome.storage.local.get(null));
const settingsIn = async (panel: Page): Promise<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(await inStorage(panel)).filter(([key]) => key.startsWith('setting:')),
  );

async function loadedStore(
  context: BrowserContext,
  extensionId: string,
  panel: Page,
  server: PageServer,
): Promise<void> {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await showSection(panel, 'products');
  await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
  await expect(panel.getByText(STRINGS.catalog.complete)).toBeVisible();
}

/** Gives this file to the file window that `press` opens. */
async function choose(panel: Page, path: string, press: () => Promise<void>): Promise<void> {
  const chooser = panel.waitForEvent('filechooser');
  await panel.evaluate(() => undefined);
  await press();
  await (await chooser).setFiles(path);
}

test('[F14] [F14-acceptance] every setting is on the screen, saved on this computer only, and followed by other windows', async ({
  context,
  extensionId,
  panel,
}) => {
  // With the keyboard alone: into Settings, and to its first group.
  await panel.getByRole('button', { name: S.open, exact: true }).focus();
  await panel.keyboard.press('Enter');
  await expect(heading(panel, S.heading)).toBeFocused();
  const first = panel.locator('summary', { hasText: S.groups.general });
  await expect(first).toBeVisible();
  await panel.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await expect(panel.getByText(STRINGS.notConnected)).toBeHidden();

  for (const group of groups) await openSettings(panel, group);
  const settings = panel.locator('.settings');
  // Every setting has its control: those with a choice, a number, a text or a tick, and the reset's own.
  await expect(settings.locator('select, input:not([type="file"])')).toHaveCount(
    SETTING_KEYS.length + 1,
  );
  for (const colorScheme of ['light', 'dark'] as const) {
    await panel.emulateMedia({ colorScheme });
    expect(await violations(panel)).toEqual([]);
  }
  // Opening it stores nothing.
  expect(await settingsIn(panel)).toEqual({});

  const other = await context.newPage();
  await other.goto(pageUrl(extensionId, 'panel/index.html'));
  const theirs = await openSettings(other, S.groups.requests);

  await settings.getByLabel(S.labels.storeConcurrency).fill('9');
  await expect(theirs.getByLabel(S.labels.storeConcurrency)).toHaveValue('4');
  await settings.getByLabel(S.labels.storeConcurrency).fill('2');
  await expect(theirs.getByLabel(S.labels.storeConcurrency)).toHaveValue('2');
  await settings.getByLabel(S.labels.politeness).selectOption('gentle');
  await expect(theirs.getByLabel(S.labels.politeness)).toHaveValue('gentle');
  await settings.getByLabel(STRINGS.export.shopify.target).fill('eur');
  await settings.getByLabel(STRINGS.screenshots.caption).check();
  // A safety choice says what it means, where it is made.
  const risk = settings.getByText(S.riskNow(S.risks.csvStatus));
  await expect(risk).toHaveCount(0);
  await settings.getByLabel(S.labels.csvStatus).selectOption('active');
  await expect(risk).toBeVisible();
  await expect
    .poll(() => settingsIn(panel))
    .toEqual({
      'setting:storeConcurrency': 2,
      'setting:politeness': 'gentle',
      'setting:targetCurrency': 'EUR',
      'setting:captionStrip': true,
      'setting:csvStatus': 'active',
    });
  // Never through Google's servers (P3).
  expect(await panel.evaluate(() => chrome.storage.sync.get(null))).toEqual({});

  await closeSettings(panel);
  await expect(panel.getByRole('button', { name: S.open, exact: true })).toBeFocused();
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  // The way to the saved stores.
  await (
    await openSettings(panel, S.groups.history)
  )
    .getByRole('button', { name: S.openHistory })
    .click();
  await expect(panel.locator('.history > summary')).toBeFocused();
  await expect(panel.getByText(STRINGS.history.uninstall)).toBeVisible();
});

test('[F14] [F14-acceptance] a settings file says what it changes, the riskier changes first, and waits for a yes', async ({
  panel,
}, testInfo) => {
  const requests = await openSettings(panel, S.groups.requests);
  await requests.getByLabel(S.labels.askBeforeImages).fill('40');
  await requests.getByLabel(S.labels.storeConcurrency).fill('1');
  const names = await noteNames(panel);
  const file = await openSettings(panel, F.heading);
  const answer = file.getByRole('status');
  await file.getByRole('button', { name: F.save }).click();
  await expect(answer).toHaveText(new RegExp(`^${F.saved('')}`));
  expect((await names())[0]).toMatch(/^StoreScan\/settings_[\d-]+\.json$/);
  const [text = ''] = await savedFiles(panel);
  const saved = JSON.parse(text) as { settings: Record<string, unknown>; urlRules: unknown[] };
  expect(saved.settings).toMatchObject({ askBeforeImages: 40, storeConcurrency: 1 });

  // The same file, made worse by hand.
  const path = testInfo.outputPath('settings.json');
  Object.assign(saved.settings, {
    storeConcurrency: 999,
    csvStatus: 'active',
    appearance: 'dark',
    imageQuality: 'best',
    unknown: true,
  });
  saved.urlRules.push({
    id: 'r1',
    name: 'Big ones',
    find: '-small',
    replace: '',
    on: true,
    where: { by: 'sites', sites: ['pictures.test'] },
  });
  await writeFile(path, JSON.stringify(saved));
  const before = await settingsIn(panel);
  await file.getByRole('button', { name: F.open }).focus();
  const open = () => choose(panel, path, () => panel.keyboard.press('Enter'));
  await open();
  const question = file.getByRole('group', { name: F.open });
  await expect(question.getByRole('button', { name: F.cancel })).toBeFocused();
  await expect(question.getByRole('listitem')).toHaveText([
    S.change(S.labels.storeConcurrency, '4', '1', S.risks.storeConcurrency),
    S.change(S.labels.csvStatus, 'Active', 'Draft', S.risks.csvStatus),
    F.rule('Big ones', S.rules.where('pictures.test'), true, false),
    S.change(S.labels.appearance, 'Dark', S.options.appearance.system, null),
  ]);
  expect(await violations(panel)).toEqual([]);
  await question.getByRole('button', { name: F.cancel }).press('Enter');
  expect(await settingsIn(panel)).toEqual(before);
  await expect(file.getByRole('button', { name: F.open })).toBeFocused();

  await open();
  await question.getByRole('button', { name: F.apply }).click();
  await expect(answer).toHaveText(F.applied);
  expect(await settingsIn(panel)).toEqual({
    ...before,
    'setting:storeConcurrency': 4,
    'setting:csvStatus': 'active',
    'setting:appearance': 'dark',
  });
  const images = await openSettings(panel, S.groups.images);
  await expect(images.getByLabel(STRINGS.urlRules.turnOn('Big ones'))).toBeChecked();
  await images.getByRole('button', { name: STRINGS.urlRules.remove('Big ones') }).click();
  await expect(images.getByText(STRINGS.urlRules.none)).toBeVisible();
  await expect(images.getByRole('group', { name: STRINGS.urlRules.list })).toBeFocused();

  await writeFile(path, '{"meta":{"format":"store-scan-history"}}');
  await choose(panel, path, () => file.getByRole('button', { name: F.open }).click());
  await expect(answer).toHaveText(F.notSettings);

  // Back to the defaults: one group first, then the rest.
  const reset = await openSettings(panel, S.reset.heading);
  await reset.getByLabel(S.reset.what).selectOption({ label: S.groups.export });
  await reset.getByRole('button', { name: S.reset.button }).click();
  const sure = reset.getByRole('group', { name: S.reset.button });
  await expect(sure.getByRole('listitem')).toHaveText([
    S.change(S.labels.csvStatus, 'Draft', 'Active', null),
  ]);
  await expect(sure.getByRole('button', { name: F.cancel })).toBeFocused();
  await sure.getByRole('button', { name: S.reset.confirm }).click();
  await expect(reset.getByRole('status')).toHaveText(S.reset.done);
  await expect(reset.getByRole('button', { name: S.reset.button })).toBeFocused();
  expect(Object.keys(await settingsIn(panel)).toSorted()).toEqual([
    'setting:appearance',
    'setting:askBeforeImages',
    'setting:storeConcurrency',
  ]);
  await reset.getByRole('button', { name: S.reset.button }).click();
  await expect(reset.getByRole('status')).toHaveText(S.reset.nothing);
  await reset.getByLabel(S.reset.what).selectOption({ label: S.reset.all });
  await reset.getByRole('button', { name: S.reset.button }).click();
  await sure.getByRole('button', { name: S.reset.confirm }).click();
  await expect.poll(() => settingsIn(panel)).toEqual({});
  await expect(requests.getByLabel(S.labels.askBeforeImages)).toHaveValue('500');
});

test('[F14] [F7] light, dark and formatted descriptions are as the user chose, wherever they show', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  test.slow();
  await panel.emulateMedia({ colorScheme: 'light' });
  await loadedStore(context, extensionId, panel, server);
  const colourOf = (page: Page): Promise<string> =>
    page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const [light, dark] = ['rgb(247, 244, 241)', 'rgb(22, 20, 18)'];
  expect(await colourOf(panel)).toBe(light);

  // What is typed on the page's own view is still there afterwards, and its jobs go on.
  const search = panel.getByLabel(STRINGS.browse.search);
  await search.fill('product 1');
  await (
    await openSettings(panel, S.groups.general)
  )
    .getByLabel(S.labels.appearance)
    .selectOption('dark');
  await expect.poll(() => colourOf(panel)).toBe(dark);
  await (
    await openSettings(panel, S.groups.products)
  )
    .getByLabel(S.labels.descriptionView)
    .selectOption('formatted');
  await closeSettings(panel);
  await expect(search).toHaveValue('product 1');

  await panel.getByRole('button', { name: 'Fixture product 1', exact: true }).click();
  await expect(
    panel.getByRole('button', { name: STRINGS.browse.detail.formatted }),
  ).toHaveAttribute('aria-pressed', 'true');
  const frame = panel.frameLocator('iframe.browse__frame').locator('body');
  await expect(frame).not.toBeEmpty();
  // Light letters on the panel's dark, inside the frame too.
  const letters = await frame.evaluate((body) => getComputedStyle(body).color);
  expect(letters).toBe('rgb(255, 255, 255)');

  const welcome = await context.newPage();
  await welcome.emulateMedia({ colorScheme: 'light' });
  await welcome.goto(pageUrl(extensionId, 'welcome/index.html'));
  expect(await colourOf(welcome)).toBe(dark);
  await panel.reload();
  await expect(panel.getByRole('heading', { name: STRINGS.appName })).toBeVisible();
  expect(await colourOf(panel)).toBe(dark);

  await panel.emulateMedia({ colorScheme: 'dark' });
  await (
    await openSettings(panel, S.groups.general)
  )
    .getByLabel(S.labels.appearance)
    .selectOption('light');
  await expect.poll(() => colourOf(panel)).toBe(light);
  await expect.poll(() => colourOf(welcome)).toBe(light);
});

/** Writes log entries the way the panel does, an hour apart, the newest last. */
const logEntries = (panel: Page, count: number): Promise<void> =>
  panel.evaluate(
    (n) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('storescan');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('diagnostics', 'readwrite');
          for (let at = 1; at <= n; at += 1) {
            tx.objectStore('diagnostics').put({
              id: `e${at}`,
              time: Date.now() - (n - at) * 60_000,
              area: 'store',
              code: 'meta.changed',
              storeDomain: `shop${at}.test`,
            });
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    count,
  );

test('[F14] the log can be read, saved and cleared, and is sent nowhere', async ({ panel }) => {
  const sent: string[] = [];
  panel.on('request', (request) => {
    if (!/^(?:blob|data|chrome-extension):/.test(request.url())) sent.push(request.url());
  });
  await logEntries(panel, 105);
  const names = await noteNames(panel);
  const log = await openSettings(panel, S.groups.diagnostics);
  await expect(log.getByText(L.count(105))).toBeVisible();
  await expect(log.getByText(L.about)).toBeVisible();
  await log.locator('summary', { hasText: L.show }).click();
  await expect(log.getByRole('listitem')).toHaveCount(100);
  await expect(log.getByRole('listitem').first()).toContainText('meta.changed shop105.test');
  await expect(log.getByText(L.newest(100))).toBeVisible();
  expect(await violations(panel)).toEqual([]);

  await log.getByRole('button', { name: L.save }).click();
  await expect(log.getByText(new RegExp(`^${F.saved('')}`))).toBeVisible();
  expect((await names())[0]).toMatch(/^StoreScan\/diagnostics-log_[\d-]+\.json$/);
  const [text = ''] = await savedFiles(panel);
  const file = JSON.parse(text) as { entries: Record<string, unknown>[] };
  expect(file.entries).toHaveLength(105);
  expect(file.entries[0]).toEqual({
    time: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/) as unknown,
    area: 'store',
    code: 'meta.changed',
    storeDomain: 'shop105.test',
  });

  await log.getByRole('button', { name: L.clear }).click();
  await expect(log.getByRole('button', { name: STRINGS.history.cancel })).toBeFocused();
  await log.getByRole('button', { name: STRINGS.history.confirmDelete }).click();
  await expect(log.getByText(L.count(0))).toBeVisible();
  expect(await stored(panel, 'diagnostics', null)).toEqual([]);
  expect(sent).toEqual([]);
});

test('[F14] [F0] [F15] [D31] the shortcut, and About: version, privacy, licences and the first-run notice', async ({
  context,
  panel,
}) => {
  const shortcut = await openSettings(panel, S.shortcut.heading);
  await expect(shortcut.getByText(S.shortcut.now('Alt+Shift+S'))).toBeVisible();
  await shortcut.getByRole('button', { name: S.shortcut.change }).click();
  await expect
    .poll(() => context.pages().map((page) => page.url()))
    .toContain('chrome://extensions/shortcuts');

  await panel.bringToFront();
  const about = await openSettings(panel, S.about.heading);
  const version = await panel.evaluate(() => chrome.runtime.getManifest().version);
  await expect(about.getByText(S.about.version(version))).toBeVisible();
  await expect(about.getByText(S.about.privacy)).toBeVisible();
  await expect(about.getByText(S.about.requests)).toBeVisible();
  // The app list in use and its last check (F15).
  await expect(about.getByText(/^Version \d+ of .* came with Store Scan\./)).toBeVisible();
  await expect(about.getByText(STRINGS.appList.never)).toBeVisible();
  await about.locator('summary', { hasText: S.about.licences }).click();
  const licences = about.getByRole('region', { name: S.about.licences });
  await expect(licences).toContainText('react-dom');
  await expect(licences).toContainText('Permission is hereby granted, free of charge');
  expect(await violations(panel)).toEqual([]);

  const opened = context.waitForEvent('page');
  await about.getByRole('button', { name: S.about.notice }).click();
  await expect((await opened).getByRole('heading', { name: STRINGS.welcomeTitle })).toBeVisible();
});

test('[F14] an extension without a shortcut says so', async ({ panel }) => {
  await panel.evaluate(() => {
    chrome.commands.getAll = (() =>
      Promise.resolve([
        { name: '_execute_action', shortcut: '' },
      ])) as typeof chrome.commands.getAll;
  });
  const shortcut = await openSettings(panel, S.shortcut.heading);
  await expect(shortcut.getByText(S.shortcut.none)).toBeVisible();
});
