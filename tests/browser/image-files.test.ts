// Where an image job's files go (SRS F11 "Delivery", "Where files go"; docs/DESIGN.md §9.4, §9.6):
// single files through Chrome's downloads, and ZIPs or single files in a folder the user chose. The
// folder is a real one, in the browser's private file system: it behaves as a chosen folder does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inDownloadTurn } from '../../src/app/destination';
import { readImageCursor } from '../../src/core/images/job';
import { getJob } from '../../src/db/jobs';
import { readFolder, saveFolder } from '../../src/db/handles';
import type { SaveOutcome } from '../../src/platform/downloads';
import { askToWrite, pickFolder } from '../../src/platform/folder';
import { STRINGS } from '../../src/shared/strings';
import {
  CDN,
  closePanel,
  file,
  imageJobs,
  jpegOf,
  open,
  reportOf,
  rowsOf,
  type SavedFile,
} from './image-support';
import { stopped, testDb } from './support';

const test = testDb();
const { loadStore, openPanel, start } = imageJobs(test);

/** A saved path without the job's own folder, whose name has the time in it. */
const inside = ({ name }: { name: string }): string => name.split('/').slice(3).join('/');
const csvOf = async (saved: readonly SavedFile[]) =>
  rowsOf((await saved.find(({ name }) => name.endsWith('.csv'))?.blob.text()) ?? '');
const itemsOf = (jobId: string) =>
  test.db.getAll('jobItems', IDBKeyRange.bound([jobId, 1], [jobId, []]));
const isPicture = ({ name }: { name: string }): boolean => /\.jpg$/.test(name);

describe('single files (F11 "Delivery")', () => {
  it('[F11] each image is a file of its own in the job’s folder, with one list and the report', async () => {
    const source = await loadStore(3);
    const panel = openPanel();
    const job = await stopped(test.db, await start(panel, source, { delivery: 'individual' }));
    expect(job).toMatchObject({ state: 'completed', progress: { done: 3, total: 3 } });
    const folders = new Set(panel.saved.map(({ name }) => name.split('/').slice(0, 3).join('/')));
    expect(folders.size).toBe(1);
    expect([...folders][0]).toMatch(/^StoreScan\/shop\.example\/\d{4}-\d\d-\d\d_\d{4}_images-all$/);
    expect(panel.saved.map(inside).toSorted()).toEqual([
      'product-1/1.jpg',
      'product-2/2.jpg',
      'product-3/3.jpg',
      expect.stringMatching(/^shop\.example_images-all_\d{4}-\d\d-\d\d-\d{4}_manifest\.csv$/),
      expect.stringMatching(/^shop\.example_images-all_\d{4}-\d\d-\d\d-\d{4}_report\.txt$/),
    ]);
    const rows = await csvOf(panel.saved);
    expect(rows.map((row) => [row['File'], row['ZIP file']]).toSorted()).toEqual([
      ['product-1/1.jpg', ''],
      ['product-2/2.jpg', ''],
      ['product-3/3.jpg', ''],
    ]);
    expect(await reportOf(panel.saved)).toContain('Single image files: 3\n');
    // The files are saved exactly as they came.
    const first = panel.saved.find(({ name }) => name.endsWith('/1.jpg')) as SavedFile;
    expect(new Uint8Array(await first.blob.arrayBuffer())).toEqual(jpegOf(`${CDN}1.png`));
    expect(readImageCursor(job.cursor)?.place).toBe(`Downloads/${[...folders][0]}`);
  });

  it('[F11] one image, used once, is saved as it is, whatever the setting says', async () => {
    const source = await loadStore(1);
    const panel = openPanel();
    const only = { images: { images: 1, repeats: 0 } };
    await stopped(test.db, await start(panel, source, { delivery: 'zip' }, only));
    expect(panel.saved.some(({ name }) => name.endsWith('.zip'))).toBe(false);
    expect(panel.saved.filter(isPicture).map(inside)).toEqual(['product-1/1.jpg']);
  });

  it('[F11] at most three of Chrome’s downloads run at once', async () => {
    const source = await loadStore(12);
    let now = 0;
    let most = 0;
    const save = async (_blob: Blob, path: string): Promise<SaveOutcome> => {
      now += 1;
      most = Math.max(most, now);
      await new Promise((resolve) => setTimeout(resolve, 5));
      now -= 1;
      return { kind: 'saved', name: path.split('/').pop() ?? '' };
    };
    const panel = openPanel(undefined, { save });
    await stopped(test.db, await start(panel, source, { delivery: 'individual' }));
    expect(most).toBe(3);
    // One that is stopped while it waits for its turn never starts.
    expect(await inDownloadTurn(AbortSignal.abort(), () => save(new Blob(), ''))).toEqual({
      kind: 'cancelled',
    });
  });

  it('[F9] [F11] a copy in every product’s folder, or one file the list points to', async () => {
    const source = await loadStore(3, (id) => [`${CDN}shared.png`, `${CDN}${id}.png`]);
    const copies = openPanel();
    await stopped(test.db, await start(copies, source, { delivery: 'individual' }));
    expect(copies.saved.filter(isPicture)).toHaveLength(6);

    // Product 1's own image has the same bytes as the shared one, from another address.
    const same = openPanel((url) =>
      file(jpegOf(url.endsWith('/1.png') ? `${CDN}shared.png` : url)),
    );
    const settings = { delivery: 'individual', duplicateImages: 'storeOnce' } as const;
    const job = await stopped(test.db, await start(same, source, settings));
    expect(job.state).toBe('completed');
    const names = same.saved.filter(isPicture).map(inside);
    expect(names).toHaveLength(3);
    const rows = await csvOf(same.saved);
    expect(rows).toHaveLength(6);
    for (const row of rows) expect(names).toContain(row['File']);
  });

  it('[F11] the list has the names Chrome gave the files, when it had to change them', async () => {
    const source = await loadStore(2);
    const panel = openPanel(undefined, {
      save: (blob, path) => {
        panel.saved.push({ name: path, blob });
        return Promise.resolve({
          kind: 'saved',
          name: (path.split('/').pop() ?? '').replace('.jpg', ' (1).jpg'),
        });
      },
    });
    await stopped(test.db, await start(panel, source, { delivery: 'individual' }));
    const rows = await csvOf(panel.saved);
    expect(rows.map((row) => row['File']).toSorted()).toEqual([
      'product-1/1 (1).jpg',
      'product-2/2 (1).jpg',
    ]);
  });

  it('[F11] [D49] files Chrome finished after the panel closed are not saved or fetched again', async () => {
    const source = await loadStore(4);
    let ids = 40;
    const hanging = openPanel(undefined, {
      // Chrome has them all under way, and the panel never hears the end.
      save: (_blob, _path, signal, onStart) =>
        new Promise((resolve) => {
          onStart?.((ids += 1));
          signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }));
        }),
    });
    const id = await start(hanging, source, { delivery: 'individual' });
    await vi.waitFor(async () => {
      const items = await itemsOf(id);
      expect(JSON.stringify(items).match(/"downloadId":/g)).toHaveLength(3);
    });
    await closePanel(test, hanging);

    // Two of the three ended well; Chrome lost the third.
    const lookUp = vi.fn((downloadId: number): Promise<SaveOutcome> =>
      Promise.resolve(
        downloadId === 43
          ? { kind: 'interrupted', reason: 'NETWORK_FAILED' }
          : { kind: 'saved', name: `late-${downloadId}.jpg` },
      ),
    );
    const next = openPanel(undefined, { lookUp });
    expect((await next.images.resume(id)).kind).toBe('running');
    expect((await stopped(test.db, id)).state).toBe('completed');
    expect(lookUp.mock.calls.map(([asked]) => asked).toSorted()).toEqual([41, 42, 43]);
    expect(next.asked).toHaveLength(2);
    expect(next.saved.filter(isPicture)).toHaveLength(2);
    const names = (await csvOf(next.saved)).map((row) => row['File']);
    expect(names.filter((name) => name?.includes('late-'))).toHaveLength(2);
  });

  it('[F11] [S6] a file Chrome refuses is listed with its reason; the others are saved', async () => {
    const source = await loadStore(3);
    const panel = openPanel(undefined, {
      save: (blob, path) => {
        panel.saved.push({ name: path, blob });
        return Promise.resolve(
          path.endsWith('/2.jpg')
            ? { kind: 'interrupted', reason: 'FILE_VIRUS_INFECTED' }
            : { kind: 'saved', name: path.split('/').pop() ?? '' },
        );
      },
    });
    const job = await stopped(test.db, await start(panel, source, { delivery: 'individual' }));
    expect(job).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'finished-with-gaps',
    });
    expect(readImageCursor(job.cursor)?.retry).toEqual({ again: 1, chrome: 0, strays: 0 });
    const lost = (await csvOf(panel.saved)).find((row) => row['Status'] === 'failed');
    expect(lost).toMatchObject({ Handle: 'product-2', File: '' });
    expect(lost?.['Note']).toBe(STRINGS.images.writeReasons.FILE_VIRUS_INFECTED);
  });

  it('[F11] [D49] a full disk pauses the job; Resume saves what is missing, and only that', async () => {
    const source = await loadStore(5);
    let full = true;
    const written: string[] = [];
    const panel = openPanel(undefined, {
      save: (_blob, path) => {
        if (full && written.length >= 2) {
          return Promise.resolve({ kind: 'interrupted', reason: 'FILE_NO_SPACE' });
        }
        written.push(path);
        return Promise.resolve({ kind: 'saved', name: path.split('/').pop() ?? '' });
      },
    });
    const id = await start(panel, source, { delivery: 'individual' });
    expect(await stopped(test.db, id)).toMatchObject({
      state: 'paused',
      stateReason: 'disk-full',
    });
    full = false;
    await panel.images.resume(id);
    expect((await stopped(test.db, id)).state).toBe('completed');
    const pictures = written.filter((path) => path.endsWith('.jpg'));
    expect(pictures).toHaveLength(5);
    expect(new Set(pictures).size).toBe(5);
  });

  it('[F11] cancelled, the files that are there keep their list and report', async () => {
    const source = await loadStore(20);
    const panel = openPanel(undefined, {
      save: async (blob, path, signal) => {
        if (path.endsWith('.jpg') && panel.saved.length >= 3) {
          await new Promise((resolve) => signal.addEventListener('abort', resolve));
          return { kind: 'cancelled' };
        }
        panel.saved.push({ name: path, blob });
        return { kind: 'saved', name: path.split('/').pop() ?? '' };
      },
    });
    const id = await start(panel, source, { delivery: 'individual' });
    await vi.waitFor(() => expect(panel.saved.length).toBe(3));
    await panel.images.cancel(id);
    await vi.waitFor(async () => expect(await reportOf(panel.saved)).toContain('YOU CANCELLED'));
    expect((await csvOf(panel.saved)).filter((row) => row['Status'] === 'saved')).toHaveLength(3);
  });
});

describe('a folder the user chose (F11 "Where files go", §9.4)', () => {
  let root: FileSystemDirectoryHandle;

  beforeEach(async () => {
    const all = await navigator.storage.getDirectory();
    root = await all.getDirectoryHandle(`chosen-${crypto.randomUUID()}`, { create: true });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    const all = await navigator.storage.getDirectory();
    await all.removeEntry(root.name, { recursive: true }).catch(() => undefined);
  });

  /** Every file under the folder, by its path. */
  async function tree(
    from: FileSystemDirectoryHandle = root,
    path = '',
    found = new Map<string, File>(),
  ): Promise<Map<string, File>> {
    for await (const [name, handle] of from as unknown as AsyncIterable<
      [string, FileSystemDirectoryHandle | FileSystemFileHandle]
    >) {
      if (handle.kind === 'directory') await tree(handle, `${path}${name}/`, found);
      else found.set(`${path}${name}`, await handle.getFile());
    }
    return found;
  }

  it('[F11] the ZIP is written straight into it; Chrome’s downloads aren’t used at all', async () => {
    const source = await loadStore(3);
    const panel = openPanel();
    const job = await stopped(test.db, await start(panel, source, {}, { folder: root }));
    expect(job.state).toBe('completed');
    expect(panel.saved).toEqual([]);
    const files = await tree();
    const [zip, report] = [...files.keys()].toSorted();
    expect(files.size).toBe(2);
    expect(zip).toMatch(/^StoreScan\/shop\.example\/\d{4}-\d\d-\d\d_\d{4}_images-all\/.+\.zip$/);
    expect(report).toMatch(/_report\.txt$/);
    const { paths, manifest } = await open({ blob: files.get(zip ?? '') as File });
    expect(paths.toSorted()).toEqual(['product-1/1.jpg', 'product-2/2.jpg', 'product-3/3.jpg']);
    expect(manifest).toHaveLength(3);
    const place = readImageCursor(job.cursor)?.place;
    expect(place).toBe(`${root.name}/${zip?.split('/').slice(0, 3).join('/')}`);
    expect(await files.get(report ?? '')?.text()).toContain(`Folder: ${place}\n`);
  });

  it('[F11] [D49] a large job’s parts, and nothing written over by a job of the same minute', async () => {
    const source = await loadStore(6);
    const limits = { partLimits: { bytes: 1_000_000, files: 4 } };
    // Before the panel opens: its engine keeps the clock it starts with.
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 23, 9, 30));
    const panel = openPanel(undefined, limits);
    const first = await start(panel, source, {}, { folder: root });
    expect((await stopped(test.db, first)).state).toBe('completed');
    now.mockReturnValue(Date.UTC(2026, 11, 23, 9, 30, 20));
    const second = await start(panel, source, {}, { folder: root });
    expect(second).not.toBe(first);
    expect((await stopped(test.db, second)).state).toBe('completed');
    const zips = [...(await tree()).keys()].filter((path) => path.endsWith('.zip')).toSorted();
    expect(zips.map((path) => path.split('/')[2]?.replace(/^.*images-all/, ''))).toEqual([
      '-2',
      '-2',
      '',
      '',
    ]);
    // The first part can't know yet that there will be another.
    expect(zips.map((path) => /(_part\d)?\.zip$/.exec(path)?.[1])).toEqual([
      undefined,
      '_part2',
      undefined,
      '_part2',
    ]);
  });

  it('[F11] single files go there too, each complete or not there', async () => {
    const source = await loadStore(3);
    const panel = openPanel();
    const job = await stopped(
      test.db,
      await start(panel, source, { delivery: 'individual' }, { folder: root }),
    );
    expect(job.state).toBe('completed');
    expect(panel.saved).toEqual([]);
    const files = await tree();
    expect(files.size).toBe(5);
    for (const id of [1, 2, 3]) {
      const path = [...files.keys()].find((one) => one.endsWith(`/product-${id}/${id}.jpg`));
      const bytes = new Uint8Array((await files.get(path ?? '')?.arrayBuffer()) ?? []);
      expect(bytes).toEqual(jpegOf(`${CDN}${id}.png`));
    }
  });

  it('[F11] [D49] a ZIP cut off by the panel closing leaves nothing; Resume writes it again', async () => {
    const source = await loadStore(6);
    let hold = true;
    const answer = (url: string, signal: AbortSignal | undefined) =>
      hold && /[56]\.png$/.test(url)
        ? new Promise<{ kind: 'cancelled' }>((resolve) =>
            signal?.addEventListener('abort', () => resolve({ kind: 'cancelled' })),
          )
        : file(jpegOf(url));
    const panel = openPanel(answer);
    const id = await start(panel, source, {}, { folder: root });
    await vi.waitFor(async () => expect((await getJob(test.db, id))?.progress.done).toBe(4), {
      timeout: 5_000,
    });
    await closePanel(test, panel);
    await vi.waitFor(async () => expect(await tree()).toEqual(new Map()), { timeout: 3_000 });

    hold = false;
    const next = openPanel(answer);
    await next.images.resume(id);
    expect((await stopped(test.db, id)).state).toBe('completed');
    const files = await tree();
    const zips = [...files.keys()].filter((path) => path.endsWith('.zip'));
    expect(zips).toHaveLength(1);
    expect((await open({ blob: files.get(zips[0] ?? '') as File })).paths).toHaveLength(6);
  });

  it('[F11] without Chrome’s OK the job waits for a click; Resume asks for it', async () => {
    const source = await loadStore(2);
    const panel = openPanel();
    const { prototype } = FileSystemHandle as unknown as { prototype: object };
    let state = 'prompt';
    const asked = vi.fn(() => Promise.resolve((state = 'granted')));
    vi.spyOn(prototype as { queryPermission(): unknown }, 'queryPermission').mockImplementation(
      () => Promise.resolve(state),
    );
    vi.spyOn(prototype as { requestPermission(): unknown }, 'requestPermission').mockImplementation(
      asked,
    );
    const id = await start(panel, source, {}, { folder: root });
    expect(await stopped(test.db, id)).toMatchObject({
      state: 'paused',
      stateReason: 'folder-unavailable',
    });
    expect(asked).not.toHaveBeenCalled();
    await panel.images.resume(id);
    expect(asked).toHaveBeenCalledOnce();
    expect((await stopped(test.db, id)).state).toBe('completed');
    // Already allowed, or the click too long ago for Chrome to ask.
    expect(await askToWrite(root)).toBe(true);
    state = 'prompt';
    asked.mockRejectedValueOnce(new DOMException('', 'SecurityError'));
    expect(await askToWrite(root)).toBe(false);
  });

  it('[F11] a folder that is gone pauses the job and says so; nothing is lost', async () => {
    const source = await loadStore(4);
    let removal: Promise<void> | null = null;
    const panel = openPanel(async (url) => {
      // Every image waits for it: Chrome doesn't remove a folder while a file in it is written.
      removal ??= navigator.storage
        .getDirectory()
        .then((all) => all.removeEntry(root.name, { recursive: true }));
      await removal;
      return file(jpegOf(url));
    });
    const settings = { delivery: 'individual' } as const;
    const id = await start(panel, source, settings, { folder: root });
    expect(await stopped(test.db, id)).toMatchObject({
      state: 'paused',
      stateReason: 'folder-unavailable',
    });
    const items = await itemsOf(id);
    expect(items.filter(({ status }) => status === 'planned')).toHaveLength(4);
  });

  it('[F11] cancelled while paused: the report goes into the folder, beside the files', async () => {
    const source = await loadStore(6);
    const panel = openPanel(
      (url, signal) =>
        /[56]\.png$/.test(url)
          ? new Promise((resolve) =>
              signal?.addEventListener('abort', () => resolve({ kind: 'cancelled' })),
            )
          : file(jpegOf(url)),
      { partLimits: { bytes: 1_000_000, files: 2 } },
    );
    const id = await start(panel, source, {}, { folder: root });
    await vi.waitFor(async () => expect((await getJob(test.db, id))?.progress.done).toBe(4), {
      timeout: 5_000,
    });
    await panel.images.pause(id);
    await panel.images.cancel(id);
    const files = await tree();
    const report = [...files.entries()].find(([path]) => path.endsWith('_report.txt'))?.[1];
    expect(await report?.text()).toContain('YOU CANCELLED THIS JOB: 2 images weren’t saved.');
    expect(panel.saved).toEqual([]);
  });

  it('[F11] the folder is remembered for the next job; closing the picker changes nothing', async () => {
    expect(await readFolder(test.db)).toBeNull();
    await saveFolder(test.db, root);
    expect(await (await readFolder(test.db))?.isSameEntry(root)).toBe(true);

    const picker = vi.fn((_options: object) => Promise.resolve(root));
    vi.stubGlobal('showDirectoryPicker', picker);
    expect(await pickFolder()).toBe(root);
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ mode: 'readwrite' }));
    picker.mockRejectedValueOnce(new DOMException('', 'AbortError'));
    expect(await pickFolder()).toBeNull();
    picker.mockRejectedValueOnce(new DOMException('', 'SecurityError'));
    await expect(pickFolder()).rejects.toThrow();
  });
});
