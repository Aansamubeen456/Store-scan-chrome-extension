// What an image file is, what it is called, and what fits in a ZIP and in memory (SRS F9, F11; docs/
// DESIGN.md §9.1, §9.3; D49–D51).
import { describe, expect, it, vi } from 'vitest';
import { Budget } from '../../src/core/images/budget';
import { jobFiles } from '../../src/core/images/files';
import {
  addressExtension,
  fillTemplate,
  IMAGE_PATH_MAX,
  ImageNames,
  originalName,
  safeName,
  UniqueNames,
  type NameFields,
  type NamingRules,
} from '../../src/core/images/naming';
import { PartSize } from '../../src/core/images/part';
import { imageTypeOf, typeFromBytes } from '../../src/core/images/type';
import { ZIP_PART_BYTES, ZIP_PART_FILES } from '../../src/shared/limits';

const text = (value: string): number[] => Array.from(value, (letter) => letter.charCodeAt(0));
const bytes = (...parts: (number | number[])[]): Uint8Array => {
  const start = parts.flat();
  return new Uint8Array([...start, ...Array<number>(Math.max(0, 40 - start.length)).fill(0)]);
};

const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0);
const PNG = bytes(0x89, text('PNG'), 0x0d, 0x0a, 0x1a, 0x0a);
const ftyp = (main: string, ...others: string[]): Uint8Array =>
  bytes(
    [0, 0, 0, 16 + others.length * 4],
    text('ftyp'),
    text(main),
    [0, 0, 0, 0],
    ...others.map(text),
  );

describe('what a file really is (F9 "File type", D51)', () => {
  it('[F11] [D51] knows every raster format by its first bytes', () => {
    expect(typeFromBytes(JPEG)).toBe('jpeg');
    expect(typeFromBytes(PNG)).toBe('png');
    expect(typeFromBytes(bytes(text('GIF89a')))).toBe('gif');
    expect(typeFromBytes(bytes(text('GIF87a')))).toBe('gif');
    expect(typeFromBytes(bytes(text('RIFF'), 9, 0, 0, 0, text('WEBP')))).toBe('webp');
    expect(typeFromBytes(bytes(text('II'), 0x2a, 0))).toBe('tiff');
    expect(typeFromBytes(bytes(text('MM'), 0, 0x2a))).toBe('tiff');
    expect(typeFromBytes(bytes(0, 0, 1, 0, 2, 0))).toBe('ico');
    expect(typeFromBytes(bytes(text('BM'), 9, 9, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, 40, 0, 0, 0))).toBe(
      'bmp',
    );
    expect(typeFromBytes(ftyp('avif'))).toBe('avif');
    expect(typeFromBytes(ftyp('mif1', 'miaf', 'avif'))).toBe('avif');
    expect(typeFromBytes(ftyp('heic', 'mif1'))).toBe('heic');
    expect(typeFromBytes(ftyp('mif1'))).toBe('heic');
  });

  it('[D51] takes nothing else for an image: text, video, a page, an empty or a cut-off file', () => {
    for (const other of [
      bytes(text('BMW is a car maker, not a bitmap')),
      bytes(text('<!doctype html>')),
      ftyp('isom', 'mp42'),
      bytes(text('RIFF'), 9, 0, 0, 0, text('WAVE')),
      bytes(0, 0, 1, 0, 0, 0),
      new Uint8Array(0),
      new Uint8Array([0xff, 0xd8]),
    ]) {
      expect(typeFromBytes(other)).toBeNull();
    }
  });

  it('[F9] [D51] the bytes decide between image types, but a page or JSON is never an image', () => {
    // Shopify's CDN sends another type than the address says; servers also mislabel images.
    expect(imageTypeOf(JPEG, 'image/png')).toBe('jpeg');
    expect(imageTypeOf(PNG, 'application/octet-stream')).toBe('png');
    expect(imageTypeOf(PNG, '')).toBe('png');
    expect(imageTypeOf(PNG, 'text/html; charset=utf-8')).toBeNull();
    expect(imageTypeOf(PNG, 'application/json')).toBeNull();
    expect(imageTypeOf(bytes(text('oops')), 'image/jpeg')).toBeNull();
  });

  it('[F11] an SVG has no fixed first bytes: only the server’s word makes it one', () => {
    const svg = bytes(text('<svg xmlns="http://www.w3.org/2000/svg">'));
    expect(imageTypeOf(svg, 'image/svg+xml; charset=utf-8')).toBe('svg');
    expect(imageTypeOf(svg, 'image/png')).toBeNull();
  });
});

const fields = (some: Partial<NameFields> = {}): NameFields => ({
  handle: 'red-shirt',
  title: 'Red shirt',
  position: '01',
  variant: '',
  alt: '',
  index: '7',
  original: 'front',
  ...some,
});

const rules = (some: Partial<NamingRules> = {}): NamingRules => ({
  folders: 'perProduct',
  names: 'original',
  template: '{position}',
  ...some,
});

describe('file names (F11 "Naming")', () => {
  it('[F11] removes what Windows refuses: characters, reserved names, dots and spaces at the end', () => {
    expect(safeName('a<b>c:d"e/f\\g|h?i*j\u0007k', 80, 'x')).toBe('a-b-c-d-e-f-g-h-i-j-k');
    expect(safeName('photo. . ', 80, 'x')).toBe('photo');
    expect(safeName('  ...', 80, 'fallback')).toBe('fallback');
    for (const [name, safe] of [
      ['CON', 'CON_'],
      ['nul.tar', 'nul_.tar'],
      ['com1', 'com1_'],
      ['LPT9', 'LPT9_'],
      ['console', 'console'],
    ] as const) {
      expect(safeName(name, 80, 'x')).toBe(safe);
    }
    // Other languages stay as they are.
    expect(safeName('کرتا سرخ', 80, 'x')).toBe('کرتا سرخ');
  });

  it('[F11] a long name is cut with a short hash, so two that start alike stay apart', () => {
    const long = 'a'.repeat(200);
    const cut = safeName(`${long}1`, 60, 'x');
    expect(cut).toHaveLength(60);
    expect(cut).toMatch(/^a+-[0-9a-f]{8}$/);
    expect(safeName(`${long}2`, 60, 'x')).not.toBe(cut);
    // Never half a character.
    expect(safeName('😀'.repeat(60), 60, 'x')).toMatch(/^(😀)+-[0-9a-f]{8}$/u);
  });

  it('[F11] the same name again gets -2, whatever its letter case or way of writing an accent', () => {
    const names = new UniqueNames();
    expect(names.give('Photo', 20)).toBe('Photo');
    expect(names.give('photo', 20)).toBe('photo-2');
    expect(names.give('photo-2', 20)).toBe('photo-2-2');
    expect(names.give('PHOTO', 20)).toBe('PHOTO-3');
    expect(names.give('caf\u00e9', 20)).toBe('caf\u00e9');
    expect(names.give('cafe\u0301', 20)).toBe('cafe\u0301-2');
    expect(names.give('b'.repeat(20), 20)).toBe('b'.repeat(20));
    expect(names.give('b'.repeat(20), 20)).toHaveLength(20);
  });

  it('[F9] the original name comes from the address, without its query or extension', () => {
    expect(originalName('https://cdn.shopify.com/s/files/1/red%20shirt.JPG?v=1')).toBe('red shirt');
    expect(originalName('https://shop.example/a/v1.2.webp')).toBe('v1.2');
    expect(originalName('https://shop.example/a/100%.png')).toBe('100%');
    expect(originalName('https://shop.example/')).toBe('');
    expect(originalName('not an address')).toBe('');
  });

  it('[F11] fills a template: an empty field becomes the number, long ones are cut to 60', () => {
    const template = '{handle}_{position}_{variant}-{alt}{unknown}';
    expect(fillTemplate(template, fields({ alt: 'Seen from the front' }))).toBe(
      'red-shirt_01_7-Seen from the front{unknown}',
    );
    expect(fillTemplate('{title}', fields({ title: 't'.repeat(90) }))).toHaveLength(60);
    expect(fillTemplate('{index}-{original}', fields())).toBe('7-front');
  });

  it('[F9] a folder for each product, two of the same handle apart; or all together', () => {
    const perProduct = new ImageNames(rules());
    const first = perProduct.forProduct('red-shirt');
    expect(first(fields())).toBe('red-shirt/front');
    expect(first(fields())).toBe('red-shirt/front-2');
    expect(perProduct.forProduct('Red-Shirt')(fields())).toBe('Red-Shirt-2/front');
    // An address without a name, and a handle that is no name.
    expect(perProduct.forProduct('..')(fields({ original: '' }))).toBe('product/image-7');

    const flat = new ImageNames(rules({ folders: 'flat' }));
    expect(flat.forProduct('a')(fields())).toBe('front');
    expect(flat.forProduct('b')(fields())).toBe('front-2');

    // F9's own default layout.
    const numbered = new ImageNames(rules({ names: 'template' }));
    expect(numbered.forProduct('red-shirt')(fields())).toBe('red-shirt/01');
  });

  it('[F11] no path in a ZIP is over its limit, with its extension', () => {
    const names = new ImageNames(rules());
    const long = { handle: 'h'.repeat(255), original: 'o'.repeat(300) };
    const pathOf = names.forProduct(long.handle);
    for (let i = 0; i < 12; i += 1) {
      expect(`${pathOf(fields(long))}.webp`.length).toBeLessThanOrEqual(IMAGE_PATH_MAX);
    }
  });

  it('[F11] a job’s files share one folder and its start time, numbered only when several', () => {
    const at = Date.UTC(2026, 11, 23, 9, 5);
    const files = jobFiles({ host: 'shop.example', scope: 'all', at }, 300);
    expect(files.folder).toBe('StoreScan/shop.example/2026-12-23_1405_images-all');
    const base = 'shop.example_images-all_2026-12-23-1405';
    expect(files.zip(1, true)).toBe(`${base}.zip`);
    expect(files.zip(1, false)).toBe(`${base}_part1.zip`);
    expect(files.zip(3, true)).toBe(`${base}_part3.zip`);
    expect(files.manifest(1, true)).toBe('manifest.csv');
    expect(files.manifest(2, true)).toBe('manifest_part2.csv');
    expect(files.looseManifest).toBe(`${base}_manifest.csv`);
    expect(files.report).toBe(`${base}_report.txt`);
  });

  it('[F11] a single file’s whole path stays under 150 letters, for any store and collection', () => {
    const at = Date.UTC(2026, 11, 23, 9, 5);
    for (const chosenFolder of [false, true]) {
      const { folder, pathMax } = jobFiles(
        { host: `${'h'.repeat(80)}.example`, scope: 'c'.repeat(200), at, chosenFolder },
        300,
      );
      // Enough is left for a folder and a name that still say something.
      expect(pathMax).toBeGreaterThanOrEqual(45);
      const names = new ImageNames(rules({ pathMax }));
      const pathOf = names.forProduct('p'.repeat(255));
      const seen = new Set<string>();
      for (let i = 0; i < 12; i += 1) {
        const path = `${pathOf(fields({ original: 'o'.repeat(300) }))}.webp`;
        seen.add(path);
        // A folder of the same minute gets up to four letters more, where we name it ourselves.
        const whole = `${folder}${chosenFolder ? '-999' : ''}/${path}`;
        expect(whole.length).toBeLessThanOrEqual(150);
      }
      expect(seen.size).toBe(12);
    }
  });

  it('[F11] a retry has its first job’s folder and names that say so; a chosen folder’s first ZIP no number', () => {
    const at = Date.UTC(2026, 11, 23, 9, 5);
    const naming = { host: 'shop.example', scope: 'all', at };
    const first = jobFiles(naming, 300);
    const base = 'shop.example_images-all_2026-12-23-1405';
    for (const [retry, end] of [
      [1, '_retry'],
      [2, '_retry2'],
    ] as const) {
      const again = jobFiles({ ...naming, retry }, 300);
      expect(again.folder).toBe(first.folder);
      expect(again.zip(1, true)).toBe(`${base}${end}.zip`);
      expect(again.report).toBe(`${base}${end}_report.txt`);
      expect(again.looseManifest).toBe(`${base}${end}_manifest.csv`);
    }
    const chosen = jobFiles({ ...naming, chosenFolder: true }, 300);
    expect([chosen.zip(1, false), chosen.zip(1, true), chosen.zip(2, true)]).toEqual([
      `${base}.zip`,
      `${base}.zip`,
      `${base}_part2.zip`,
    ]);
    expect(chosen.manifest(1, false)).toBe('manifest.csv');
  });

  it('[F11] an address says its own ending; without one a file Chrome saves is a .jpg', () => {
    expect(addressExtension('https://a.example/x/Photo.PNG?w=100')).toBe('.png');
    expect(addressExtension('https://a.example/render?file=a.png')).toBe('.jpg');
    expect(addressExtension('https://a.example/page.html')).toBe('.jpg');
    expect(addressExtension('not an address')).toBe('.jpg');
  });
});

describe('ZIP parts (DESIGN §9.3, D49)', () => {
  it('[F11] [D49] a part is full before the file that would take it past either limit', () => {
    const size = new PartSize({ bytes: 1_000, files: 3 });
    expect(size.fits(['a/1'], 700)).toBe(true);
    size.add(['a/1'], 700);
    // The bytes, with what the ZIP itself adds to each file.
    expect(size.fits(['a/2'], 100)).toBe(false);
    size.clear();
    expect(size.fits(['1', '2', '3'], 10)).toBe(true);
    size.add(['1', '2'], 10);
    expect(size.fits(['3', '4'], 10)).toBe(false);
    expect(size.fits(['3'], 10)).toBe(true);
    // Copies that no part could hold.
    expect(size.fitsAlone(['1', '2', '3', '4'], 10)).toBe(false);
  });

  it('[D49] by default 1.9 GB and 10,000 files', () => {
    const size = new PartSize();
    expect(size.fits(['a'], ZIP_PART_BYTES - 1_000)).toBe(true);
    expect(size.fits(['a'], ZIP_PART_BYTES)).toBe(false);
    size.add(Array<string>(ZIP_PART_FILES).fill('a'), 1);
    expect(size.fits(['b'], 1)).toBe(false);
  });
});

describe('the memory budget (D50)', () => {
  const live = new AbortController().signal;

  it('[D50] images wait until those before them let go', async () => {
    const budget = new Budget(100);
    const first = await budget.take(60, live);
    const started = vi.fn();
    const second = budget.take(60, live).then((hold) => {
      started();
      return hold;
    });
    await Promise.resolve();
    expect(started).not.toHaveBeenCalled();
    // Less than was set aside: the rest is free at once.
    first?.resize(30);
    const hold = await second;
    expect(hold).not.toBeNull();
    hold?.release();
    first?.release();
  });

  it('[D50] one over the whole budget runs alone; twice let go counts once', async () => {
    const budget = new Budget(100);
    const small = await budget.take(10, live);
    const big = budget.take(500, live);
    const after = budget.take(10, live);
    const order: string[] = [];
    void big.then(() => order.push('big'));
    void after.then(() => order.push('after'));
    small?.release();
    small?.release();
    const held = await big;
    await Promise.resolve();
    expect(order).toEqual(['big']);
    held?.release();
    await after;
    expect(order).toEqual(['big', 'after']);
  });

  it('[D50] a stopped job leaves the line, and a smaller one behind it moves up', async () => {
    const budget = new Budget(100);
    await budget.take(60, live);
    const stop = new AbortController();
    const waiting = budget.take(80, stop.signal);
    const behind = budget.take(30, live);
    stop.abort();
    expect(await waiting).toBeNull();
    expect(await behind).not.toBeNull();
    expect(await budget.take(1, stop.signal)).toBeNull();
  });
});
