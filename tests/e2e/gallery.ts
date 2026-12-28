// What the tests of a page's images share (SRS F10; docs/DESIGN.md §13.2): the gallery pages opened as
// the user would, the section of the panel, and a saved ZIP opened again.
import { TextWriter, Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { parse } from 'csv-parse/sync';
import { STRINGS } from '../../src/shared/strings';
import { clickIcon, heading, openTab, unique } from './page-fixture';
import { GALLERY, type PageServer } from './server';

const P = STRINGS.pageImages;

export const section = (panel: Page) => panel.getByRole('region', { name: P.heading, exact: true });

/** A page of the gallery in a tab with its icon clicked, and everything it loads by itself loaded. */
export async function openGallery(
  context: BrowserContext,
  extensionId: string,
  panel: Page,
  server: PageServer,
  path = '/gallery.html',
): Promise<Page> {
  const url = unique(server.url(GALLERY, path));
  await context.addCookies([{ name: 'cart', value: 'mine', domain: GALLERY, path: '/' }]);
  const page = await openTab(context, url);
  await page.waitForLoadState('networkidle');
  await clickIcon(context, extensionId, url);
  await expect(heading(panel, STRINGS.notShopify)).toBeVisible();
  return page;
}

export async function readZip(bytes: Uint8Array | undefined) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes ?? new Uint8Array()));
  const files = new Map<string, Uint8Array>();
  let rows: Record<string, string>[] = [];
  for (const entry of await reader.getEntries()) {
    if (entry.directory) continue;
    if (entry.filename === 'manifest.csv') {
      const csv = await entry.getData(new TextWriter());
      rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[];
    } else files.set(entry.filename, await entry.getData(new Uint8ArrayWriter()));
  }
  await reader.close();
  return { files, rows };
}

export const pathsOf = (server: PageServer, from: number): string[] =>
  server.seen.slice(from).map(({ host, path }) => `${host}${path}`);

/** The layer as the page itself could find it: what lies over everything. */
export const layerOn = (page: Page) =>
  page.evaluate(() => {
    const layers = [...document.querySelectorAll('*')].filter((one) =>
      one.matches(':popover-open'),
    );
    return layers.map((one) => ({
      name: one.localName,
      attributes: one.getAttributeNames(),
      text: one.textContent,
      open: one.shadowRoot !== null,
      width: one.getBoundingClientRect().width,
      height: one.getBoundingClientRect().height,
      screen: [innerWidth, innerHeight],
    }));
  });

export const middleOf = async (page: Page, selector: string): Promise<{ x: number; y: number }> => {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`${selector} isn't on the page`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
