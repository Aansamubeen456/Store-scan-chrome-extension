// What the image job tests share (SRS F9, F11): a made-up store with images, a panel over made-up
// answers and downloads, and the files it saved, opened again. The image requests and Chrome's
// downloads are stand-ins here; the end-to-end tests use real ones.
import { BlobReader, TextWriter, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import { parse } from 'csv-parse/sync';
import { expect, vi } from 'vitest';
import type { ClickAccess } from '../../src/app/access';
import { JobEngine, pauseOrphanedJobs } from '../../src/app/jobs';
import { ImageJobs, type ImageDeps, type ImageStart } from '../../src/app/product-images';
import type { SiteAccess } from '../../src/app/site-access';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings, type Settings } from '../../src/core/settings/schema';
import { getProductsSnapshot } from '../../src/db/catalog';
import type { ProductsSnapshotRow } from '../../src/db/schema';
import { cleanSvg, drawSvg } from '../../src/panel/dom/svg';
import {
  catalogJobs,
  json,
  newestJob,
  NOT_FOUND,
  ORIGIN,
  stopped,
  STORE_KEY,
  type TestDb,
} from './support';

export const CDN = 'https://cdn.shopify.com/s/files/1/';

/** A made-up product's images, by its number; by default one of its own each. */
export type ImagesOf = (id: number) => string[];
const oneEach: ImagesOf = (id) => [`${CDN}${id}.png`];

/** A JPEG of its own for every address: the first bytes, then the address itself. */
export const jpegOf = (url: string, size = 0): Uint8Array<ArrayBuffer> => {
  const name = new TextEncoder().encode(url);
  const bytes = new Uint8Array(Math.max(size, 4 + name.length));
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  bytes.set(name, 4);
  return bytes;
};

export const file = (bytes: Uint8Array<ArrayBuffer>, contentType = 'image/jpeg'): Outcome => ({
  kind: 'image-file',
  bytes,
  contentType,
});

export interface SavedFile {
  name: string;
  blob: Blob;
}

export interface Panel {
  images: ImageJobs;
  engine: JobEngine;
  /** Every address asked for, in order. */
  asked: string[];
  saved: SavedFile[];
}

export type Answer = (url: string, signal: AbortSignal | undefined) => Outcome | Promise<Outcome>;

/** No access to any other site, and none asked for. */
const NO_SITES: Pick<SiteAccess, 'use' | 'readable' | 'follow'> = {
  use: (_ask, _job, begin) => begin(),
  readable: () => Promise.resolve(new Set()),
  follow: () => () => undefined,
};

export const everything = (
  source: ProductsSnapshotRow,
  some: Partial<ImageStart> = {},
): ImageStart => ({
  source,
  kind: 'all',
  products: source.report.received,
  images: { images: 2, repeats: 0 },
  agreed: false,
  ...some,
});

export const rowsOf = (csv: string): Record<string, string>[] =>
  parse(csv, { bom: true, columns: true }) as Record<string, string>[];

/** A ZIP's files: their bytes by path, with the manifest's rows apart. */
export async function open({ blob }: { blob: Blob }) {
  const reader = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  const files = new Map<string, Uint8Array>();
  let manifest: Record<string, string>[] = [];
  for (const entry of await reader.getEntries()) {
    if (entry.directory) continue;
    if (/^manifest(_part\d+)?\.csv$/.test(entry.filename)) {
      manifest = rowsOf(await entry.getData(new TextWriter()));
    } else {
      files.set(entry.filename, await entry.getData(new Uint8ArrayWriter()));
    }
  }
  await reader.close();
  return { files, manifest, paths: [...files.keys()] };
}

export const zipsOf = (saved: readonly SavedFile[]): SavedFile[] =>
  saved.filter(({ name }) => name.endsWith('.zip'));
export const reportOf = async (saved: readonly SavedFile[]): Promise<string> =>
  (await saved.find(({ name }) => name.endsWith('_report.txt'))?.blob.text()) ?? '';

/** The panel goes, and the next one's start-up finds its job left running (§4.6). */
export async function closePanel(test: TestDb, { engine }: Panel): Promise<void> {
  engine.stopAll();
  await vi.waitFor(async () => {
    expect(await pauseOrphanedJobs(test.db, Date.now())).toMatchObject({ changed: 1 });
  });
}

/** The made-up store and its panels, over one test file's database. */
export function imageJobs(test: TestDb) {
  /** Loads a made-up store of `count` products and gives back the load. */
  async function loadStore(
    count: number,
    imagesOf: ImagesOf = oneEach,
  ): Promise<ProductsSnapshotRow> {
    const catalog = catalogJobs(test, (url) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname === '/cart.js') return Promise.resolve(json({ currency: 'PKR' }));
      if (pathname !== '/products.json') return Promise.resolve(NOT_FOUND);
      const first = searchParams.get('page') === null || searchParams.get('page') === '1';
      const products = Array.from({ length: first ? count : 0 }, (_, i) => ({
        id: i + 1,
        title: `Product ${i + 1}`,
        handle: `product-${i + 1}`,
        tags: [],
        options: [{ name: 'Title', position: 1, values: ['Default Title'] }],
        images: imagesOf(i + 1).map((src, at) => ({
          id: (i + 1) * 100 + at,
          src,
          position: at + 1,
        })),
        variants: [{ id: (i + 1) * 10, option1: 'Default Title', price: '5.00', available: true }],
      }));
      return Promise.resolve(json({ products }));
    });
    await catalog.start(
      { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: count },
      clampSettings({}),
    );
    const job = await stopped(test.db, (await newestJob(test.db)).id);
    const snapshot = await getProductsSnapshot(test.db, job.snapshotId ?? '');
    if (snapshot === null) throw new Error('the made-up store did not load');
    return snapshot;
  }

  /** A panel's image jobs over made-up answers; its downloads all succeed unless `save` says else. */
  function openPanel(
    answer: Answer = (url) => file(jpegOf(url)),
    deps: Partial<ImageDeps> = {},
  ): Panel {
    const engine = new JobEngine({ db: test.db, extensionVersion: '0.0.1' });
    const asked: string[] = [];
    const saved: SavedFile[] = [];
    const images = new ImageJobs(engine, {
      db: test.db,
      access: { hasEnded: () => false } as Pick<ClickAccess, 'hasEnded'>,
      sites: NO_SITES,
      extensionVersion: '0.0.1',
      drawings: { clean: cleanSvg, draw: drawSvg },
      readBlob: () => Promise.resolve('gone'),
      request: async (url, { signal }) => {
        asked.push(url);
        return answer(url, signal);
      },
      save: (blob, path) => {
        saved.push({ name: path, blob });
        return Promise.resolve({ kind: 'saved', name: path.split('/').pop() ?? '' });
      },
      pinCeiling: () => () => undefined,
      ...deps,
    });
    test.onClose(() => {
      images.close();
      engine.close();
    });
    return { images, engine, asked, saved };
  }

  async function newestImages(): Promise<string> {
    const jobs = await test.db.getAllFromIndex('jobs', 'storeKey', STORE_KEY);
    const [job] = jobs
      .filter(({ type }) => type === 'product-images')
      .sort((a, b) => b.createdAt - a.createdAt);
    if (job === undefined) throw new Error('no image job');
    return job.id;
  }

  async function start(
    panel: Panel,
    source: ProductsSnapshotRow,
    settings: Partial<Settings> = {},
    some: Partial<ImageStart> = {},
  ): Promise<string> {
    const result = await panel.images.start(everything(source, some), clampSettings(settings));
    if (result.kind !== 'running') throw new Error(`the job did not start: ${result.kind}`);
    return newestImages();
  }

  return { loadStore, openPanel, newestImages, start };
}
