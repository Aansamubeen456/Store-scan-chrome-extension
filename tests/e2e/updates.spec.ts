// App-list updates in the real extension (SRS F0's question, F15; docs/DESIGN.md §11.5, §13.5). The
// package has no address of its own to test against, so this file builds one more copy with an
// address and a key of the test's own (vite.config.ts), into a temporary folder. The host is
// answered by the test; the last test lets requests out, to a name that leads nowhere.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { tampered, testList, testSigner, type TestSigner } from '../unit/signing';
import { violations } from './axe';
import { launchExtension, pageUrl, serviceWorkerOf } from './extension';
import { networkAddresses, QUIET_CHROMIUM, quietProfile } from './netlog';
import { openSettings } from './page-fixture';

const W = STRINGS.appList;
const BUNDLED = (JSON.parse(readFileSync('data/fingerprints.json', 'utf8')) as { version: number })
  .version;
const HOST = 'list.test';
const FOLDER = `https://${HOST}/app-list/`;

interface Built {
  folder: string;
  signer: TestSigner;
}

const test = base.extend<object, { built: Built }>({
  built: [
    // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take an object pattern.
    async ({}, use) => {
      const work = mkdtempSync(join(tmpdir(), 'storescan-updates-'));
      const signer = await testSigner();
      const source = join(work, 'source.json');
      writeFileSync(source, JSON.stringify({ url: FOLDER, keys: { k1: signer.publicKey } }));
      const folder = join(work, 'dist');
      execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
        env: { ...process.env, STORESCAN_DIST: folder, STORESCAN_UPDATE_SOURCE: source },
        stdio: 'pipe',
      });
      await use({ folder, signer });
      rmSync(work, { recursive: true, force: true });
    },
    { scope: 'worker', timeout: 60_000 },
  ],
});

interface Sent {
  path: string;
  headers: Record<string, string>;
}

/** Answers for the update host with this list, and keeps what was sent to it. */
async function publish(context: BrowserContext, version: number, file: string): Promise<Sent[]> {
  const sent: Sent[] = [];
  await context.route(`https://${HOST}/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname + new URL(request.url()).search;
    sent.push({ path, headers: await request.allHeaders() });
    await route.fulfill({
      // As GitHub Pages answers.
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: path.endsWith('version.json')
        ? JSON.stringify({ version, publishedAt: '2026-12-23' })
        : file,
    });
  });
  return sent;
}

const section = (panel: Page) =>
  panel.locator('details.settings__group', { hasText: W.heading }).first();
const openSection = (panel: Page) => openSettings(panel, STRINGS.settings.groups.appList);
const status = (panel: Page) => section(panel).getByRole('status');

async function openPanel(context: BrowserContext, extensionId: string): Promise<Page> {
  const panel = await context.newPage();
  await panel.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  await openSection(panel);
  return panel;
}

const PATHS = ['/app-list/version.json', '/app-list/fingerprints.json'];

test('[F0] [F15] [F15-acceptance] [D7] [D21] [D82] the welcome page asks; nothing is sent until the answer is yes; then a signed list is taken', async ({
  built,
}) => {
  const context = await launchExtension([], built.folder);
  try {
    const sent = await publish(
      context,
      900,
      await built.signer.envelope(JSON.stringify(testList())),
    );
    const extensionId = new URL((await serviceWorkerOf(context)).url()).host;
    const welcome = await context.newPage();
    await welcome.goto(pageUrl(extensionId, 'welcome/index.html'));
    await expect(welcome.getByRole('heading', { name: W.question })).toBeVisible();
    await expect(welcome.getByText(W.what(HOST))).toBeVisible();
    const allow = welcome.getByLabel(W.allow);
    await expect(allow).not.toBeChecked();
    expect(await violations(welcome)).toEqual([]);

    // No answer = off: a panel opens and nothing is sent.
    const first = await openPanel(context, extensionId);
    await expect(status(first)).toHaveText(W.never);
    await expect(section(first).getByRole('button', { name: W.checkNow })).toHaveCount(0);
    expect(sent).toEqual([]);

    // Yes, on the welcome page: the open panel follows, and the next one to open checks by itself.
    await allow.check();
    await expect(section(first).getByLabel(W.allow)).toBeChecked();
    expect(sent).toEqual([]);
    await first.close();
    const second = await context.newPage();
    await second.goto(pageUrl(extensionId, 'panel/index.html'));
    await expect.poll(() => sent.map(({ path }) => path)).toEqual(PATHS);
    // Nothing that tells one user from another.
    for (const { headers } of sent) {
      expect(headers.cookie).toBeUndefined();
      expect(headers.referer).toBeUndefined();
      expect(headers.origin).toBe(`chrome-extension://${extensionId}`);
    }

    // Its check ends before the panel is opened again: one cut off waits a week (R330).
    await openSection(second);
    await expect(status(second)).toContainText(W.result.updated);
    await second.reload();
    await openSection(second);
    await expect(section(second)).toContainText('Version 900 of');
    // In use since that reload, and not asked for again within the week.
    await expect(section(second)).not.toContainText(W.nextTime(BUNDLED));
    await expect(status(second)).toContainText(W.result.updated);
    expect(sent).toHaveLength(2);
    expect(await violations(second)).toEqual([]);
  } finally {
    await context.close();
  }
});

test('[F15] [F15-acceptance] [D7] [D82] "Check now": a tampered list is rejected with its reason, a good one waits for the next opening', async ({
  built,
}) => {
  const context = await launchExtension([], built.folder);
  try {
    const good = await built.signer.envelope(JSON.stringify(testList()));
    const sent = await publish(context, 900, tampered(good));
    const extensionId = new URL((await serviceWorkerOf(context)).url()).host;
    const panel = await openPanel(context, extensionId);
    await section(panel).getByLabel(W.allow).check();
    const checkNow = section(panel).getByRole('button', { name: W.checkNow });
    await checkNow.click();
    await expect(status(panel)).toContainText(W.result.signature);
    await expect(section(panel)).toContainText(`Version ${BUNDLED} of`);
    await expect(section(panel)).toContainText(W.bundled);
    expect(sent.map(({ path }) => path)).toEqual(PATHS);
    expect(await violations(panel)).toEqual([]);

    await context.unroute(`https://${HOST}/**`);
    await publish(context, 900, good);
    await checkNow.click();
    await expect(status(panel)).toContainText(W.result.updated);
    await expect(section(panel)).toContainText('Version 900 of');
    await expect(section(panel)).toContainText(W.nextTime(BUNDLED));
    await expect(checkNow).toBeFocused();
  } finally {
    await context.close();
  }
});

test('[F15] the net-log: with updates on, a panel opening asks the update host and nothing else', async ({
  built,
}, testInfo) => {
  const netLog = testInfo.outputPath('netlog.json');
  const context = await launchExtension(
    [`--log-net-log=${netLog}`, `--host-resolver-rules=MAP ${HOST} ~NOTFOUND`, ...QUIET_CHROMIUM],
    built.folder,
    quietProfile(testInfo.outputPath('profile')),
  );
  try {
    const extensionId = new URL((await serviceWorkerOf(context)).url()).host;
    const panel = await openPanel(context, extensionId);
    await section(panel).getByLabel(W.allow).check();
    await expect(async () => {
      await panel.reload();
      await openSection(panel);
      // Long enough for the check to end: reloading while it runs would cut it off for good.
      await expect(status(panel)).toContainText(W.result.unreachable, { timeout: 8_000 });
    }).toPass();
  } finally {
    await context.close();
  }
  // The log also names where the rule above sends the host: a name that is never looked up.
  const addresses = networkAddresses(readFileSync(netLog, 'utf8')).filter(
    (address) => !address.toLowerCase().includes('~notfound'),
  );
  expect(addresses).toContain(`${FOLDER}version.json`);
  expect(addresses.filter((address) => !address.includes(HOST))).toEqual([]);
  expect(addresses.filter((address) => address.includes('fingerprints.json'))).toEqual([]);
});
