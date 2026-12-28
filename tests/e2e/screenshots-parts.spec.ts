// Screenshots of one element or of an area, chosen on the page, in the real extension (SRS F12 "Element
// mode", "Area mode"; docs/DESIGN.md §10.5): exactly that and nothing else, and the page as it was.
import { expect, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { violations } from './axe';
import { layerOn, middleOf, openGallery, section as imageSection } from './gallery';
import { noteNames } from './page-fixture';
import { band, bands, picture, press, saved, section, sizeOf, stateOf, test } from './shots';

const S = STRINGS.screenshots;
const P = STRINGS.pageImages;

/** Chrome draws a tab behind another once a second, and a click waits for two frames. */
test.setTimeout(45_000);

async function choose(panel: Page, page: Page, by: 'element' | 'area'): Promise<void> {
  await press(panel, S.savePart[by]);
  await expect(section(panel).getByText(S.choosing[by])).toBeVisible();
  await page.bringToFront();
}

async function draw(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(to[0] - 5, to[1] - 5, { steps: 3 });
  await page.mouse.move(...to);
  await page.mouse.up();
}

for (const zoom of [1, 1.5]) {
  test(`[F12] [D55] an area drawn on the page, at ${zoom * 100}%: that and nothing of our layer`, async ({
    context,
    extensionId,
    panel,
    server,
  }) => {
    const names = await noteNames(panel);
    const page = await openGallery(context, extensionId, panel, server, '/bands.html');
    await panel.evaluate(async (factor) => {
      const [tab] = await chrome.tabs.query({ url: '*://gallery.test/*' });
      await chrome.tabs.setZoom(tab?.id ?? 0, factor);
    }, zoom);
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(zoom);
    await page.evaluate(() => scrollTo(0, 250));
    const before = await stateOf(page);
    const asked = server.seen.length;
    await choose(panel, page, 'area');
    expect(await layerOn(page)).toHaveLength(1);
    // Left of the text in the middle of each band.
    await draw(page, [10, 30], [210, 180]);
    await expect(saved(panel)).toBeVisible();

    // The window shows the page from 250 on: this begins in the third band.
    const { width, height, left, right, heights } = await picture(panel);
    expect([width, height]).toEqual([200 * zoom, 150 * zoom]);
    expect(left).toEqual([band(2), band(3), band(4)]);
    expect(right).toEqual(left);
    expect(heights).toEqual([20 * zoom, 100 * zoom, 30 * zoom]);
    await expect(section(panel).getByText(S.of.area)).toBeVisible();
    await expect(section(panel).getByText(S.cut.area)).toHaveCount(0);
    expect((await names())[0]).toMatch(/_Bands_\d{4}-\d\d-\d\d-\d{6}\.png$/);
    expect(await layerOn(page)).toEqual([]);
    expect(await stateOf(page)).toEqual(before);
    expect(server.seen.slice(asked)).toEqual([]);
  });
}

test('[F12] [D25] an element higher than the window: all of it, and nothing that lies over it', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  const page = await openGallery(
    context,
    extensionId,
    panel,
    server,
    '/long.html?with=fixed,sticky,snap&bands=30&',
  );
  await page.evaluate(() => scrollTo({ top: 900, behavior: 'instant' }));
  const before = await stateOf(page);
  await choose(panel, page, 'element');
  // The page can't be read for images meanwhile.
  await expect(imageSection(panel).getByText(S.busyPage)).toBeVisible();
  const { x, y } = await middleOf(page, '.band:nth-of-type(13)');
  await page.mouse.move(x, y);
  // From the band to all of them, with the keyboard still in the panel.
  await panel.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(section(panel).getByText(/^Screen \d+ of \d+, about \d+ s left$/)).toBeVisible();
  await expect(saved(panel)).toBeVisible({ timeout: 30_000 });

  const { left, right, heights, height, width } = await picture(panel);
  expect([width, height]).toEqual([(await sizeOf(page)).width, 3_030]);
  expect(left).toEqual([...bands(0, 3), '3,3,3', ...bands(3, 30)]);
  expect(heights).toEqual([100, 100, 100, 30, ...Array.from({ length: 27 }, () => 100)]);
  // Neither the header nor the chat bubble: they only lie over it.
  expect(right).toEqual(left);
  await expect(section(panel).getByText(S.of.element('main'))).toBeVisible();
  expect(await names()).toHaveLength(1);
  expect(await stateOf(page)).toEqual(before);
});

test('[F12] an element in a box that scrolls, half out of sight: that box is scrolled for it', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(
    context,
    extensionId,
    panel,
    server,
    '/long.html?with=inner&bands=30&',
  );
  // The box is what lies below a header of 60 pixels.
  await page.evaluate(() => (document.querySelector('main') ?? document.body).scrollTo(0, 1_150));
  const before = await stateOf(page);
  expect(before.inner).toBe(1_150);
  await choose(panel, page, 'element');
  // Half of band 11 is above the box's top edge.
  await page.mouse.move(80, 85);
  await page.mouse.click(80, 85);
  await expect(saved(panel)).toBeVisible();
  const { left, right, heights } = await picture(panel);
  expect(left).toEqual([band(11)]);
  expect(right).toEqual(left);
  expect(heights).toEqual([100]);
  expect(await stateOf(page)).toEqual(before);
});

test('[F12] [D13] called off in the panel, on the page, or by leaving it: nothing is taken', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, '/bands.html');
  const button = section(panel).getByRole('button', { name: S.savePart.area, exact: true });
  for (const where of [panel, page]) {
    await choose(panel, page, 'area');
    await where.keyboard.press('Escape');
    await expect(section(panel).getByText(S.choosing.area)).toHaveCount(0);
    expect(await layerOn(page)).toEqual([]);
    // The keyboard is back where the user began.
    await expect(button).toBeFocused();
  }
  await choose(panel, page, 'element');
  await page.goto(new URL('/long.html?bands=3&', page.url()).href);
  await expect(section(panel).getByText(S.choosing.element)).toHaveCount(0);
  expect(await layerOn(page)).toEqual([]);
  await choose(panel, page, 'element');
  await panel.close();
  await expect.poll(() => layerOn(page)).toEqual([]);
});

test('[D60] no WCAG 2.1 A or AA violations while choosing and with a part saved', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, '/bands.html');
  await choose(panel, page, 'element');
  await expect(section(panel).getByRole('button', { name: P.cancelChoosing })).toBeFocused();
  expect(await violations(panel)).toEqual([]);
  await page.bringToFront();
  await page.mouse.move(100, 100);
  await page.mouse.click(100, 100);
  await expect(saved(panel)).toBeVisible();
  expect(await violations(panel)).toEqual([]);
});
