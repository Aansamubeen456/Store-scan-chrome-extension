// Screenshots of the whole page in the real extension (SRS F12; docs/DESIGN.md §10.2–§10.5): every row
// of the page once and in its place, whatever the page does, and the page as it was before.
import { expect, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { violations } from './axe';
import { openGallery, section as imageSection } from './gallery';
import { noteNames } from './page-fixture';
import { band, bands, hundreds, picture, press, saved, section, stateOf, test } from './shots';

const S = STRINGS.screenshots;

/** Under way for so long at least: one screen's number may come and go between two looks. */
const screensFrom = (panel: Page, least: number) =>
  section(panel).getByText(new RegExp(`^Screen (?:[${least}-9]|\\d\\d+) of `));

const lines = (panel: Page) => section(panel).locator('li').allTextContents();

test('[F12] [D25] the whole page: every row once, and the page as it was', async ({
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
    '/long.html?with=fixed,sticky,snap,turns&',
  );
  await page.evaluate(() => scrollTo({ top: 1_200, behavior: 'instant' }));
  const before = await stateOf(page);
  const asked = server.seen.length;
  await press(panel, S.savePage);
  await expect(section(panel).getByText(/^Screen \d+ of \d+, about \d+ s left$/)).toBeVisible();
  await expect(imageSection(panel).getByText(S.busyPage)).toBeVisible();
  await expect(saved(panel)).toBeVisible({ timeout: 30_000 });

  const seen = await picture(panel);
  // The header that stays is there once, where the page begins; the bar that sticks is in its place.
  expect(seen.height).toBe(4_030);
  expect(seen.left.slice(0, 6)).toEqual([
    '1,1,1',
    expect.any(String),
    band(1),
    band(2),
    '3,3,3',
    band(3),
  ]);
  expect(seen.heights.slice(0, 6)).toEqual([40, 60, 100, 100, 30, 100]);
  expect(seen.left.slice(5)).toEqual(bands(3, 40));
  expect(seen.heights.slice(5)).toEqual(hundreds(37));
  // The chat bubble, once: at the first screen's end.
  expect(seen.right.filter((colour) => colour === '2,2,2')).toHaveLength(1);
  // Nothing is said to be missing.
  expect((await lines(panel)).join('\n')).not.toMatch(/ends there|seams|loaded/);
  expect((await names())[0]).toMatch(/_Long_\d{4}-\d\d-\d\d-\d{6}\.png$/);
  expect(await stateOf(page)).toEqual(before);
  expect(server.seen.slice(asked)).toEqual([]);
});

test('[F12] a page that scrolls in a box of its own; what stays in place hidden, if asked', async ({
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
    '/long.html?with=inner&bands=20&',
  );
  await press(panel, S.savePage);
  await expect(saved(panel)).toBeVisible({ timeout: 30_000 });
  const inner = await picture(panel);
  expect(inner.left).toEqual(['1,1,1', ...bands(0, 20)]);
  expect(inner.heights).toEqual([60, ...hundreds(20)]);
  expect(await page.evaluate(() => document.querySelector('main')?.scrollTop)).toBe(0);

  await page.goto(new URL('/long.html?with=fixed&bands=12', page.url()).href);
  await press(panel, S.options);
  await section(panel).getByLabel(S.hideFixed).check();
  await expect(section(panel).getByLabel(S.hideFixed)).toBeChecked();
  await press(panel, S.savePage);
  await expect(section(panel).getByText(/, 3 screens$|, [2-9] screens$/)).toBeVisible({
    timeout: 30_000,
  });
  const alone = await picture(panel);
  expect(alone.left).toEqual(bands(0, 12));
  expect(alone.heights).toEqual(hundreds(12));
  expect(alone.right).toEqual(bands(0, 12));
  // The same for what is shown now.
  await press(panel, S.save);
  await expect(section(panel).locator('li', { hasText: / screens?$/ })).toHaveCount(0);
  await expect(saved(panel)).toBeVisible();
  const shown = await picture(panel);
  expect(shown.left[0]).toBe(band(0));
  expect(shown.right).not.toContain('2,2,2');
  expect(await violations(panel)).toEqual([]);
});

test('[F12] a page that changes above: begun once more, then said', async ({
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
    '/long.html?with=late&bands=20&',
  );
  await press(panel, S.savePage);
  await expect(section(panel).getByText(S.takingAgain)).toBeVisible({ timeout: 30_000 });
  await expect(saved(panel)).toBeVisible({ timeout: 30_000 });
  const whole = await picture(panel);
  expect(whole.left).toEqual([band(0), band(1), '4,4,4', ...bands(2, 20)]);
  expect(whole.heights).toEqual([100, 100, 70, ...hundreds(18)]);
  expect((await lines(panel)).join('\n')).not.toContain(S.seams);

  await page.goto(new URL('/long.html?with=restless', page.url()).href);
  await press(panel, S.savePage);
  await expect(section(panel).getByText(S.seams)).toBeVisible({ timeout: 40_000 });
  // What came next was found again: no band is missing, none is there twice.
  const restless = await picture(panel);
  expect(restless.left.filter((colour) => colour !== '4,4,4')).toEqual(bands(0, 40));
});

test('[F12] a page without an end, and one that won’t be scrolled', async ({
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
    '/long.html?with=grows&bands=10&',
  );
  await press(panel, S.options);
  await section(panel).getByLabel(S.lengthCap).fill('10');
  await press(panel, S.savePage);
  await expect(section(panel).getByText(S.grew(10))).toBeVisible({ timeout: 40_000 });
  const { left, heights, height } = await picture(panel);
  expect(left).toEqual(bands(0, Math.ceil(height / 100)));
  expect(heights.slice(0, -1)).toEqual(hundreds(heights.length - 1));

  const names = await noteNames(panel);
  await page.goto(new URL('/long.html?with=stays', page.url()).href);
  await press(panel, S.savePage);
  await expect(section(panel).getByText(S.ends.stuck)).toBeVisible({ timeout: 30_000 });
  expect((await names())[0]).toMatch(/_incomplete\.png$/);
  expect((await picture(panel)).left[0]).toBe(band(0));
});

test('[F12] [D13] the user’s hand on the page, the stop button, another page: kept so far, put back', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  const page = await openGallery(context, extensionId, panel, server, '/long.html?with=fixed&');
  await page.evaluate(() => scrollTo(0, 500));
  const before = await stateOf(page);
  const third = screensFrom(panel, 3);

  await press(panel, S.savePage);
  await expect(third).toBeVisible({ timeout: 20_000 });
  await page.mouse.move(200, 200);
  await page.mouse.down();
  await page.mouse.up();
  await expect(section(panel).getByText(S.ends.input)).toBeVisible();
  expect(await stateOf(page)).toEqual(before);

  await press(panel, S.savePage);
  await expect(third).toBeVisible({ timeout: 20_000 });
  await press(panel, S.stop);
  await expect(section(panel).getByText(S.ends.stopped)).toBeVisible();
  expect(await stateOf(page)).toEqual(before);
  const stopped = await picture(panel);
  expect(stopped.left.slice(2)).toEqual(bands(1, stopped.left.length - 1));

  await press(panel, S.savePage);
  await expect(third).toBeVisible({ timeout: 20_000 });
  await page.goto(new URL('/bands.html', page.url()).href);
  await expect(section(panel).getByText(S.ends.moved)).toBeVisible();
  const moved = await picture(panel);
  expect(moved.left.slice(2)).toEqual(bands(1, moved.left.length - 1));
  expect(await names()).toEqual([
    expect.stringMatching(/_incomplete\.png$/),
    expect.stringMatching(/_incomplete\.png$/),
    expect.stringMatching(/_incomplete\.png$/),
  ]);
});

test('[F12] [D52] another tab in front: it waits, and no picture of that tab gets in', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, '/long.html?bands=30&');
  await press(panel, S.savePage);
  await expect(screensFrom(panel, 2)).toBeVisible({ timeout: 20_000 });
  const other = await context.newPage();
  await other.goto('data:text/html,<body style="background:red">');
  await other.bringToFront();
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  expect(await panel.evaluate(async () => (await chrome.downloads.search({})).length)).toBe(0);
  await page.bringToFront();
  await expect(saved(panel)).toBeVisible({ timeout: 30_000 });
  const { left, heights } = await picture(panel);
  expect(left).toEqual(bands(0, 30));
  expect(heights).toEqual(hundreds(30));
});

test('[F12] [D13] the panel closes meanwhile: the page puts itself back', async ({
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
    '/long.html?with=fixed,sticky&',
  );
  await page.evaluate(() => scrollTo(0, 700));
  const before = await stateOf(page);
  await press(panel, S.savePage);
  await expect(screensFrom(panel, 3)).toBeVisible({ timeout: 20_000 });
  expect(await stateOf(page)).not.toEqual(before);
  await panel.close();
  await expect.poll(() => stateOf(page)).toEqual(before);
});

test('[F12] a page longer than one file: each is saved as it is full', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  // 35 screens: 25 s, or 37 s while Chrome takes half a second for each picture (V468).
  test.setTimeout(90_000);
  const names = await noteNames(panel);
  await openGallery(context, extensionId, panel, server, '/long.html?bands=170&');
  await panel.evaluate(async () => {
    const { id = 0 } = await chrome.windows.getCurrent();
    await chrome.windows.update(id, { state: 'maximized' });
  });
  await press(panel, S.savePage);
  await expect(saved(panel)).toContainText('Saved as 2 files in ', { timeout: 60_000 });
  const [first = '', second = ''] = await names();
  expect(first).toMatch(/_part1\.png$/);
  expect(second).toBe(first.replace('_part1', '_part2'));
  const { left, heights, height } = await picture(panel);
  expect(height).toBe(17_000 - 16_384);
  expect(left).toEqual(bands(163, 170));
  expect(heights).toEqual([16, ...hundreds(6)]);
});
