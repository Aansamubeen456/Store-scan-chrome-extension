// Product images as jobs, with the real ZIP worker, IndexedDB, Blobs and Web Locks (SRS F9, F11;
// docs/DESIGN.md §5.1, §9; D49, D50, D85): a made-up store is loaded first, then its images saved.
// The image requests and Chrome's downloads are stand-ins here: the end-to-end tests use real ones.
import { describe, expect, it, vi } from 'vitest';
import { savedFilesOf } from '../../src/app/export';
import { countImages, isCollectionImages } from '../../src/app/product-images';
import { PAUSED } from '../../src/app/snapshot-load';
import { retryWays, type ImageItem } from '../../src/core/images/job';
import type { JobRecord } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings, type Settings } from '../../src/core/settings/schema';
import { getJob } from '../../src/db/jobs';
import type { SaveOutcome } from '../../src/platform/downloads';
import { STRINGS } from '../../src/shared/strings';
import { SAMPLES } from '../samples/images';
import {
  CDN,
  closePanel,
  everything,
  file,
  imageJobs,
  jpegOf,
  open,
  reportOf,
  rowsOf,
  zipsOf,
  type SavedFile,
} from './image-support';
import { NOT_FOUND, ORIGIN, stopped, STORE_KEY, testDb } from './support';

const test = testDb();
const { loadStore, openPanel, newestImages, start } = imageJobs(test);

const numbers = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('saving product images (SRS F9)', () => {
  it('[F9] [F11] [D85] one ZIP with a folder for each product, its manifest, and a report', async () => {
    const shared = `${CDN}size-chart.png`;
    const source = await loadStore(3, (id) =>
      id === 3 ? [] : [`//cdn.shopify.com/s/files/1/${id}.png?v=1`, shared],
    );
    const panel = openPanel();
    const job = await stopped(test.db, await start(panel, source));
    expect(job).toMatchObject({
      type: 'product-images',
      state: 'completed',
      progress: { done: 3, total: 3, unit: 'images' },
    });
    // Each address once, however many products use it.
    expect(panel.asked.toSorted()).toEqual(
      [`${CDN}1.png?v=1`, `${CDN}2.png?v=1`, shared].toSorted(),
    );
    const [zip, report] = panel.saved;
    expect(panel.saved).toHaveLength(2);
    expect(zip?.name).toMatch(
      /^StoreScan\/shop\.example\/[\d_-]+_images-all\/shop\.example_images-all_[\d-]+\.zip$/,
    );
    expect(report?.name).toBe(zip?.name.replace('.zip', '_report.txt'));
    expect(savedFilesOf(job)).toEqual(panel.saved.map(({ name }) => name.split('/').pop()));
    const { files, manifest, paths } = await open(zip as SavedFile);
    // The shared one is in both folders; the type is what the bytes say, not the address.
    expect(paths.toSorted()).toEqual([
      'product-1/1.jpg',
      'product-1/size-chart.jpg',
      'product-2/2.jpg',
      'product-2/size-chart.jpg',
    ]);
    expect(files.get('product-2/size-chart.jpg')).toEqual(jpegOf(shared));
    expect(manifest.map((row) => row['File']).toSorted()).toEqual(paths.toSorted());
    expect(new Set(manifest.map((row) => row['ZIP file']))).toEqual(
      new Set([zip?.name.split('/').pop()]),
    );
    const digest = await crypto.subtle.digest('SHA-256', jpegOf(shared));
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    expect(manifest.find((row) => row['Original URL'] === shared)?.['SHA-256']).toBe(hex);
    expect(await reportOf(panel.saved)).toContain('Images saved: 3\n');
  });

  it('[F9] [F11] what isn’t an image is never saved, and every one left out says why', async () => {
    const source = await loadStore(6, (id) => [
      id === 5 ? 'https://img.example/5.png' : `${CDN}${id}.png`,
    ]);
    const answers: Record<string, Outcome> = {
      '2.png': file(new TextEncoder().encode('<html>Sorry</html>'), 'image/png'),
      '3.png': { kind: 'not-available', status: 404, poweredBy: null },
      '4.png': file(new TextEncoder().encode('<svg xmlns="x"/>'), 'image/svg+xml'),
      '6.png': { kind: 'unexpected-page' },
    };
    const panel = openPanel((url) => answers[url.split('/').pop() ?? ''] ?? file(jpegOf(url)));
    const job = await stopped(test.db, await start(panel, source));
    expect(job).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'finished-with-gaps',
    });
    expect(panel.asked.some((url) => url.includes('img.example'))).toBe(false);
    const { paths, manifest } = await open(zipsOf(panel.saved)[0] as SavedFile);
    expect(paths).toEqual(['product-1/1.jpg']);
    const byHandle = Object.fromEntries(
      manifest.map((row) => [row['Handle'], `${row['Status']}: ${row['Note']}`]),
    );
    expect(byHandle).toEqual({
      'product-1': 'saved: ',
      'product-2': 'failed: not an image (server sent image/png)',
      'product-3': 'failed: no longer there',
      'product-4': 'failed: SVG refused: it can’t be read as a drawing',
      'product-5': 'skipped: on another site',
      'product-6': 'failed: not an image (server sent text/html)',
    });
    const report = await reportOf(panel.saved);
    expect(report).toContain('Images that failed: 4\n');
    expect(report).toContain('Images skipped: 1\n');
    expect(report).toContain('product-3, image 1: no longer there');
  });

  it('[F9] only the chosen products, named and laid out as the settings say', async () => {
    const source = await loadStore(4, (id) => [`${CDN}a/photo.png?p=${id}`]);
    const panel = openPanel();
    const flat: Partial<Settings> = { imageFolders: 'flat', imageManifest: false };
    const job = await start(panel, source, flat, {
      kind: 'selected',
      products: 3,
      productIds: ['4', '2', 'gone'],
    });
    await stopped(test.db, job);
    const { paths, manifest } = await open(zipsOf(panel.saved)[0] as SavedFile);
    expect(paths.toSorted()).toEqual(['photo-2.jpg', 'photo.jpg']);
    expect(manifest).toEqual([]);
    expect(panel.asked.map((url) => url.slice(-1)).toSorted()).toEqual(['2', '4']);
    const report = await reportOf(panel.saved);
    expect(report).toContain('Products no longer saved in Store Scan: 1');

    const named = openPanel();
    await stopped(
      test.db,
      await start(
        named,
        source,
        { fileNames: 'template', nameTemplate: '{handle}-{position}' },
        { kind: 'product', products: 1, productIds: ['3'], handle: 'product-3' },
      ),
    );
    expect(named.saved[0]?.name).toContain('_images-product-3_');
    expect((await open(named.saved[0] as SavedFile)).paths).toEqual(['product-3/product-3-01.jpg']);
  });

  it('[F9] "store once" writes the same bytes once, also from another address', async () => {
    const source = await loadStore(3, (id) => [`${CDN}${id}.png`, `${CDN}shared.png`]);
    const same = jpegOf('the same');
    const panel = openPanel((url) => file(url.endsWith('/3.png') ? jpegOf(url) : same.slice()));
    const job = await stopped(
      test.db,
      await start(panel, source, { duplicateImages: 'storeOnce' }),
    );
    expect(job.state).toBe('completed');
    const { paths, manifest } = await open(zipsOf(panel.saved)[0] as SavedFile);
    expect(paths).toHaveLength(2);
    // Every use still has its row, and each points to a file that is there.
    expect(manifest).toHaveLength(6);
    for (const row of manifest) expect(paths).toContain(row['File']);
    expect(await reportOf(panel.saved)).toContain('Image files in the ZIPs: 2\n');
  });

  it('[F9] [F14] above the user’s own number of images it starts only with their OK', async () => {
    const source = await loadStore(1);
    const panel = openPanel();
    const settings = clampSettings({ askBeforeImages: 100 });
    const many = everything(source, { images: { images: 101, repeats: 0 } });
    expect(await panel.images.start(many, settings)).toEqual({ kind: 'needs-ok' });
    const agreed = await panel.images.start({ ...many, agreed: true }, settings);
    expect(agreed.kind).toBe('running');
    expect((await stopped(test.db, await newestImages())).state).toBe('completed');
  });

  it('[F10] [F14] an image larger than the user’s limit isn’t saved, and Chrome’s way is offered', async () => {
    const source = await loadStore(2, (id) => [`${CDN}${id}.png`]);
    const limits = new Set<number | undefined>();
    const panel = openPanel(undefined, {
      request: (url, { maxBytes }) => {
        limits.add(maxBytes);
        return Promise.resolve(
          url.endsWith('2.png') ? { kind: 'too-large' } : file(SAMPLES.png.slice()),
        );
      },
    });
    const settings = clampSettings({ askBeforeFileMb: 20 });
    expect((await panel.images.start(everything(source), settings)).kind).toBe('running');
    const id = await newestImages();
    expect(await stopped(test.db, id)).toMatchObject({ state: 'completed_with_gaps' });
    expect([...limits]).toEqual([20_000_000]);
    const items = (await test.db.getAll('jobItems')) as unknown as ImageItem[];
    const large = items.find(({ status }) => status === 'failed') as ImageItem;
    expect(large.reason).toBe('too-large');
    expect(retryWays(large)).toEqual({ again: false, chrome: true });
  });

  it('[F9] the dialog’s count, and a product to show the names with', async () => {
    const source = await loadStore(3, (id) => (id === 1 ? [] : [`${CDN}${id}.png`]));
    const { signal } = new AbortController();
    const all = await countImages(test.db, source, null, signal);
    expect(all?.count).toMatchObject({ products: 3, without: 1, own: { images: 2 } });
    expect(all?.sample?.handle).toBe('product-2');
    const one = await countImages(test.db, source, ['1'], signal);
    expect(one).toMatchObject({ count: { own: { images: 0 } }, sample: null });
    expect(await countImages(test.db, source, null, AbortSignal.abort())).toBeNull();
  });
});

/** Four files a part, whatever their size. */
const SMALL = { bytes: 1_000_000, files: 4 };

describe('converting (F11, DESIGN §9.5)', () => {
  const PICTURES = [SAMPLES.png, SAMPLES.jpeg, SAMPLES.movingGif, SAMPLES.clearPng, SAMPLES.tiff];
  const picture = (url: string): Outcome => {
    const sample = PICTURES[Number(/(\d+)\.png/.exec(url)?.[1]) - 1];
    // Each job gets bytes of its own: the ZIP worker takes them away.
    return sample === undefined ? NOT_FOUND : file(sample.slice(), 'application/octet-stream');
  };
  const hexOf = async (bytes: Uint8Array): Promise<string> =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice())), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');

  it('[F9] [F11] [D9] every image as asked; one that can’t be is saved as it came, and said so', async () => {
    const source = await loadStore(5);
    const panel = openPanel(picture);
    const settings: Partial<Settings> = { imageFormat: 'jpeg', imageMaxSide: 100 };
    const job = await stopped(test.db, await start(panel, source, settings));
    // Every image was saved: nothing is missing.
    expect(job).toMatchObject({ state: 'completed', progress: { done: 5, total: 5 } });
    const { files, manifest } = await open(zipsOf(panel.saved)[0] as SavedFile);
    expect([...files.keys()].toSorted()).toEqual([
      'product-1/1.jpg',
      'product-2/2.jpg',
      'product-3/3.gif',
      'product-4/4.jpg',
      'product-5/5.tif',
    ]);
    const notes = new Map(manifest.map((row) => [row['File'], row['Note']]));
    expect(notes.get('product-1/1.jpg')).toBe(
      'converted from PNG; made smaller, from 120 × 80 to 100 × 67',
    );
    expect(notes.get('product-2/2.jpg')).toBe('made smaller, from 120 × 80 to 100 × 67');
    expect(notes.get('product-3/3.gif')).toBe(STRINGS.images.kept.animated);
    expect(notes.get('product-5/5.tif')).toBe(STRINGS.images.kept.unreadable);
    expect(files.get('product-3/3.gif')).toEqual(SAMPLES.movingGif);
    // The list describes the files as they are in the ZIP.
    for (const row of manifest) {
      const saved = files.get(row['File'] ?? '') ?? new Uint8Array();
      expect(row['Bytes']).toBe(String(saved.length));
      expect(row['SHA-256']).toBe(await hexOf(saved));
    }
    const report = await reportOf(panel.saved);
    expect(report).toContain('Images converted or made smaller: 3\n');
    expect(report).toContain('Images that couldn’t be converted: 2\n');
    expect(report).toContain(`product-3, image 1: ${STRINGS.images.kept.animated}`);
  });

  it('[F9] [F11] Pause doesn’t wait for an image being converted; Resume converts it', async () => {
    const source = await loadStore(2);
    let stuck = true;
    const real = new URL('../../src/workers/image.worker.ts', import.meta.url);
    const panel = openPanel(picture, {
      startImageWorker: () =>
        stuck
          ? new Worker(URL.createObjectURL(new Blob(['onmessage = () => {};'])))
          : new Worker(real, { type: 'module' }),
    });
    const id = await start(panel, source, { imageFormat: 'webp' });
    await vi.waitFor(() => expect(panel.asked).toHaveLength(2));
    await panel.images.pause(id);
    expect(await getJob(test.db, id)).toMatchObject({
      state: 'paused',
      stateReason: 'user-paused',
    });
    expect(panel.saved).toEqual([]);
    stuck = false;
    await panel.images.resume(id);
    expect((await stopped(test.db, id)).state).toBe('completed');
    const { paths } = await open(zipsOf(panel.saved)[0] as SavedFile);
    // As the job was started, whatever the settings say by now.
    expect(paths.toSorted()).toEqual(['product-1/1.webp', 'product-2/2.webp']);
  });

  it('[F9] [F11] "store once" knows two addresses with the same picture after converting too', async () => {
    const source = await loadStore(2);
    const panel = openPanel(() => file(SAMPLES.png.slice(), 'image/png'));
    const settings: Partial<Settings> = { imageFormat: 'webp', duplicateImages: 'storeOnce' };
    await stopped(test.db, await start(panel, source, settings));
    const { paths, manifest } = await open(zipsOf(panel.saved)[0] as SavedFile);
    expect(paths).toHaveLength(1);
    expect(manifest.map((row) => row['File'])).toEqual([paths[0], paths[0]]);
  });
});

describe('ZIP parts and resuming (DESIGN §9.3, D49)', () => {
  it('[F11] [D49] a large job is saved in numbered parts, each with the manifest of its images', async () => {
    const source = await loadStore(10);
    const panel = openPanel(undefined, { partLimits: SMALL });
    const job = await stopped(test.db, await start(panel, source));
    expect(job.state).toBe('completed');
    const zips = zipsOf(panel.saved);
    expect(zips.map(({ name }) => /_part(\d)\.zip$/.exec(name)?.[1])).toEqual(['1', '2', '3']);
    const opened = await Promise.all(zips.map(open));
    expect(opened.map(({ paths }) => paths.length)).toEqual([4, 4, 2]);
    for (const { paths, manifest } of opened) {
      expect(manifest.map((row) => row['File']).toSorted()).toEqual(paths.toSorted());
    }
    expect(new Set(opened.flatMap(({ paths }) => paths)).size).toBe(10);
  });

  it('[F9] [D49] more copies than a part holds: one file, and the manifest points to it', async () => {
    const source = await loadStore(5, () => [`${CDN}shared.png`]);
    const panel = openPanel(undefined, { partLimits: SMALL });
    await stopped(test.db, await start(panel, source));
    const { paths, manifest } = await open(zipsOf(panel.saved)[0] as SavedFile);
    expect(paths).toEqual(['product-1/shared.jpg']);
    expect(manifest.map((row) => row['File'])).toEqual(Array(5).fill(paths[0]));
  });

  it('[F9] [D49] Pause saves what is there; Resume asks for nothing that was saved', async () => {
    const source = await loadStore(12);
    let answered = 0;
    let reached = (): void => undefined;
    const sixth = new Promise<void>((resolve) => (reached = resolve));
    const panel = openPanel((url, signal) => {
      answered += 1;
      if (answered <= 6) return file(jpegOf(url));
      reached();
      // The rest are still on their way when the user pauses.
      return new Promise((resolve) =>
        signal?.addEventListener('abort', () => resolve({ kind: 'cancelled' })),
      );
    });
    const jobId = await start(panel, source);
    await sixth;
    // Saved within a second, although the images after them never come (§9.1).
    await vi.waitFor(
      async () => expect((await getJob(test.db, jobId))?.progress.done).toBeGreaterThan(0),
      { timeout: 5_000 },
    );
    expect(await panel.images.pause(jobId)).toBe(true);
    const paused = await stopped(test.db, jobId);
    expect(paused).toMatchObject({ state: 'paused', stateReason: 'user-paused' });
    const [first] = zipsOf(panel.saved);
    expect(first?.name).toMatch(/_part1\.zip$/);
    const before = await open(first as SavedFile);
    expect(before.paths.length).toBeGreaterThan(0);

    answered = Number.NEGATIVE_INFINITY;
    panel.asked.length = 0;
    await panel.images.resume(jobId);
    const done = await stopped(test.db, jobId);
    expect(done.state).toBe('completed');
    const again = new Set(panel.asked.map((url) => url.split('/').pop()?.replace('.png', '')));
    for (const path of before.paths) {
      expect(again.has(path.split('/')[1]?.replace('.jpg', ''))).toBe(false);
    }
    const all = await Promise.all(zipsOf(panel.saved).map(open));
    expect(all.flatMap(({ paths }) => paths).toSorted()).toEqual(
      numbers(1, 12)
        .map((id) => `product-${id}/${id}.jpg`)
        .toSorted(),
    );
    expect(savedFilesOf(done)).toHaveLength(3);
  });

  it('[F9] [D49] a closed panel loses only the part it was building', async () => {
    const source = await loadStore(10);
    const first = openPanel(
      (url, signal) =>
        Number(/(\d+)\.png/.exec(url)?.[1]) <= 6
          ? file(jpegOf(url))
          : new Promise((resolve) =>
              signal?.addEventListener('abort', () => resolve({ kind: 'cancelled' })),
            ),
      { partLimits: SMALL },
    );
    const jobId = await start(first, source);
    await vi.waitFor(() => expect(zipsOf(first.saved)).toHaveLength(1), { timeout: 20_000 });
    await closePanel(test, first);
    const kept = await open(first.saved[0] as SavedFile);

    const second = openPanel(undefined, { partLimits: SMALL });
    await vi.waitFor(async () => {
      expect((await second.images.resume(jobId)).kind).toBe('running');
    });
    expect((await stopped(test.db, jobId)).state).toBe('completed');
    expect(second.asked).toHaveLength(6);
    const rest = await Promise.all(zipsOf(second.saved).map(open));
    const paths = [kept, ...rest].flatMap((one) => one.paths);
    expect(paths).toHaveLength(10);
    expect(new Set(paths).size).toBe(10);
    // The same names and folder as before.
    expect(second.saved[0]?.name).toBe(first.saved[0]?.name.replace('_part1', '_part2'));
  });

  it('[F9] [F9-acceptance] [D49] 2,000 images: closed in the middle, nothing saved is asked for again', async () => {
    const count = 2_000;
    // Names Windows would refuse, or keep only one of.
    const nameOf = (id: number): string => ['a:b', 'CON', 'end.', 'Photo', 'photo'][id % 5] ?? '';
    const source = await loadStore(count, (id) => [
      `${CDN}${id}/${encodeURIComponent(nameOf(id))}.png`,
    ]);
    const idOf = (url: string): number => Number(/(\d+)\/[^/]+$/.exec(url)?.[1]);
    const settings = { imageFolders: 'flat' } as const;
    const partLimits = { files: 500, bytes: 1_000_000_000 };
    const first = openPanel(
      (url, signal) =>
        idOf(url) <= 1_200
          ? file(jpegOf(url))
          : new Promise((resolve) =>
              signal?.addEventListener('abort', () => resolve({ kind: 'cancelled' })),
            ),
      { partLimits },
    );
    const jobId = await start(first, source, settings, { agreed: true });
    await vi.waitFor(() => expect(zipsOf(first.saved)).toHaveLength(2), { timeout: 20_000 });
    await closePanel(test, first);
    const kept = await Promise.all(zipsOf(first.saved).map(open));
    expect(kept.map(({ paths }) => paths.length)).toEqual([500, 500]);

    const second = openPanel(undefined, { partLimits });
    await vi.waitFor(async () => {
      expect((await second.images.resume(jobId)).kind).toBe('running');
    });
    await vi.waitFor(async () => expect((await getJob(test.db, jobId))?.state).toBe('completed'), {
      timeout: 20_000,
    });
    // Only what no finished part holds.
    expect(second.asked).toHaveLength(count - 1_000);
    const saved = new Set(
      kept.flatMap(({ manifest }) => manifest.map((row) => row['Original URL'])),
    );
    expect(second.asked.filter((url) => saved.has(url))).toEqual([]);
    const all = [...kept, ...(await Promise.all(zipsOf(second.saved).map(open)))];
    const rows = all.flatMap(({ manifest }) => manifest);
    expect(rows).toHaveLength(count);
    expect(new Set(rows.map((row) => row['Status']))).toEqual(new Set(['saved']));
    const paths = all.flatMap((one) => one.paths);
    expect(new Set(paths.map((path) => path.toLowerCase())).size).toBe(count);
    for (const path of paths) {
      expect(path).toMatch(/^[^<>:"\\|?*]+[^. ]\.jpg$/);
      expect(path).not.toMatch(/^(?:con|prn|aux|nul|com\d|lpt\d)\./i);
    }
  }, 60_000);

  it.each([
    ['is on the disk: it isn’t made again', 'saved', 0],
    ['was lost: its images are asked for again', 'interrupted', 3],
  ] as const)(
    '[F9] [D49] a ZIP Chrome was saving when the panel closed %s',
    async (_name, found, askedAgain) => {
      const source = await loadStore(3);
      const first = openPanel(undefined, {
        save: (_blob, _path, signal, onStart) => {
          onStart?.(41);
          return new Promise<SaveOutcome>((resolve) =>
            signal.addEventListener('abort', () => resolve({ kind: 'cancelled' })),
          );
        },
      });
      const jobId = await start(first, source);
      await vi.waitFor(async () => {
        expect((await getJob(test.db, jobId))?.cursor).toMatchObject({
          delivering: { part: 1, downloadId: 41 },
        });
      });
      await closePanel(test, first);

      const lookUp = vi.fn((): Promise<SaveOutcome> =>
        Promise.resolve(
          found === 'saved'
            ? { kind: 'saved', name: 'images.zip' }
            : { kind: 'interrupted', reason: 'UNKNOWN' },
        ),
      );
      const second = openPanel(undefined, { lookUp });
      await vi.waitFor(async () => {
        expect((await second.images.resume(jobId)).kind).toBe('running');
      });
      const job = await stopped(test.db, jobId);
      expect(job.state).toBe('completed');
      expect(lookUp).toHaveBeenCalledWith(41, expect.anything());
      expect(second.asked).toHaveLength(askedAgain);
      expect(savedFilesOf(job)).toHaveLength(2);
      expect(await reportOf(second.saved)).toContain('Images saved: 3\n');
    },
  );
});

describe('when something goes wrong (DESIGN §5.6, §9.1)', () => {
  const pausedFor = async (jobId: string): Promise<string | undefined> => {
    const job = await stopped(test.db, jobId);
    expect(job.state).toBe('paused');
    return job.stateReason;
  };

  it('[F9] [P2] one image without an answer fails; many in a row pause the job instead', async () => {
    const source = await loadStore(12);
    const one = openPanel((url) =>
      url.endsWith('/3.png') ? { kind: 'timeout' } : file(jpegOf(url)),
    );
    const job = await stopped(test.db, await start(one, source));
    expect(job.stateReason).toBe('finished-with-gaps');
    expect(await reportOf(one.saved)).toContain('product-3, image 1: no answer in time');

    let down = true;
    const many = openPanel((url) => (down ? { kind: 'network-error' } : file(jpegOf(url))));
    const jobId = await start(many, source);
    expect(await pausedFor(jobId)).toBe('images-unreachable');
    expect(many.asked.length).toBeLessThan(12);
    down = false;
    await many.images.resume(jobId);
    // Nothing was given up on: every image is saved.
    expect((await stopped(test.db, jobId)).state).toBe('completed');
    expect((await open(zipsOf(many.saved)[0] as SavedFile)).paths).toHaveLength(12);
  });

  it('[F9] a store that stops us ends the job; what is there is saved, the rest listed', async () => {
    const source = await loadStore(20);
    const panel = openPanel((url) =>
      Number(/(\d+)\.png/.exec(url)?.[1]) <= 6 ? file(jpegOf(url)) : { kind: 'challenge' },
    );
    const job = await stopped(test.db, await start(panel, source));
    expect(job).toMatchObject({ state: 'completed_with_gaps', stateReason: 'stopped-by-store' });
    const { paths, manifest } = await open(zipsOf(panel.saved)[0] as SavedFile);
    expect(paths.length).toBeGreaterThan(0);
    expect(manifest).toHaveLength(20);
    expect(manifest.filter((row) => row['Note'] === 'the job was stopped before it')).toHaveLength(
      20 - paths.length,
    );
    expect(await reportOf(panel.saved)).toContain('THE STORE STOPPED THIS JOB');
  });

  it('[F9] told to wait, it pauses until then, saves what it has, and shows the time', async () => {
    const source = await loadStore(8);
    const until = Date.now() + 600_000;
    const panel = openPanel((url) =>
      url.endsWith('/8.png') ? { kind: 'paused', until } : file(jpegOf(url)),
    );
    const jobId = await start(panel, source);
    expect(await pausedFor(jobId)).toBe('store-limiting');
    expect(panel.images.resumeTime(jobId)).toBe(until);
    expect(zipsOf(panel.saved)).toHaveLength(1);
    expect(await panel.images.cancel(jobId)).toBe(true);
    expect(panel.images.resumeTime(jobId)).toBeNull();
    // Cancelled while paused: the ZIP on the disk still gets its report (P2).
    expect(await reportOf(panel.saved)).toContain('YOU CANCELLED THIS JOB');
  });

  it('[F9] pictures on the store’s own address need the click’s access; Shopify’s CDN doesn’t', async () => {
    const source = await loadStore(2, (id) => [
      id === 1 ? '/cdn/shop/files/own.png' : `${CDN}2.png`,
    ]);
    let ended = true;
    const panel = openPanel(undefined, { access: { hasEnded: () => ended } });
    const jobId = await start(panel, source);
    expect(await pausedFor(jobId)).toBe('access-ended');
    expect(panel.asked.some((url) => url.startsWith(ORIGIN))).toBe(false);
    ended = false;
    await panel.images.resume(jobId);
    expect((await stopped(test.db, jobId)).state).toBe('completed');
    expect(panel.asked).toContain(`${ORIGIN}/cdn/shop/files/own.png`);
  });

  it.each([
    ['FILE_NO_SPACE', 'disk-full'],
    ['FILE_FAILED', 'download-failed'],
  ])(
    '[F9] [F11] a ZIP Chrome can’t save (%s) pauses the job; Resume makes it again',
    async (reason, why) => {
      const source = await loadStore(6);
      let fails = true;
      const names: string[] = [];
      const panel = openPanel(undefined, {
        partLimits: SMALL,
        save: (_blob, path) => {
          const name = path.split('/').pop() ?? '';
          if (fails && name.includes('_part2')) {
            return Promise.resolve({ kind: 'interrupted', reason });
          }
          names.push(name);
          return Promise.resolve({ kind: 'saved', name });
        },
      });
      const jobId = await start(panel, source);
      expect(await pausedFor(jobId)).toBe(why);
      expect(names).toHaveLength(1);
      fails = false;
      panel.asked.length = 0;
      await panel.images.resume(jobId);
      expect((await stopped(test.db, jobId)).state).toBe('completed');
      // Only the lost part's images.
      expect(panel.asked).toHaveLength(2);
      expect(names.map((name) => /_(part\d|report)/.exec(name)?.[1])).toEqual([
        'part1',
        'part2',
        'report',
      ]);
    },
  );

  it('[D50] a ZIP worker that dies pauses the job; Resume starts another', async () => {
    const source = await loadStore(3);
    let healthy = false;
    const panel = openPanel(undefined, {
      startWorker: () => {
        const real = new URL('../../src/workers/zip.worker.ts', import.meta.url);
        const broken = URL.createObjectURL(
          new Blob(['self.onmessage = () => { throw new Error("out of memory"); }'], {
            type: 'text/javascript',
          }),
        );
        return new Worker(healthy ? real : broken, { type: 'module' });
      },
    });
    const jobId = await start(panel, source);
    expect(await pausedFor(jobId)).toBe('worker-crashed');
    expect(panel.saved).toEqual([]);
    healthy = true;
    await panel.images.resume(jobId);
    expect((await stopped(test.db, jobId)).state).toBe('completed');
    expect((await open(zipsOf(panel.saved)[0] as SavedFile)).paths).toHaveLength(3);
  });

  it('[F9] [P2] with nothing saved the job fails, and its list and report say why', async () => {
    const source = await loadStore(2);
    const panel = openPanel(() => ({ kind: 'refused' }));
    const job = await stopped(test.db, await start(panel, source));
    expect(job).toMatchObject({ state: 'failed', stateReason: 'nothing-saved' });
    const [list, report] = panel.saved;
    expect(panel.saved).toHaveLength(2);
    expect(list?.name).toMatch(/_manifest\.csv$/);
    const rows = rowsOf((await list?.blob.text()) ?? '');
    expect(rows.map((row) => row['Note'])).toEqual(Array(2).fill('the server refused it'));
    expect(await report?.blob.text()).toContain('Images saved: 0\n');
  });

  it('[F9] cancelling keeps the ZIPs already saved, with a report of what is missing', async () => {
    const source = await loadStore(9);
    const panel = openPanel(
      (url, signal) =>
        Number(/(\d+)\.png/.exec(url)?.[1]) <= 6
          ? file(jpegOf(url))
          : new Promise((resolve) =>
              signal?.addEventListener('abort', () => resolve({ kind: 'cancelled' })),
            ),
      { partLimits: SMALL },
    );
    const jobId = await start(panel, source);
    await vi.waitFor(() => expect(zipsOf(panel.saved)).toHaveLength(1), { timeout: 20_000 });
    // The part's own step in the database, before the cancel.
    await vi.waitFor(async () => {
      expect(savedFilesOf((await getJob(test.db, jobId)) as JobRecord)).toHaveLength(1);
    });
    await panel.images.cancel(jobId);
    expect((await stopped(test.db, jobId)).state).toBe('cancelled');
    await vi.waitFor(async () => {
      expect(await reportOf(panel.saved)).toContain('YOU CANCELLED THIS JOB: 5 images');
    });
    expect(zipsOf(panel.saved)).toHaveLength(1);
  });

  it('[F9] a job whose load was deleted, or whose record can’t be read, says so', async () => {
    const source = await loadStore(1);
    const panel = openPanel();
    const { result, job } = await panel.engine.start(
      {
        type: 'product-images',
        storeKey: STORE_KEY,
        scope: { snapshotId: 'gone', kind: 'all', products: 1 },
        settings: clampSettings({}),
        unit: 'images',
      },
      // Queued behind nothing: paused at once, then resumed as an image job.
      async (ctx) => {
        await ctx.pause('user-paused');
        return PAUSED;
      },
      'read',
    );
    expect(result.kind).toBe('running');
    await vi.waitFor(async () => {
      expect((await getJob(test.db, job.id))?.state).toBe('paused');
    });
    await vi.waitFor(async () => {
      expect((await panel.images.resume(job.id)).kind).toBe('running');
    });
    await vi.waitFor(async () => {
      expect(await getJob(test.db, job.id)).toMatchObject({
        state: 'failed',
        stateReason: 'data-deleted',
      });
    });
    expect(isCollectionImages({ type: 'product-images', scope: job.scope })).toBe(false);
    expect(source.id).not.toBe('gone');
  });
});
