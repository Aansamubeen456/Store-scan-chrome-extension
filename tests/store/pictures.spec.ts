// The Chrome Web Store's pictures (docs/store/listing.md): the real panel, on a shop that doesn't exist.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { launchExtension, serviceWorkerOf } from '../e2e/extension';
import { clickIcon, heading, openPanelTab, openTab, showSection } from '../e2e/page-fixture';
import { openShop, SHOP } from './shop';

const FOLDER = 'docs/store/images';
/** The panel as wide as Chrome opens it, and the part of it that fits beside the words. */
const PANEL = { width: 380, height: 520 };
const SCALE = 1.4;

const picture = (png: Buffer): string => `data:image/png;base64,${png.toString('base64')}`;
const STYLE = `
  * { box-sizing: border-box; margin: 0; }
  body { font-family: 'Segoe UI', system-ui, sans-serif; background: #fdeee6; color: #1f1b18; }
  main { display: flex; align-items: center; gap: 56px; height: 800px; padding: 0 56px 0 64px; }
  .words { flex: 1; }
  h1 { font-size: 58px; line-height: 1.08; letter-spacing: -1.2px; font-weight: 700; }
  p { margin-top: 24px; font-size: 27px; line-height: 1.4; color: #625951; }
  .panel { flex: none; border-radius: 14px; border: 1px solid #ecd6c8; background: #f7f4f1;
    box-shadow: 0 18px 50px rgb(120 60 30 / 18%); overflow: hidden; }
  .panel img { display: block; width: ${PANEL.width * SCALE}px; height: ${PANEL.height * SCALE}px; }
  .tile { display: flex; align-items: center; gap: 22px; height: 280px; padding: 0 34px; }
  .tile img { width: 104px; height: 104px; }
  .tile h1 { font-size: 42px; }
  .tile p { margin-top: 8px; font-size: 20px; }`;

async function compose(
  context: BrowserContext,
  file: string,
  size: [number, number],
  body: string,
) {
  const page = await context.newPage();
  await page.setViewportSize({ width: size[0], height: size[1] });
  await page.setContent(`<style>${STYLE}</style>${body}`);
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
  writeFileSync(`${FOLDER}/${file}`, await page.screenshot({ scale: 'css' }));
  await page.close();
}

/**
 * The panel from this element down, twice as sharp as the screen, for the browser to scale. The panel is
 * a tab here and shows what the tab in front is, so it stays behind the page.
 */
async function panelFrom(panel: Page, top: ReturnType<Page['locator']>): Promise<Buffer> {
  await top.first().evaluate((element) => {
    (document.activeElement as HTMLElement | null)?.blur();
    // The tabs stay at the top as the rest scrolls below them.
    const tabs = document.querySelector('.tabs')?.getBoundingClientRect().height ?? 0;
    scrollTo(0, element.getBoundingClientRect().top + scrollY - tabs - 12);
  });
  // A tab behind another is drawn about once a second, and its pictures come after that.
  await panel.waitForTimeout(3_000);
  return panel.screenshot({ scale: 'device' });
}

test('the pictures for the Chrome Web Store', async () => {
  mkdirSync(FOLDER, { recursive: true });
  const shop = await openShop();
  const context = await launchExtension(
    [
      `--host-resolver-rules=MAP *.test 127.0.0.1:${shop.port}`,
      '--enable-unsafe-extension-debugging',
    ],
    undefined,
    '',
    { deviceScaleFactor: 2, viewport: PANEL, colorScheme: 'light', locale: 'en-US' },
  );
  context.setDefaultTimeout(8_000);
  try {
    await shop.draw(context);
    const id = new URL((await serviceWorkerOf(context)).url()).host;
    // Some weeks lie between the two loads. Set before the panel opens: its jobs keep the clock they
    // start with.
    await context.clock.setSystemTime(new Date('2026-12-01T10:12:00'));
    const panel = await openPanelTab(context, id);
    const shots: { title: string; words: string; png: Buffer }[] = [];
    const shoot = async (title: string, words: string, top: ReturnType<Page['locator']>) => {
      shots.push({ title, words, png: await panelFrom(panel, top) });
    };
    const catalog = panel.getByRole('region', { name: STRINGS.catalog.heading, exact: true });
    const load = (): Promise<void> =>
      catalog.getByRole('button', { name: STRINGS.catalog.load }).click();

    const url = `http://${SHOP}/`;
    await openTab(context, url);
    await clickIcon(context, id, url);
    await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();
    await expect(panel.getByRole('tab')).toHaveCount(6);
    await shoot(
      'See what a store is made of',
      'Its theme, apps, products, collections, images and screenshots, one tab each.',
      panel.locator('body'),
    );

    await showSection(panel, 'products');
    await load();
    const list = catalog.locator('.browse');
    await expect(list.locator('img').first()).toBeVisible();
    await shoot(
      'Every product of a store, in one list',
      'Search, filter and sort a Shopify store’s public products and collections.',
      list.locator('.browse__scroll'),
    );

    await catalog.getByRole('button', { name: STRINGS.export.open, exact: true }).click();
    const dialog = catalog.getByRole('region', { name: STRINGS.export.heading });
    await dialog.getByLabel(STRINGS.export.formats['shopify-csv']).check();
    await shoot(
      'A CSV that Shopify can import',
      'Or one for your spreadsheet, or JSON. A report beside each file says what is missing.',
      dialog,
    );
    await catalog.getByRole('button', { name: STRINGS.export.open, exact: true }).click();

    shop.moveOn();
    await context.clock.setSystemTime(new Date('2026-12-22T09:40:00'));
    await load();
    const changes = catalog.getByRole('group', { name: STRINGS.compare.heading });
    await changes.getByRole('button', { name: STRINGS.compare.run, exact: true }).click();
    await expect(changes.locator('[data-product]').first()).toBeVisible();
    // Both times, from the clock above and not this computer's.
    await expect(changes.getByText(/^Changes between Dec 1, .+ and Dec 22, /)).toBeVisible();
    await shoot(
      'See what changed since last time',
      'Prices, new and removed products, sold-out ones, the theme and the apps.',
      changes,
    );

    const journal = `http://${SHOP.replace('little-', 'journal-')}/journal`;
    const page = await openTab(context, journal);
    await page.waitForLoadState('networkidle');
    await clickIcon(context, id, journal);
    const images = panel.getByRole('region', { name: STRINGS.pageImages.heading, exact: true });
    await images.getByRole('button', { name: STRINGS.pageImages.scan }).click();
    await expect(images.locator('.browse__scroll img').first()).toBeVisible();
    for (const n of [0, 1]) await images.locator('.browse__scroll input').nth(n).check();
    await shoot(
      'Save the images of any page',
      'Pick the ones you want. Keep them as they are, or save them as JPG, PNG or WebP.',
      images.getByText(STRINGS.pageImages.selected(2)),
    );

    for (const [n, { title, words, png }] of shots.entries()) {
      await compose(
        context,
        `screenshot-${n + 1}.png`,
        [1280, 800],
        `<main><div class="words"><h1>${title}</h1><p>${words}</p></div>` +
          `<div class="panel"><img src="${picture(png)}"></div></main>`,
      );
    }
    await compose(
      context,
      'promo-small.png',
      [440, 280],
      `<div class="tile"><img src="${picture(readFileSync('public/icons/128.png'))}">` +
        `<div><h1>Store Scan</h1><p>Products, images and screenshots, saved on your computer</p></div></div>`,
    );
  } finally {
    await context.close();
    await shop.close();
  }
});
