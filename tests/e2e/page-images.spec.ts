// The images of any page, in the real extension (SRS F10, F11; docs/DESIGN.md §4.3, §9.7, §11.3): a
// real page read by the real helper over its port, and the images chosen saved by Chrome. The page
// isn't a store, and has every kind of image the scan looks for (`pages/gallery.html`).
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { INLINE_IMAGE_MAX_BYTES } from '../../src/shared/limits';
import { STRINGS } from '../../src/shared/strings';
import { violations } from './axe';
import { launchExtension, serviceWorkerOf } from './extension';
import { openGallery, pathsOf, readZip, section } from './gallery';
import { networkAddresses, QUIET_CHROMIUM, quietProfile } from './netlog';
import {
  clickIcon,
  showSection,
  heading,
  noteNames,
  openPanelTab,
  openTab,
  PAGE_SWITCHES,
  savedBytes,
  test,
  unique,
} from './page-fixture';
import { GALLERY, PNG, STORES } from './server';

const I = STRINGS.images;
const P = STRINGS.pageImages;
const FOUND = 21;

/** Chrome draws a tab behind another once a second, and a click waits for two frames. */
test.setTimeout(45_000);

async function scan(panel: Page, count = FOUND): Promise<void> {
  await section(panel)
    .getByRole('button', { name: new RegExp(`^(${P.scan}|${P.rescan})$`) })
    .click();
  await expect(section(panel).getByText(P.found(count), { exact: true })).toBeVisible();
}

test('[F10] [P1] [D13] finds every image without asking for any; previews only of what the page loaded', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server);
  const found = section(panel);
  const ofPage: string[] = [];
  page.on('request', (request) => ofPage.push(request.url()));
  const before = server.seen.length;
  await scan(panel);
  // Which page the list is of, and what it couldn't reach.
  await expect(found.getByText(/^Autumn gallery · http:\/\/gallery\.test/)).toBeVisible();
  for (const line of [P.frames(1), P.canvases(1), P.closed(1)]) {
    await expect(found.getByText(line)).toBeVisible();
  }
  const rows = found.getByRole('list', { name: P.list });
  await expect(rows.getByText('800x400-coat-large', { exact: true })).toBeVisible();
  await expect(rows.getByText(`${P.size(800, 400)} · PNG · image · ${P.more(1)}`)).toBeVisible();
  // The first rows' previews, and none of an image the page hasn't loaded.
  await expect(rows.locator('img').first()).toBeVisible();
  const later = rows.getByRole('listitem').filter({ hasText: '640x480-later' });
  await expect(later.getByRole('img', { name: P.noPreview })).toBeVisible();

  // Down to the last row, so that every preview there is was asked for.
  await rows.getByRole('listitem').last().hover();
  await found.locator('.browse__scroll').evaluate((list) => list.scrollTo(0, list.scrollHeight));
  await expect(rows.getByText('1200x630-share')).toBeVisible();
  await panel.waitForTimeout(500);
  const asked = pathsOf(server, before);
  expect(asked).toContain('gallery.test/pic/200x100-coat.png');
  for (const never of [
    'gallery.test/pic/800x400-coat-large.png',
    'gallery.test/pic/640x480-later.png',
    'gallery.test/pic/1000x1000-zoom.png',
    'gallery.test/pic/1200x630-share.png',
    'gallery.test/pic/9x9-inside.png',
    'gallery.test/icons.svg',
  ]) {
    expect(asked).not.toContain(never);
  }
  // Each once at most, none by the page itself, and none with the user's cookie or the page's address.
  expect(new Set(asked).size).toBe(asked.length);
  expect(ofPage).toEqual([]);
  for (const { cookie, referer } of server.seen.slice(before)) {
    expect([cookie, referer]).toEqual([undefined, undefined]);
  }
});

test('[F10] [F10-acceptance] [P1] Chrome’s own network log: a scan asks for nothing the page hadn’t asked for', async ({
  server,
}, testInfo) => {
  const netLog = testInfo.outputPath('netlog.json');
  const context = await launchExtension(
    [`--log-net-log=${netLog}`, ...PAGE_SWITCHES, ...QUIET_CHROMIUM],
    undefined,
    quietProfile(testInfo.outputPath('profile')),
  );
  let byPage: string[] = [];
  try {
    const extensionId = new URL((await serviceWorkerOf(context)).url()).host;
    const panel = await openPanelTab(context, extensionId);
    const from = server.seen.length;
    await openGallery(context, extensionId, panel, server);
    byPage = pathsOf(server, from);
    await scan(panel);
    // Every row's preview is asked for too: only of images the page has loaded.
    const list = section(panel).locator('.browse__scroll');
    await expect(list.locator('img').first()).toBeVisible();
    await list.evaluate((rows) => rows.scrollTo(0, rows.scrollHeight));
    await expect(list.getByText('1200x630-share')).toBeVisible();
    await panel.waitForTimeout(500);
  } finally {
    await context.close();
  }
  const files = networkAddresses(readFileSync(netLog, 'utf8'))
    .flatMap((address) => URL.parse(address) ?? [])
    .filter(({ pathname }) => pathname.length > 1)
    .map(({ hostname, pathname }) => `${hostname}${pathname}`);
  expect(files).toContain('gallery.test/pic/300x90-hero.png');
  expect(files.filter((file) => !byPage.includes(file))).toEqual([]);
});

test('[F10] [F10-acceptance] filters, sizes measured on request, and a selection', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await openGallery(context, extensionId, panel, server);
  await scan(panel);
  const found = section(panel);
  await found.locator('summary', { hasText: P.filters(0) }).click();
  await found.getByLabel(P.seen).selectOption({ label: P.seenOptions.hidden });
  await expect(found.getByText('60x60-unseen')).toBeVisible();
  await expect(found.getByText('240x80-slide-two')).toBeVisible();
  await expect(found.getByText('240x80-slide-one')).toHaveCount(0);
  await found.getByRole('button', { name: P.clear }).click();

  // An unknown size is said, and those images are shown until the user wants them gone.
  await found.getByLabel(P.minWidth).fill('250');
  const more = found.getByLabel(P.showUnsized);
  await expect(more).toBeChecked();
  await more.uncheck();
  // The coat, the one from abroad, and the sharing picture, whose width the page states.
  await expect(found.getByText(P.shown(3, FOUND))).toBeVisible();
  const before = server.seen.length;
  const measure = found.getByRole('button', { name: /^Measure sizes: \d+ requests$/ });
  const requests = Number(/\d+/.exec((await measure.textContent()) ?? '')?.[0]);
  await measure.click();
  // Those three, the late image, the hero, the poster and the zoom.
  await expect(found.getByText(P.shown(7, FOUND))).toBeVisible();
  const asked = pathsOf(server, before);
  expect(new Set(asked).size).toBeLessThanOrEqual(requests);
  expect(asked).toContain('gallery.test/pic/640x480-later.png');
  // Without access to a site nothing there is measured.
  expect(asked.some((path) => /^(?:img|tracker)\.test/.test(path))).toBe(false);

  await found.getByRole('button', { name: P.selectShown(7) }).click();
  await expect(found.getByText(P.selected(7))).toBeVisible();
  await found.getByLabel(P.select('300x90-hero')).uncheck();
  await expect(found.getByText(P.selected(6))).toBeVisible();
});

test('[F10] [F10-acceptance] [F11] [D24] saves what the page has: from its site, from inside it, and drawings made safe', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  await openGallery(context, extensionId, panel, server);
  await scan(panel);
  const found = section(panel);
  await expect(found.getByRole('button', { name: P.save })).toBeDisabled();
  await found.getByRole('button', { name: P.selectAll, exact: true }).click();
  await found.getByRole('button', { name: P.save }).click();
  const dialog = found.getByRole('region', { name: P.saveHeading });
  await expect(dialog.getByText(P.blobs)).toBeVisible();
  await expect(dialog.getByText(P.colours)).toBeVisible();
  await expect(dialog.getByText(P.copyright)).toBeVisible();
  await dialog.getByLabel(I.otherSites.leaveOut).check();
  const before = server.seen.length;
  await dialog.getByRole('button', { name: I.start, exact: true }).click();
  await expect(
    found.getByText(`${STRINGS.jobs.pageImages} — ${STRINGS.jobs.state.completed_with_gaps}`),
  ).toBeVisible();
  expect((await names())[0]).toMatch(/^StoreScan\/gallery\.test[^/]*\/[\d_-]+_images-page\//);

  const [zip, report] = await savedBytes(panel);
  const { files, rows } = await readZip(zip);
  expect([...files.keys()].toSorted()).toEqual([
    '1000x1000-zoom.png',
    '1200x630-share.png',
    '20x20-badge.png',
    '240x80-slide-one.png',
    '240x80-slide-two.png',
    '300x90-hero.png',
    '320x180-poster.png',
    '32x32-tab.png',
    '60x60-unseen.png',
    '640x480-later.png',
    '70x50-shadow.png',
    '800x400-coat-large.png',
    'icons-heart.svg',
    'image-11.svg',
    // The same picture is in the page's text (14) and only in its memory: one file, saved first.
    'image-15.png',
    'image-9.svg',
  ]);
  const textOf = (name: string): string => new TextDecoder().decode(files.get(name));
  // Its colours, without its script, its click handler, or the picture that reports to a tracker.
  expect(textOf('image-9.svg')).toContain('rgb(200, 0, 0)');
  for (const name of ['image-9.svg', 'image-11.svg', 'icons-heart.svg']) {
    expect(textOf(name)).toMatch(/^<svg /);
    expect(textOf(name)).not.toMatch(/script|evil|alert|tracker/);
  }
  expect(textOf('icons-heart.svg')).not.toContain('moon');
  expect(Buffer.from(files.get('image-15.png') ?? [])).toEqual(PNG);

  const why = (part: string): string | undefined => {
    const row = rows.find((one) => one['Original URL']?.includes(part));
    return `${row?.['Status'] ?? ''}: ${row?.['Note'] ?? ''}`;
  };
  expect(why('private.png')).toBe(`failed: ${I.writeReasons.SIGN_IN}`);
  expect(why('guarded.png')).toBe(`failed: ${I.writeReasons.OUTSIDE}`);
  expect(why('abroad.png')).toBe(`skipped: ${I.reasons['other-site']}`);
  expect(rows.filter(({ File }) => File === 'image-15.png')).toHaveLength(2);
  const text = new TextDecoder().decode(report);
  expect(text).toContain('Page: http://gallery.test');
  expect(text).toContain(I.report.drawings(3));

  const asked = server.seen.slice(before);
  expect(asked.some(({ host }) => host === 'img.test' || host === 'tracker.test')).toBe(false);
  for (const { cookie, referer } of asked) {
    expect([cookie, referer]).toEqual([undefined, undefined]);
  }
});

test('[F10] says the page changed, and never replaces the list by itself', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server);
  await scan(panel);
  const found = section(panel);
  const changed = found.getByText(P.changed);
  // Another place on the same page is the same page.
  await page.evaluate(() => (location.hash = 'zoom'));
  await expect(changed).toHaveCount(0);
  await page.evaluate(() => {
    history.pushState(null, '', '/gallery.html?look=2');
    document.querySelector('.hero')?.remove();
  });
  await expect(changed).toBeVisible();
  await expect(found.getByText(P.found(FOUND), { exact: true })).toBeVisible();
  await scan(panel, FOUND - 1);
  await expect(changed).toHaveCount(0);
  await expect(found.getByText(/look=2/)).toBeVisible();

  // To another page of the site: the list stays, and still says what it is of.
  await page.goto(server.url(GALLERY, '/plain.html'));
  await expect(changed).toBeVisible();
  await expect(found.getByText(/look=2/)).toBeVisible();
  await expect(found.getByText('800x400-coat-large')).toBeVisible();
});

test('[F10] [D32] [D33] an older helper stands down for this one; an image let go of is said', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server);
  /** What the helper's own world says, which the page can't see. */
  const inHelpersWorld = (what: 'plant' | 'read') =>
    panel.evaluate(async (step) => {
      const [tab] = await chrome.tabs.query({ url: 'http://gallery.test/*' });
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab?.id ?? -1 },
        args: [step],
        func: (now) => {
          const world = globalThis as unknown as {
            __storeScanHelper?: { build: string; alive(): boolean; standDown(): void };
            stoodDown?: number;
          };
          if (now === 'plant') {
            world.stoodDown = 0;
            world.__storeScanHelper = {
              build: 'older',
              alive: () => true,
              standDown: () => (world.stoodDown = (world.stoodDown ?? 0) + 1),
            };
          }
          return { stoodDown: world.stoodDown, build: world.__storeScanHelper?.build };
        },
      });
      return result?.result;
    }, what);
  await inHelpersWorld('plant');
  await scan(panel);
  const after = await inHelpersWorld('read');
  expect(after?.stoodDown).toBe(1);
  expect(after?.build).toMatch(/^[0-9a-f]{8,}$/);
  // Asked again, the same helper answers: nothing is put in its place.
  await scan(panel);
  expect(await inHelpersWorld('read')).toEqual(after);
  // Nothing of it shows in the page's own world.
  expect(await page.evaluate(() => '__storeScanHelper' in window)).toBe(false);

  // The page lets go of an image it made: nobody can read it any more.
  const found = section(panel);
  await page.evaluate(() => {
    const image = document.querySelector<HTMLImageElement>('#blob');
    if (image !== null) URL.revokeObjectURL(image.src);
  });
  await found.locator('.browse__scroll').evaluate((list) => list.scrollTo(0, 700));
  await found.getByLabel(P.select('Made here')).check();
  await found.getByRole('button', { name: P.save }).click();
  await found
    .getByRole('region', { name: P.saveHeading })
    .getByRole('button', { name: I.startSingles, exact: true })
    .click();
  await expect(
    found.getByText(new RegExp(`${STRINGS.jobs.pageImages} — ${STRINGS.jobs.state.failed}`)),
  ).toBeVisible();
  const files = (await savedBytes(panel)).map((bytes) => new TextDecoder().decode(bytes));
  expect(files.some((text) => text.includes(I.reasons['page-gone']))).toBe(true);
});

test('[F10] [D32] 20 MB of an image only the page has get through; one that is larger is said', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server);
  const most = INLINE_IMAGE_MAX_BYTES;
  await page.evaluate((limit) => {
    const dot = document.querySelector<HTMLImageElement>('#inline')?.src.split(',')[1] ?? '';
    const start = Uint8Array.from(atob(dot), (letter) => letter.charCodeAt(0));
    for (const [alt, size] of [
      ['Largest', limit],
      ['Too large', limit + 1],
    ] as const) {
      // What follows a PNG's end is no part of the picture.
      const bytes = new Uint8Array(size);
      bytes.set(start);
      const image = document.createElement('img');
      image.alt = alt;
      image.src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      document.querySelector('h1')?.after(image);
    }
  }, most);
  await scan(panel, FOUND + 2);
  const found = section(panel);
  await found.getByLabel(P.select('Largest')).check();
  await found.getByLabel(P.select('Too large')).check();
  await found.getByRole('button', { name: P.save }).click();
  const dialog = found.getByRole('region', { name: P.saveHeading });
  await dialog.getByRole('button', { name: I.start, exact: true }).click();
  await expect(
    found.getByText(`${STRINGS.jobs.pageImages} — ${STRINGS.jobs.state.completed_with_gaps}`),
  ).toBeVisible();
  const { files, rows } = await readZip((await savedBytes(panel))[0]);
  expect([...files.values()].map(({ byteLength }) => byteLength)).toEqual([most]);
  expect(rows.map(({ Status, Note }) => [Status, Note])).toContainEqual([
    'failed',
    I.reasons['page-too-large'],
  ]);
});

test('[F10] works on a store’s page too; [D60] no WCAG 2.1 A or AA violations', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.online, '/store.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
  await showSection(panel, 'images');
  await section(panel).getByRole('button', { name: P.scan }).click();
  await expect(section(panel).getByText(/scanned at/)).toBeVisible();

  await openGallery(context, extensionId, panel, server);
  await scan(panel);
  const found = section(panel);
  await found.locator('summary', { hasText: P.filters(0) }).click();
  await found.getByLabel(P.minWidth).fill('250');
  await found.getByRole('button', { name: P.selectAll, exact: true }).click();
  await found.getByRole('button', { name: P.save }).click();
  await expect(found.getByRole('region', { name: P.saveHeading })).toBeVisible();
  expect(await violations(panel)).toEqual([]);
});
