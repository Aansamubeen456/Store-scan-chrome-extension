// Converting and shrinking images: sizes read from the file's header, what is converted and what
// isn't, and what the dialog, the manifest and the report say (SRS F9, F11; docs/DESIGN.md §9.5;
// D9, D24, D50). What Chrome's own decoder does is tested in a browser.
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { ExportSource } from '../../src/core/export/notes';
import {
  conversionFor,
  convertRules,
  converts,
  fitWithin,
  type ConvertRules,
} from '../../src/core/images/convert';
import type { ImageItem } from '../../src/core/images/job';
import { manifestCsv } from '../../src/core/images/manifest';
import { estimateImages } from '../../src/core/images/plan';
import { countItem, imageReport, noTotals } from '../../src/core/images/report';
import { imageSize } from '../../src/core/images/size';
import { typeFromBytes, type ImageType } from '../../src/core/images/type';
import { clampSettings } from '../../src/core/settings/schema';
import { SAMPLES } from '../samples/images';

const AS_IT_CAME: ConvertRules = {
  format: 'original',
  maxSide: 0,
  quality: 90,
  background: '#ffffff',
};
const rules = (some: Partial<ConvertRules>): ConvertRules => ({ ...AS_IT_CAME, ...some });

const text = (value: string): number[] => Array.from(value, (letter) => letter.charCodeAt(0));
const uint32 = (value: number): number[] => [24, 16, 8, 0].map((by) => (value >>> by) & 0xff);

/** A PNG's first bytes only: enough to say how large it is. */
const pngOf = (width: number, height: number): Uint8Array =>
  new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...[...uint32(13), ...text('IHDR'), ...uint32(width), ...uint32(height)],
  ]);

const box = (name: string, ...inside: number[][]): number[] => {
  const content = inside.flat();
  return [...uint32(content.length + 8), ...text(name), ...content];
};

describe('an image’s size from its header (DESIGN §9.5, D50)', () => {
  it('[D50] of every type Chrome decodes', () => {
    const sizeOf = (sample: Uint8Array): unknown => {
      const type = typeFromBytes(sample) as ImageType;
      const size = imageSize(sample, type);
      return [type, size === null ? null : `${size.width} × ${size.height}`];
    };
    expect(sizeOf(SAMPLES.jpeg)).toEqual(['jpeg', '120 × 80']);
    // As stored: turning it swaps the sides, which changes neither the longest nor the memory.
    expect(sizeOf(SAMPLES.rotatedJpeg)).toEqual(['jpeg', '120 × 80']);
    expect(sizeOf(SAMPLES.png)).toEqual(['png', '120 × 80']);
    expect(sizeOf(SAMPLES.gif)).toEqual(['gif', '120 × 80']);
    expect(sizeOf(SAMPLES.lossyWebp)).toEqual(['webp', '120 × 80']);
    expect(sizeOf(SAMPLES.losslessWebp)).toEqual(['webp', '120 × 80']);
    expect(sizeOf(SAMPLES.clearWebp)).toEqual(['webp', '120 × 80']);
    expect(sizeOf(SAMPLES.movingWebp)).toEqual(['webp', '24 × 16']);
    expect(sizeOf(SAMPLES.avif)).toEqual(['avif', '120 × 80']);
    expect(sizeOf(SAMPLES.movingAvif)).toEqual(['avif', '24 × 16']);
    expect(sizeOf(SAMPLES.bmp)).toEqual(['bmp', '24 × 16']);
    expect(sizeOf(SAMPLES.ico)).toEqual(['ico', '32 × 32']);
    expect(sizeOf(SAMPLES.tiff)).toEqual(['tiff', null]);
  });

  it('[D50] a JPEG’s stands behind any number of other parts, and a BMP may be stored from the top', () => {
    const jpeg = new Uint8Array([
      ...[0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2],
      // Fill bytes, a table that looks like a frame header, a marker that stands alone.
      ...[0xff, 0xff, 0xff, 0xc4, 0, 9, 8, 0, 1, 0, 1, 0, 0, 0xff, 0x01],
      ...[0xff, 0xc2, 0, 11, 8, 0x0b, 0xb8, 0x0f, 0xa0, 1, 0, 0, 0],
    ]);
    expect(imageSize(jpeg, 'jpeg')).toEqual({ width: 4000, height: 3000 });
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0]), 'jpeg')).toBe(
      null,
    );
    const topDown = SAMPLES.bmp.slice();
    new DataView(topDown.buffer).setInt32(22, -16, true);
    expect(imageSize(topDown, 'bmp')).toEqual({ width: 24, height: 16 });
  });

  it('[D50] an AVIF made of tiles has the size of the whole, not of a tile', () => {
    const ispe = (width: number, height: number): number[] =>
      box('ispe', uint32(0), uint32(width), uint32(height));
    const avif = new Uint8Array([
      ...box('ftyp', text('avif'), uint32(0)),
      ...box(
        'meta',
        uint32(0),
        box('hdlr', uint32(0)),
        box('iprp', box('ipco', ispe(512, 512), box('pixi', [0]), ispe(8000, 6000), ispe(9, 9))),
      ),
      ...box('mdat', text('ispe')),
    ]);
    expect(imageSize(avif, 'avif')).toEqual({ width: 8000, height: 6000 });
  });

  it('[D50] a file cut off anywhere, or made to nest without end, is only unreadable', () => {
    for (const sample of Object.values(SAMPLES)) {
      const type = typeFromBytes(sample) as ImageType;
      for (let length = 0; length < Math.min(sample.length, 700); length += 1) {
        expect(() => imageSize(sample.subarray(0, length), type)).not.toThrow();
      }
    }
    const nested = new Uint8Array(400_000);
    const view = new DataView(nested.buffer);
    for (let at = 0; at + 8 <= nested.length; at += 8) {
      view.setUint32(at, nested.length - at);
      nested.set(text('ipco'), at + 4);
    }
    expect(imageSize(nested, 'avif')).toBeNull();
    expect(imageSize(pngOf(0, 10), 'png')).toBeNull();
  });
});

describe('what is converted (F11 "Conversion rules")', () => {
  it('[F11] the same type and no smaller size: the bytes stay exactly as they came', () => {
    expect(conversionFor(SAMPLES.jpeg, 'jpeg', AS_IT_CAME)).toBeNull();
    expect(conversionFor(SAMPLES.jpeg, 'jpeg', rules({ format: 'jpeg' }))).toBeNull();
    expect(conversionFor(SAMPLES.jpeg, 'jpeg', rules({ maxSide: 120 }))).toBeNull();
    // A type Chrome can't read is no matter when nothing is asked of it.
    expect(conversionFor(SAMPLES.tiff, 'tiff', AS_IT_CAME)).toBeNull();
    expect(converts(AS_IT_CAME)).toBe(false);
    expect(converts(rules({ maxSide: 1 }))).toBe(true);
    expect(converts(rules({ format: 'png' }))).toBe(true);
  });

  it('[F11] [D9] another type, or a side too long, is work for the image worker', () => {
    expect(conversionFor(SAMPLES.png, 'png', rules({ format: 'webp', quality: 75 }))).toEqual({
      kind: 'order',
      order: { from: 'png', to: 'webp', maxSide: 0, quality: 75, background: '#ffffff' },
      decoded: 120 * 80 * 4,
    });
    expect(conversionFor(SAMPLES.jpeg, 'jpeg', rules({ maxSide: 119 }))).toMatchObject({
      kind: 'order',
      order: { from: 'jpeg', to: 'jpeg', maxSide: 119 },
    });
  });

  it('[F11] [D50] what can’t be converted is kept, with the reason', () => {
    const why = (bytes: Uint8Array, type: ImageType, some: Partial<ConvertRules>): unknown => {
      const conversion = conversionFor(bytes, type, rules(some));
      return conversion?.kind === 'kept' ? conversion.reason : conversion;
    };
    expect(why(SAMPLES.tiff, 'tiff', { format: 'jpeg' })).toBe('unreadable');
    expect(why(SAMPLES.jpeg.subarray(0, 30), 'jpeg', { format: 'png' })).toBe('unreadable');
    // 40 megapixels are 160 MB once decoded: the most that is taken on.
    expect(why(pngOf(8000, 5000), 'png', { format: 'jpeg' })).toMatchObject({ kind: 'order' });
    expect(why(pngOf(8000, 5001), 'png', { format: 'jpeg' })).toBe('too-large-to-convert');
    expect(why(pngOf(50_000, 50_000), 'png', { maxSide: 1000 })).toBe('too-large-to-convert');
    for (const [sample, type] of [
      [SAMPLES.gif, 'gif'],
      [SAMPLES.avif, 'avif'],
      [SAMPLES.bmp, 'bmp'],
      [SAMPLES.ico, 'ico'],
    ] as const) {
      expect(why(sample, type, { maxSide: 10 })).toBe('cannot-write');
      expect(why(sample, type, { maxSide: 10, format: 'png' })).toMatchObject({ kind: 'order' });
    }
  });

  it('[F11] shrinking keeps the shape, never enlarges, and never ends at nothing', () => {
    expect(fitWithin({ width: 4000, height: 3000 }, 1200)).toEqual({ width: 1200, height: 900 });
    expect(fitWithin({ width: 3000, height: 4000 }, 1200)).toEqual({ width: 900, height: 1200 });
    expect(fitWithin({ width: 400, height: 300 }, 1200)).toEqual({ width: 400, height: 300 });
    expect(fitWithin({ width: 400, height: 300 }, 0)).toEqual({ width: 400, height: 300 });
    expect(fitWithin({ width: 9000, height: 2 }, 100)).toEqual({ width: 100, height: 1 });
  });

  it('[F11] [F14] follows the settings, each held to its range', () => {
    expect(convertRules(clampSettings({}))).toEqual(AS_IT_CAME);
    const stored = {
      imageFormat: 'gif',
      imageMaxSide: 99_999,
      imageQuality: 10,
      jpegBackground: 'red',
    };
    expect(convertRules(clampSettings(stored))).toEqual({
      format: 'original',
      maxSide: 16_383,
      quality: 50,
      background: '#ffffff',
    });
  });
});

describe('what is said about it (F9, F11, P2)', () => {
  it('[F9] the estimate follows the type and size asked for', () => {
    const count = { images: 100, pixels: 400_000_000, unsized: 0 };
    const plain = estimateImages(count, undefined);
    expect(estimateImages(count, undefined, rules({ maxSide: 5000 }))).toEqual(plain);
    const png = estimateImages(count, undefined, rules({ format: 'png' }));
    expect(png.bytes).toBeGreaterThan(plain.bytes * 3);
    const small = estimateImages(count, undefined, rules({ maxSide: 500 }));
    expect(small.bytes).toBeLessThan(plain.bytes / 10);
    // Writing WebP takes longer than fetching: 4 megapixels each, two at a time.
    expect(estimateImages(count, undefined, rules({ format: 'webp' })).ms).toBe(60_000);
    expect(plain.ms).toBe(15_000);
  });

  const place = { productId: '1', title: 'Shirt', position: 1, variants: '', alt: '' };
  const item = (seq: number, some: Partial<ImageItem>): ImageItem => ({
    seq,
    url: `https://cdn.shopify.com/${seq}.jpg`,
    places: [{ ...place, handle: `p${seq}`, path: `p${seq}/${seq}` }],
    status: 'saved',
    part: 1,
    type: 'jpeg',
    bytes: 1_000,
    sha256: 'ab',
    ...some,
  });
  const was = { width: 4000, height: 3000 };
  const items: ImageItem[] = [
    item(1, { made: { from: 'png', bytes: 9_000, was, is: was } }),
    item(2, {
      made: { from: 'jpeg', bytes: 9_000, was, is: { width: 1200, height: 900 } },
    }),
    item(3, { made: { from: 'avif', bytes: 9_000, was, is: { width: 1200, height: 900 } } }),
    item(4, { type: 'gif', kept: 'animated' }),
    item(5, {}),
  ];

  it('[F9] [F11] the manifest names each file as it is saved, and what was done to it', () => {
    const rows = parse(
      manifestCsv(items, () => 'images.zip', 'comma'),
      { bom: true, columns: true },
    ) as Record<string, string>[];
    expect(rows.map((row) => [row['File'], row['File type'], row['Note']])).toEqual([
      ['p1/1.jpg', 'jpeg', 'converted from PNG'],
      ['p2/2.jpg', 'jpeg', 'made smaller, from 4000 × 3000 to 1200 × 900'],
      ['p3/3.jpg', 'jpeg', 'converted from AVIF; made smaller, from 4000 × 3000 to 1200 × 900'],
      ['p4/4.gif', 'gif', 'not converted: it is animated, and only its first frame would be left'],
      ['p5/5.jpg', 'jpeg', ''],
    ]);
  });

  const source = {
    origin: 'https://shop.example',
    status: 'complete',
    currency: 'PKR',
    report: { failedPages: [], variantsMayBeCut: [], warnings: {}, stop: 'last-page' },
  } as unknown as ExportSource;
  const report = (convert: ConvertRules, of: ImageItem[] = items): string => {
    const totals = noTotals();
    for (const one of of) countItem(totals, one);
    return imageReport({
      place: 'Downloads/StoreScan/shop.example/2026-12-23_1430_images-all',
      chromePlace: null,
      loose: false,
      retry: false,
      files: ['images.zip'],
      kind: 'all',
      products: 5,
      missing: 0,
      totals,
      source,
      manifest: true,
      convert,
      ended: 'finished',
      left: 0,
      startedAt: 0,
      finishedAt: 0,
      extensionVersion: '0.0.1',
    });
  };

  it('[F11] [P2] the report counts what was converted, and names what couldn’t be', () => {
    const jpeg = report(rules({ format: 'jpeg', maxSide: 1200, background: '#ffcc00' }));
    expect(jpeg).toContain('Images converted or made smaller: 3\n');
    expect(jpeg).toContain('Images that couldn’t be converted: 1\n');
    expect(jpeg).toContain('Images were converted to JPG.');
    expect(jpeg).toContain('Images with a side over 1200 pixels were made smaller to fit.');
    expect(jpeg).toContain('Quality of JPG and WebP files written here: 90%.');
    expect(jpeg).toContain('Behind transparent images: #ffcc00.');
    expect(jpeg).toContain('lose the details kept inside the file');
    expect(jpeg).toMatch(/Images not converted\n-+\n {2}- p4, image 1: not converted: it is anim/);
    // What was fetched, not what was written.
    expect(jpeg).toContain('Downloaded: 29 KB');
    expect(jpeg).not.toContain('Every file is exactly what the server sent');
  });

  it('[F11] says nothing of quality for PNG, and nothing at all when nothing was asked for', () => {
    const png = report(rules({ format: 'png' }));
    expect(png).not.toContain('Quality');
    expect(png).not.toContain('Behind transparent');
    const plain = report(AS_IT_CAME, [item(5, {})]);
    expect(plain).toContain('Every file is exactly what the server sent');
    expect(plain).not.toContain('converted');
  });
});
