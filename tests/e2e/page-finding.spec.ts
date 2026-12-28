// Choosing which images of a page to list, and which address to save them from, in the real extension
// (SRS F10 "Modes", "Auto-scroll", "URL rules"; docs/DESIGN.md §4.4, §9.7, §11.4, §11.8; D55): the
// layer on a real page, real scrolling, and rules run by the real worker.
import { expect, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { violations } from './axe';
import { layerOn, middleOf, openGallery, pathsOf, readZip, section } from './gallery';
import { savedBytes, test } from './page-fixture';
import { GALLERY } from './server';

const I = STRINGS.images;
const P = STRINGS.pageImages;
const U = STRINGS.urlRules;

/** Chrome draws a tab behind another once a second, and a click waits for two frames. */
test.setTimeout(45_000);

const SHELVES = '/shelves.html';

async function choose(panel: Page, by: 'element' | 'area'): Promise<void> {
  const found = section(panel);
  await found.getByLabel(P.lookIn).selectOption({ label: P.ways[by] });
  await found.getByRole('button', { name: P.choose[by] }).click();
  await expect(found.getByText(P.choosing[by])).toBeVisible();
}

const seenBy = (page: Page): Promise<string[]> =>
  page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);

const listOf = (panel: Page) => section(panel).getByRole('list', { name: P.list });

test('[F10] [F10-acceptance] [D55] [D13] a part of the page is chosen by pointing, and none of its links react', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, SHELVES);
  const address = page.url();
  await choose(panel, 'element');
  await page.bringToFront();

  // Over everything although the page hides what it doesn't know, closed, and with a name of no sense.
  const [layer, ...others] = await layerOn(page);
  expect(others).toEqual([]);
  expect(layer?.name).toMatch(/^[a-z]{3}-[a-z]{3,7}$/);
  expect(layer?.attributes).toEqual(['popover']);
  expect(layer?.text).toBe('');
  expect(layer?.open).toBe(false);
  expect([layer?.width, layer?.height]).toEqual(layer?.screen);

  // The link over the picture, clicked twice in a row and with keys the page may listen for.
  const red = await middleOf(page, '#red');
  await page.mouse.move(red.x, red.y);
  await page.keyboard.press('b');
  await page.mouse.dblclick(red.x, red.y);
  await expect(listOf(panel).getByRole('listitem')).toHaveCount(1);
  await expect(listOf(panel).getByText('300x150-red', { exact: true })).toBeVisible();
  await expect(section(panel).getByText(P.within.element('img'))).toBeVisible();
  expect(page.url()).toBe(address);
  expect(await seenBy(page)).toEqual([]);

  // The layer is gone, and the page is as it was.
  expect(await layerOn(page)).toEqual([]);
  await page.getByRole('button', { name: 'Buy' }).click();
  expect(await seenBy(page)).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);
});

test('[F10] [D55] arrow keys take more or less, pressed in the panel too; its name is another each time', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, SHELVES);
  await choose(panel, 'element');
  const first = (await layerOn(page))[0]?.name;
  await page.bringToFront();
  const blue = await middleOf(page, '#blue img');
  await page.mouse.move(blue.x, blue.y);
  // The picture, its card, the shelf, everything; and one back.
  await panel.keyboard.press('ArrowUp');
  await panel.keyboard.press('ArrowUp');
  await panel.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(section(panel).getByText(P.within.element('section#coats.shelf'))).toBeVisible();
  await expect(listOf(panel).getByRole('listitem')).toHaveCount(2);

  // Called off, in the panel and on the page: the list stays as it was.
  for (const where of [panel, page]) {
    await page.bringToFront();
    await section(panel).getByRole('button', { name: P.choose.element }).click();
    await expect(section(panel).getByText(P.choosing.element)).toBeVisible();
    const [layer] = await layerOn(page);
    expect(layer?.name).not.toBe(first);
    await where.keyboard.press('Escape');
    await expect(section(panel).getByText(P.choosing.element)).toHaveCount(0);
    expect(await layerOn(page)).toEqual([]);
    await expect(listOf(panel).getByRole('listitem')).toHaveCount(2);
  }
  expect(await seenBy(page)).toEqual([]);
});

test('[F10] [F10-acceptance] [D55] [D13] leaving the page, and closing the panel, take the layer away', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, SHELVES);
  await choose(panel, 'element');
  // To another address of the same page: what was to be chosen from may be gone.
  await page.evaluate(() => history.pushState(null, '', '?look=2'));
  await expect(section(panel).getByText(P.choosing.element)).toHaveCount(0);
  await expect.poll(() => layerOn(page)).toEqual([]);

  await choose(panel, 'area');
  await page.goto(server.url(GALLERY, '/plain.html'));
  await expect(section(panel).getByText(P.choosing.area)).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Shelves' })).toBeVisible();
  expect(await layerOn(page)).toEqual([]);

  await choose(panel, 'area');
  await expect.poll(async () => (await layerOn(page)).length).toBe(1);
  await panel.close();
  await expect.poll(() => layerOn(page)).toEqual([]);
});

test('[F10] [D55] [D25] works on a page that forbids scripts, styles and HTML made from text', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, '/strict.html');
  const complaints: string[] = [];
  page.on('console', (message) => complaints.push(message.text()));
  await choose(panel, 'element');
  // Its own style holds: it covers the whole page.
  const [layer] = await layerOn(page);
  expect([layer?.width, layer?.height]).toEqual(layer?.screen);
  await page.bringToFront();
  const one = await middleOf(page, 'img[alt="One"]');
  await page.mouse.move(one.x, one.y);
  await page.mouse.click(one.x, one.y);
  await expect(listOf(panel).getByRole('listitem')).toHaveCount(1);
  await expect(listOf(panel).getByText('200x100-one', { exact: true })).toBeVisible();
  expect(page.url()).toContain('/strict.html');
  expect(await layerOn(page)).toEqual([]);
  expect(complaints).toEqual([]);
});

test('[F10] [D55] an area drawn over the page lists what is at least partly in it', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, SHELVES);
  await choose(panel, 'area');
  await page.bringToFront();
  const red = await middleOf(page, '#red img');
  const green = await middleOf(page, '#green img');
  // A click draws nothing: the layer stays.
  await page.mouse.click(red.x, red.y);
  expect(await layerOn(page)).toHaveLength(1);
  await page.mouse.move(red.x - 20, red.y);
  await page.mouse.down();
  await page.mouse.move(green.x + 60, green.y - 40, { steps: 4 });
  await page.mouse.move(green.x + 40, green.y - 20);
  await page.mouse.up();
  const rows = listOf(panel);
  await expect(rows.getByRole('listitem')).toHaveCount(2);
  await expect(rows.getByText('300x150-red', { exact: true })).toBeVisible();
  await expect(rows.getByText('300x150-green', { exact: true })).toBeVisible();
  await expect(section(panel).getByText(P.within.area)).toBeVisible();
  expect(await layerOn(page)).toEqual([]);
  expect(await seenBy(page)).toEqual([]);
});

test('[F10] a CSS selector, one that isn’t valid, one that matches nothing, and those used before', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await openGallery(context, extensionId, panel, server, SHELVES);
  const found = section(panel);
  await found.getByLabel(P.lookIn).selectOption({ label: P.ways.selector });
  const field = found.getByLabel(P.selector, { exact: true });
  const find = found.getByRole('button', { name: new RegExp(`^(${P.scan}|${P.rescan})$`) });
  await find.click();
  await expect(found.getByText(P.emptySelector)).toBeVisible();
  await expect(field).toBeFocused();
  await field.fill('.shelf >');
  await find.click();
  await expect(found.getByText(P.failures['bad-selector'])).toBeVisible();
  await expect(listOf(panel)).toHaveCount(0);

  await field.fill('#coats .card, #red');
  await expect(found.getByText(P.failures['bad-selector'])).toHaveCount(0);
  await field.press('Enter');
  await expect(found.getByText(P.within.selector(2))).toBeVisible();
  await expect(listOf(panel).getByRole('listitem')).toHaveCount(2);

  await field.fill('.nowhere');
  await find.click();
  await expect(found.getByText(P.within.selector(0))).toBeVisible();
  await expect(found.getByText(P.noneThere)).toBeVisible();

  // Kept for the next time, the last one first; only the valid ones.
  const options = found.locator('datalist option');
  await expect(options).toHaveCount(2);
  await panel.reload();
  await found.getByLabel(P.lookIn).selectOption({ label: P.ways.selector });
  await expect(options).toHaveCount(2);
  expect(await options.evaluateAll((all) => all.map((one) => one.getAttribute('value')))).toEqual([
    '.nowhere',
    '#coats .card, #red',
  ]);
  await found.getByRole('button', { name: P.forgetSelectors }).click();
  await expect(options).toHaveCount(0);
});

test('[F10] [F10-acceptance] scrolls through the page for images that load late, clicks nothing, and puts it back', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, '/endless.html');
  await page.evaluate(() => scrollTo({ top: 120, behavior: 'instant' }));
  const found = section(panel);
  await found.getByLabel(P.scroll).check();
  await expect(found.getByText(P.scrollHint)).toBeVisible();
  await found.getByRole('button', { name: P.scan }).click();
  await page.bringToFront();
  await expect(found.getByText(P.found(12), { exact: true })).toBeVisible({ timeout: 25_000 });
  await expect(
    found.getByText(new RegExp(`^Scrolled \\d+ screens first, ${P.scrollEnds.bottom}$`)),
  ).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(120);
  expect(await page.evaluate(() => (globalThis as unknown as { clicks: number }).clicks)).toBe(0);
});

test('[F10] scrolling waits while the tab isn’t shown, and ends when the user says or takes over', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, '/endless.html');
  // One that goes on for longer than anybody waits.
  await page.goto(server.url(GALLERY, '/endless.html?most=600'));
  const found = section(panel);
  await found.getByLabel(P.scroll).check();
  const find = found.getByRole('button', { name: new RegExp(`^(${P.scan}|${P.rescan})$`) });
  const underWay = found.getByText(/^Scrolling: \d+ screens so far$/);
  await find.click();
  await page.bringToFront();
  await expect(underWay).toBeVisible();
  await found.getByRole('button', { name: P.enough }).click();
  await expect(found.getByText(P.scrollEnds.stopped)).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await expect(found.getByText(/^\d+ images$/)).toBeVisible();

  // The user's own wheel ends it, and the page still goes back to where it was.
  await find.click();
  await page.bringToFront();
  await expect(underWay).toBeVisible();
  await page.mouse.move(100, 100);
  await page.mouse.wheel(0, 10);
  await expect(found.getByText(P.scrollEnds.input)).toBeVisible();

  // Called off: no new list, and the page is back.
  await find.click();
  await page.bringToFront();
  await expect(underWay).toBeVisible();
  await found.getByRole('button', { name: P.cancelChoosing }).click();
  await expect(found.getByText(P.scrollEnds.input)).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

test('[F10] a URL rule saves the originals: shown first, tried on one image, said in the manifest', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await openGallery(context, extensionId, panel, server, SHELVES);
  const found = section(panel);
  await found.getByRole('button', { name: P.scan }).click();
  await expect(listOf(panel).getByRole('listitem')).toHaveCount(3);
  await found.getByRole('button', { name: P.selectAll, exact: true }).click();
  await found.getByRole('button', { name: P.save }).click();
  const dialog = found.getByRole('region', { name: P.saveHeading });
  await dialog.locator('summary', { hasText: U.summary(0) }).click();
  await expect(dialog.getByText(U.none)).toBeVisible();
  await dialog.getByRole('button', { name: U.add }).click();
  const form = dialog.getByRole('form', { name: U.newRule });
  await expect(form.getByLabel(U.find)).toBeFocused();

  // Shown before it is saved, and only the trial asks for anything.
  const before = server.seen.length;
  await form.getByLabel(U.name).fill('Originals');
  await form.getByLabel(U.find).fill('(');
  await expect(form.getByText(U.badPattern)).toBeVisible();
  await form.getByLabel(U.find).fill('/pic/(\\d+)x(\\d+)-(red|blue)');
  await form.getByLabel(U.replace).fill('/pic/$10x$20-$3');
  await expect(form.getByText(U.changes(2, 3))).toBeVisible();
  await expect(form.getByText('/pic/3000x1500-red.png')).toBeVisible();
  expect(pathsOf(server, before)).toEqual([]);
  await form.getByRole('button', { name: U.tryIt }).click();
  await expect(form.getByText(/^It works: PNG, 3000 × 1500 pixels/)).toBeVisible();
  expect(pathsOf(server, before)).toEqual(['gallery.test/pic/3000x1500-red.png']);
  expect(await violations(panel)).toEqual([]);
  await form.getByRole('button', { name: U.save }).click();
  await expect(form).toHaveCount(0);
  await expect(dialog.getByText(U.changes(2, 3))).toBeVisible();

  // A second one, for the picture left, leads nowhere.
  await dialog.getByRole('button', { name: U.add }).click();
  await form.getByLabel(U.find).fill('green');
  await form.getByLabel(U.replace).fill('no/such');
  await form.getByRole('button', { name: U.tryIt }).click();
  await expect(form.getByText(U.fails)).toBeVisible();
  await form.getByRole('button', { name: U.save }).click();
  await expect(dialog.getByRole('list', { name: U.list }).getByRole('listitem')).toHaveCount(2);
  await expect(dialog.locator('summary', { hasText: U.summary(2) })).toBeVisible();

  const from = server.seen.length;
  await dialog.getByRole('button', { name: I.start, exact: true }).click();
  await expect(
    found.getByText(`${STRINGS.jobs.pageImages} — ${STRINGS.jobs.state.completed}`),
  ).toBeVisible();
  const [zip, report] = await savedBytes(panel);
  const { files, rows } = await readZip(zip);
  expect([...files.keys()].toSorted()).toEqual([
    '300x150-blue.png',
    '300x150-green.png',
    '300x150-red.png',
  ]);
  expect(
    rows.map((row) => [row['URL rule'], row['Rewritten URL'], row['Width × height'], row['Note']]),
  ).toEqual([
    ['Originals', expect.stringMatching(/3000x1500-red\.png$/), '3000 × 1500', expect.anything()],
    ['Originals', expect.stringMatching(/3000x1500-blue\.png$/), '3000 × 1500', expect.anything()],
    [
      U.unnamed(2),
      expect.stringMatching(/no\/such/),
      '300 × 150',
      expect.stringContaining(I.manifest.notRewritten.failed),
    ],
  ]);
  const text = new TextDecoder().decode(report);
  expect(text).toContain(I.report.rewritten(2));
  expect(text).toContain(I.report.notRewritten(1));
  expect(pathsOf(server, from).toSorted()).toEqual([
    'gallery.test/pic/3000x1500-blue.png',
    'gallery.test/pic/3000x1500-red.png',
    'gallery.test/pic/300x150-green.png',
    'gallery.test/pic/300x150-no/such.png',
  ]);
  for (const { cookie, referer } of server.seen.slice(before)) {
    expect([cookie, referer]).toEqual([undefined, undefined]);
  }
});

test('[F10] a pattern that never ends is stopped, and the panel goes on; rules by site and by selector', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, SHELVES);
  await page.evaluate(() => {
    const image = document.createElement('img');
    image.src = `/pic/20x20-${'a'.repeat(60)}.png`;
    document.querySelector('main')?.append(image);
  });
  const found = section(panel);
  await found.getByRole('button', { name: P.scan }).click();
  await expect(listOf(panel).getByRole('listitem')).toHaveCount(4);
  await found.getByRole('button', { name: P.selectAll, exact: true }).click();
  await found.getByRole('button', { name: P.save }).click();
  const dialog = found.getByRole('region', { name: P.saveHeading });
  await dialog.locator('summary', { hasText: U.summary(0) }).click();
  await dialog.getByRole('button', { name: U.add }).click();
  const form = dialog.getByRole('form', { name: U.newRule });
  await form.getByLabel(U.find).fill('(a+)+$');
  await expect(form.getByText(U.slow)).toBeVisible();
  await expect(form.getByRole('button', { name: U.save })).toBeDisabled();

  // For pages of another site: it is kept, and does nothing here.
  await form.getByLabel(U.find).fill('300x150');
  await form.getByLabel(U.replace).fill('600x300');
  await expect(form.getByText(U.changes(3, 4))).toBeVisible();
  await form.getByLabel(U.where).selectOption({ label: U.places.sites });
  await form.getByRole('button', { name: U.save }).click();
  await expect(form.getByText(U.noSites)).toBeVisible();
  await form.getByLabel(U.sites).fill('https://www.other.test/shop');
  await form.getByRole('button', { name: U.save }).click();
  await expect(dialog.getByText(U.notHere)).toBeVisible();

  // Changed to pages like this one.
  await dialog.getByRole('button', { name: U.edit(U.unnamed(1)) }).click();
  const change = dialog.getByRole('form', { name: U.changeRule });
  await expect(change.getByLabel(U.sites)).toHaveValue('other.test');
  await change.getByLabel(U.where).selectOption({ label: U.places.selector });
  await change.getByLabel(U.selector, { exact: true }).fill('.shelf .card');
  await change.getByRole('button', { name: U.save }).click();
  await expect(dialog.getByText(U.changes(3, 4))).toBeVisible();
  await dialog.getByLabel(U.turnOn(U.unnamed(1))).click();
  await expect(dialog.getByText(U.off, { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: U.remove(U.unnamed(1)) }).click();
  await expect(dialog.getByText(U.none)).toBeVisible();
});

test('[D60] no WCAG 2.1 A or AA violations while choosing, with a selector, and with rules', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await openGallery(context, extensionId, panel, server, SHELVES);
  const found = section(panel);
  await choose(panel, 'element');
  expect(await violations(panel)).toEqual([]);
  // The keyboard is where the user can call it off, and goes back afterwards.
  await expect(found.getByRole('button', { name: P.cancelChoosing })).toBeFocused();
  await panel.keyboard.press('Enter');
  await expect(found.getByRole('button', { name: P.choose.element })).toBeFocused();
  await found.getByLabel(P.lookIn).selectOption({ label: P.ways.selector });
  await found.getByLabel(P.selector, { exact: true }).fill('>');
  await found.getByRole('button', { name: P.scan }).click();
  await expect(found.getByText(P.failures['bad-selector'])).toBeVisible();
  expect(await violations(panel)).toEqual([]);
});
