// Images on other sites, and another go at what failed (SRS F11 "Host permission rule", "Retry
// failed"; docs/DESIGN.md §9.6, §12.2; D57). Chrome's permissions and downloads are stand-ins here.
import { describe, expect, it, vi } from 'vitest';
import type { AccessChange, SiteAccess, SiteAsk } from '../../src/app/site-access';
import { readImageCursor, readImageScope } from '../../src/core/images/job';
import type { Outcome } from '../../src/core/net/limiter';
import { getJob } from '../../src/db/jobs';
import type { SaveOutcome } from '../../src/platform/downloads';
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
  zipsOf,
  type Panel,
  type SavedFile,
} from './image-support';
import { NOT_FOUND, stopped, testDb } from './support';

const test = testDb();
const { loadStore, openPanel, start, newestImages } = imageJobs(test);

const SITE = 'https://img.example';
const OTHER = 'https://pics.example';
const REFUSED: Outcome = { kind: 'refused', status: 403, poweredBy: null } as unknown as Outcome;

/** One image on Shopify's CDN, one on each of two other sites. */
const threeSites = (id: number): string[] => [
  id === 1 ? `${CDN}1.png` : id === 2 ? `${SITE}/two.png` : `${OTHER}/three.png?w=1`,
];

/** Chrome's answer to the site question, and access that can be taken away again. */
function siteAccess(...granted: string[]) {
  const has = new Set(granted);
  const listeners = new Set<(change: AccessChange) => void>();
  const used: { ask: SiteAsk; jobId: string; remember: boolean }[] = [];
  const sites: Pick<SiteAccess, 'use' | 'readable' | 'follow'> = {
    use: async (ask, { jobId, remember }, begin) => {
      used.push({ ask, jobId, remember });
      if (await ask.granted) for (const origin of ask.origins) has.add(origin);
      return begin();
    },
    readable: (origins) => Promise.resolve(new Set(origins.filter((one) => has.has(one)))),
    follow: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    sites,
    used,
    takeAway(origin: string): void {
      has.delete(origin);
      for (const listener of listeners) listener({ added: [], removed: [origin] });
    },
  };
}

const askFor = (granted: boolean, ...origins: string[]): SiteAsk => ({
  origins,
  mine: new Set(origins),
  granted: Promise.resolve(granted),
});
const withSites = (ask: SiteAsk, remember = false) => ({ sites: { ask, remember } });

/** Chrome downloading addresses itself: each gets the next of these ends, or a plain JPEG. */
function chromeSaves(ends: Record<string, SaveOutcome> = {}) {
  const asked: { url: string; filename: string }[] = [];
  const saveAddress = vi.fn(
    (url: string, filename: string, _signal: AbortSignal, onStart?: (id: number) => void) => {
      asked.push({ url, filename });
      onStart?.(100 + asked.length);
      return Promise.resolve(
        ends[url] ?? {
          kind: 'saved' as const,
          name: (filename.split('/').pop() ?? '').replace('.png', '.jpg'),
          type: 'image/jpeg',
          bytes: 1_234,
        },
      );
    },
  );
  return { asked, saveAddress };
}

const listed = async ({ saved }: Panel): Promise<Record<string, string>[]> => {
  const [zip] = zipsOf(saved);
  if (zip !== undefined) return (await open(zip)).manifest;
  return rowsOf((await saved.find(({ name }) => name.endsWith('.csv'))?.blob.text()) ?? '');
};
const inside = (path: string): string => path.split('/').slice(3).join('/');

describe('images on other sites (F11, D57)', () => {
  it('[F11] left out unless the user wants them; then read like the store’s own', async () => {
    const source = await loadStore(3, threeSites);
    const without = openPanel();
    const partly = await stopped(test.db, await start(without, source));
    expect(partly.state).toBe('completed_with_gaps');
    expect(without.asked).toEqual([`${CDN}1.png`]);
    // Nothing a second try would change: they were left out on purpose.
    expect(readImageCursor(partly.cursor)?.retry).toEqual({ again: 0, chrome: 0, strays: 0 });

    const access = siteAccess();
    const panel = openPanel(undefined, { sites: access.sites });
    const id = await start(panel, source, {}, withSites(askFor(true, SITE, OTHER), true));
    const job = await stopped(test.db, id);
    expect(job.state).toBe('completed');
    expect(access.used).toEqual([
      expect.objectContaining({ jobId: id, remember: true }) as unknown,
    ]);
    expect(panel.asked.toSorted()).toHaveLength(3);
    expect((await open(zipsOf(panel.saved)[0] as SavedFile)).paths).toHaveLength(3);
    // Exact sites, kept with the job for its Resume.
    expect(readImageScope(job.scope)?.sites).toEqual({ origins: [SITE, OTHER], remember: true });
  });

  it('[F11] refused, Chrome downloads those itself, beside the ZIP; the list says so', async () => {
    const source = await loadStore(3, threeSites);
    const { saveAddress, asked } = chromeSaves();
    const panel = openPanel(undefined, { sites: siteAccess().sites, saveAddress });
    const ask = askFor(false, SITE, OTHER);
    const job = await stopped(test.db, await start(panel, source, {}, withSites(ask)));
    expect(job.state).toBe('completed');
    // Never read by us.
    expect(panel.asked).toEqual([`${CDN}1.png`]);
    expect(asked.map(({ url }) => url).toSorted()).toEqual([
      `${SITE}/two.png`,
      `${OTHER}/three.png?w=1`,
    ]);
    expect(asked.map(({ filename }) => inside(filename)).toSorted()).toEqual([
      'product-2/two.png',
      'product-3/three.png',
    ]);
    const rows = await listed(panel);
    // Chrome gave it the ending its server's type calls for.
    expect(rows.find((row) => row['Handle'] === 'product-2')).toMatchObject({
      File: 'product-2/two.jpg',
      'ZIP file': '',
      Status: 'saved',
      Bytes: '1234',
      Note: STRINGS.images.manifest.byChrome,
    });
    expect(await reportOf(panel.saved)).toContain('Single image files: 2\n');
  });

  it('[F11] what Chrome saved that isn’t an image is said, and deleted when the user wants', async () => {
    const source = await loadStore(3, threeSites);
    const { saveAddress } = chromeSaves({
      [`${SITE}/two.png`]: { kind: 'saved', name: 'two.htm', type: 'text/html; charset=utf-8' },
      [`${OTHER}/three.png?w=1`]: { kind: 'interrupted', reason: 'SERVER_FORBIDDEN' },
    });
    const deleteFile = vi.fn((_id: number) => Promise.resolve(true));
    const panel = openPanel(undefined, { sites: siteAccess().sites, saveAddress, deleteFile });
    const ask = askFor(false, SITE, OTHER);
    const id = await start(panel, source, {}, withSites(ask));
    const job = await stopped(test.db, id);
    expect(job.state).toBe('completed_with_gaps');
    expect(readImageCursor(job.cursor)?.retry).toEqual({ again: 1, chrome: 0, strays: 1 });
    const rows = await listed(panel);
    const note = rows.find((row) => row['Handle'] === 'product-2')?.['Note'];
    expect(note).toContain('text/html');
    expect(note).toContain('product-2/two.htm');
    expect(await reportOf(panel.saved)).toContain('Files Chrome saved that aren’t images: 1.');

    const changed = vi.fn();
    panel.engine.follow(changed);
    await panel.images.deleteStrays(id);
    expect(changed).toHaveBeenCalled();
    expect(deleteFile).toHaveBeenCalledOnce();
    // Its place among Chrome's downloads is as it came: either may be first.
    expect([101, 102]).toContain(deleteFile.mock.calls[0]?.[0]);
    const after = readImageCursor((await getJob(test.db, id))?.cursor ?? null);
    // Gone, and worth another go now that nothing is in its place.
    expect(after?.retry?.strays).toBe(0);
  });

  it('[F11] access taken away pauses the job and names the site; Resume asks again', async () => {
    const source = await loadStore(3, threeSites);
    const access = siteAccess();
    let first = true;
    const panel = openPanel(
      (url, signal) => {
        if (!first || !url.startsWith(SITE)) return file(jpegOf(url));
        first = false;
        access.takeAway(SITE);
        return new Promise((resolve) => {
          const end = (): void => resolve({ kind: 'cancelled' });
          if (signal?.aborted === true) end();
          signal?.addEventListener('abort', end);
        });
      },
      { sites: access.sites },
    );
    const id = await start(panel, source, {}, withSites(askFor(true, SITE, OTHER)));
    const paused = await stopped(test.db, id);
    expect(paused).toMatchObject({ state: 'paused', stateReason: 'site-access-removed' });
    expect(readImageCursor(paused.cursor)?.lost).toBe('img.example');

    await panel.images.resume(id, askFor(true, SITE, OTHER));
    const done = await stopped(test.db, id);
    expect(done.state).toBe('completed');
    expect(readImageCursor(done.cursor)?.lost).toBeUndefined();
    expect(access.used).toHaveLength(2);
    const paths = await Promise.all(
      zipsOf(panel.saved).map(async (zip) => (await open(zip)).paths),
    );
    expect(paths.flat()).toHaveLength(3);
  });

  it('[F11] [S6] another site’s bot check ends what is asked of that site, not the job', async () => {
    const source = await loadStore(4, (id) => [id <= 2 ? `${SITE}/${id}.png` : `${CDN}${id}.png`]);
    const panel = openPanel(
      (url) =>
        url.startsWith(SITE) ? ({ kind: 'challenge' } as unknown as Outcome) : file(jpegOf(url)),
      { sites: siteAccess(SITE).sites },
    );
    const job = await stopped(
      test.db,
      await start(panel, source, {}, withSites(askFor(true, SITE))),
    );
    expect(job).toMatchObject({ state: 'completed_with_gaps', stateReason: 'finished-with-gaps' });
    // Chrome may still get them, as the user's own right-click could.
    expect(readImageCursor(job.cursor)?.retry).toMatchObject({ chrome: 2 });
  });

  it('[F11] [D49] a download Chrome finished after the panel closed is looked up, not made twice', async () => {
    const source = await loadStore(3, threeSites);
    const hanging = openPanel(undefined, {
      sites: siteAccess().sites,
      saveAddress: (url, _name, signal, onStart) =>
        new Promise((resolve) => {
          onStart?.(url.startsWith(SITE) ? 71 : 72);
          signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }));
        }),
    });
    const ask = askFor(false, SITE, OTHER);
    const id = await start(hanging, source, {}, withSites(ask));
    await vi.waitFor(async () => {
      const items = await test.db.getAll('jobItems', IDBKeyRange.bound([id, 1], [id, []]));
      expect(JSON.stringify(items).match(/"downloadId":7/g)).toHaveLength(2);
    });
    await closePanel(test, hanging);
    const { saveAddress, asked } = chromeSaves();
    const lookUp = (downloadId: number): Promise<SaveOutcome> =>
      Promise.resolve(
        downloadId === 71
          ? { kind: 'saved', name: 'two.png', type: 'image/png', bytes: 5 }
          : { kind: 'interrupted', reason: 'USER_SHUTDOWN' },
      );
    const next = openPanel(undefined, { sites: siteAccess().sites, saveAddress, lookUp });
    await next.images.resume(id, ask);
    expect((await stopped(test.db, id)).state).toBe('completed');
    expect(asked.map(({ url }) => url)).toEqual([`${OTHER}/three.png?w=1`]);
  });
});

describe('"Retry failed" (F11)', () => {
  it('[F11] [D86] a new job with only what failed, into the same folder, under names that say so', async () => {
    const source = await loadStore(4);
    let down = true;
    const panel = openPanel((url) =>
      down && /[23]\.png$/.test(url) ? NOT_FOUND : file(jpegOf(url)),
    );
    const first = await start(panel, source);
    const ended = await stopped(test.db, first);
    expect(readImageCursor(ended.cursor)?.retry).toEqual({ again: 2, chrome: 0, strays: 0 });
    const [zip] = zipsOf(panel.saved);
    panel.asked.length = 0;
    panel.saved.length = 0;

    // Still down: the second go fails too, and offers a third.
    expect((await panel.images.retry(first, 'again'))?.kind).toBe('running');
    const second = await newestImages();
    expect(await stopped(test.db, second)).toMatchObject({
      state: 'failed',
      stateReason: 'nothing-saved',
      progress: { done: 2, total: 2 },
    });
    expect(panel.asked).toHaveLength(2);
    // The first job has nothing left to offer: they went with the second.
    const after = await getJob(test.db, first);
    expect(after).toMatchObject({ state: ended.state, finishedAt: ended.finishedAt });
    expect(readImageCursor(after?.cursor ?? null)?.retry?.again).toBe(0);
    expect(await panel.images.retry(first, 'again')).toBeNull();

    down = false;
    panel.saved.length = 0;
    await panel.images.retry(second, 'again');
    const third = await stopped(test.db, await newestImages());
    expect(third.state).toBe('completed');
    const [again] = zipsOf(panel.saved);
    // Beside the first job's ZIP, never in its place.
    expect(again?.name).toBe(zip?.name.replace(/\.zip$/, '_retry2.zip'));
    expect((await open(again as SavedFile)).paths.toSorted()).toEqual([
      'product-2/2.jpg',
      'product-3/3.jpg',
    ]);
    expect(await reportOf(panel.saved)).toContain('Another go at images');
  });

  it('[F11] single files that are already there are kept: only the missing copies are saved', async () => {
    const source = await loadStore(3, () => [`${CDN}shared.png`]);
    let bad = true;
    const panel = openPanel(undefined, {
      save: (blob, path) => {
        if (bad && path.includes('/product-2/')) {
          return Promise.resolve({ kind: 'interrupted', reason: 'FILE_ACCESS_DENIED' });
        }
        panel.saved.push({ name: path, blob });
        return Promise.resolve({ kind: 'saved', name: path.split('/').pop() ?? '' });
      },
    });
    const first = await start(panel, source, { delivery: 'individual' });
    expect((await stopped(test.db, first)).state).toBe('failed');
    bad = false;
    await panel.images.retry(first, 'again');
    expect((await stopped(test.db, await newestImages())).state).toBe('completed');
    const pictures = panel.saved.map(({ name }) => inside(name)).filter((n) => n.endsWith('.jpg'));
    expect(pictures).toEqual([
      'product-1/shared.jpg',
      'product-2/shared.jpg',
      'product-3/shared.jpg',
    ]);
  });

  it('[F11] "Let Chrome save them": those that refuse Store Scan or move on, and only by a click', async () => {
    const source = await loadStore(3);
    const { saveAddress, asked } = chromeSaves();
    const panel = openPanel(
      (url) => {
        if (url.endsWith('/1.png')) return REFUSED;
        if (url.endsWith('/2.png')) return { kind: 'redirected', url } as unknown as Outcome;
        return file(jpegOf(url));
      },
      { saveAddress },
    );
    const first = await start(panel, source);
    const ended = await stopped(test.db, first);
    expect(readImageCursor(ended.cursor)?.retry).toEqual({ again: 1, chrome: 2, strays: 0 });
    expect(asked).toEqual([]);
    panel.asked.length = 0;

    await panel.images.retry(first, 'chrome');
    const second = await stopped(test.db, await newestImages());
    expect(second.state).toBe('completed');
    expect(panel.asked).toEqual([]);
    expect(asked.map(({ url }) => url).toSorted()).toEqual([`${CDN}1.png`, `${CDN}2.png`]);
  });
});
