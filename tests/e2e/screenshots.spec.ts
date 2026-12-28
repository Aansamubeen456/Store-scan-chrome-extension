// Screenshots in the real extension (SRS F12; docs/DESIGN.md §10): Chrome's own capture of a real tab,
// with its scrollbar, at the window's real size — no made-up viewport.
import { expect } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { violations } from './axe';
import { openGallery, section as imageSection } from './gallery';
import { noteNames } from './page-fixture';
import { GALLERY } from './server';
import { band, lastFile, look, press, section, sizeOf, test } from './shots';

const S = STRINGS.screenshots;
const P = STRINGS.pageImages;

for (const path of ['/bands.html', '/bands-old.html']) {
  test(`[F12] [D52] saves exactly what the page shows, without its scrollbar: ${path}`, async ({
    context,
    extensionId,
    panel,
    server,
  }) => {
    const names = await noteNames(panel);
    const page = await openGallery(context, extensionId, panel, server, path);
    await page.evaluate(() => scrollTo(0, 250));
    const before = await page.evaluate(() => document.documentElement.outerHTML);
    const asked = server.seen.length;
    await press(panel, S.save);
    await expect(section(panel).getByText(/^Saved as /)).toBeVisible();

    const { inner, width, height } = await sizeOf(page);
    expect(inner).toBeGreaterThan(width);
    const seen = await look(panel, (await lastFile(panel)).toString('base64'));
    expect([seen.width, seen.height]).toEqual([width, height]);
    // From the middle of the third band on, at both edges.
    expect(seen.firstEnds).toBe(50);
    const expected = Array.from({ length: Math.ceil((height + 50) / 100) }, (_, n) => band(n + 2));
    expect(seen.left).toEqual(expected);
    expect(seen.right).toEqual(expected);

    const [name] = await names();
    expect(name).toMatch(
      /^StoreScan\/gallery\.test-\d+\/screenshots\/gallery\.test-\d+_Bands_\d{4}-\d\d-\d\d-\d{6}\.png$/,
    );
    await expect(section(panel).getByText(S.laidOutNarrow(inner))).toBeVisible();
    await expect(section(panel).getByText(S.scale(1))).toBeVisible();
    // The page is as it was, and nothing was asked of anyone.
    expect(await page.evaluate(() => [scrollY, document.documentElement.outerHTML])).toEqual([
      250,
      before,
    ]);
    expect(server.seen.slice(asked)).toEqual([]);
  });
}

test('[F12] our own layer is never in a picture', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, '/bands.html');
  await press(panel, S.save);
  await expect(section(panel).getByText(/^Saved as /)).toBeVisible();
  const plain = await lastFile(panel);

  await imageSection(panel).getByLabel(P.lookIn).selectOption({ label: P.ways.element });
  await imageSection(panel).getByRole('button', { name: P.choose.element }).click();
  const cancel = imageSection(panel).getByRole('button', { name: P.cancelChoosing });
  await expect(cancel).toBeVisible();
  await page.mouse.move(200, 150);
  await press(panel, S.save);
  await expect(section(panel).getByText(/^Saved as /)).toBeVisible();
  // The choosing is over: its layer had to go.
  await expect(cancel).toHaveCount(0);
  expect((await lastFile(panel)).equals(plain)).toBe(true);
});

test('[F12] a zoomed page: its real scale, the page’s size, a caption, and a JPG', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const page = await openGallery(context, extensionId, panel, server, '/bands.html');
  await panel.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.tabs.setZoom(tab?.id ?? 0, 1.5);
  });
  await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(1.5);
  const { inner, width, height } = await sizeOf(page);
  // Said before anything is taken.
  await expect(section(panel).getByText(S.width(inner))).toBeVisible();
  await press(panel, S.save);
  await expect(section(panel).getByText(S.scale(1.5))).toBeVisible();
  const sharp = await lastFile(panel);
  const first = await look(panel, sharp.toString('base64'));
  expect(first.firstEnds).toBe(150);
  expect(Math.abs(first.width - width * 1.5)).toBeLessThanOrEqual(1);
  // 144 pixels an inch.
  expect(sharp.readUInt32BE(41)).toBe(5_669);

  await press(panel, S.options);
  await section(panel).getByLabel(S.oneX).check();
  await section(panel).getByLabel(S.caption).check();
  await section(panel).getByLabel(S.format).selectOption('jpg');
  await expect(section(panel).getByLabel(S.format)).toHaveValue('jpg');
  await press(panel, S.save);
  await expect(section(panel).getByText(S.scaledDown(1.5))).toBeVisible();
  const small = await lastFile(panel);
  expect(small.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  const second = await look(panel, small.toString('base64'));
  expect(Math.abs(second.width - width)).toBeLessThanOrEqual(1);
  // The strip, as white as a JPG has it, and then the whole picture.
  for (const part of (second.left[0] ?? '').split(',')) expect(Number(part)).toBeGreaterThan(245);
  expect(second.height).toBeGreaterThan(height + 30);
  expect(await violations(panel)).toEqual([]);
});

test('[F12] copies it, and leaves no file', async ({ context, extensionId, panel, server }) => {
  const page = await openGallery(context, extensionId, panel, server, '/bands.html');
  await press(panel, S.copy);
  await expect(section(panel).getByText(S.copied)).toBeVisible();
  const { width, height } = await sizeOf(page);
  const copied = await panel.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const picture = await createImageBitmap((await item?.getType('image/png')) ?? new Blob());
    return [picture.width, picture.height, (await chrome.downloads.search({})).length];
  });
  expect(copied).toEqual([width, height, 0]);
});

test('[F12] [P3] [D87] nothing of a screenshot is kept', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  await openGallery(context, extensionId, panel, server, '/bands.html');
  await press(panel, S.save);
  await expect(section(panel).getByText(/^Saved as /)).toBeVisible();
  const kept = await panel.evaluate(async () => {
    const texts: string[] = [JSON.stringify(await chrome.storage.local.get())];
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('storescan');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    for (const name of db.objectStoreNames) {
      if (name === 'fingerprints') continue;
      const rows = await new Promise((resolve) => {
        const read = db.transaction(name).objectStore(name).getAll();
        read.onsuccess = () => resolve(read.result);
      });
      texts.push(`${name}: ${JSON.stringify(rows)}`);
    }
    db.close();
    return texts.join('\n');
  });
  expect(kept).toContain('jobs: []');
  expect(kept).not.toContain('Bands');
  expect(kept).not.toContain(GALLERY);
});
