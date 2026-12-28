// Access to other sites (SRS F11 "Host permission rule", F14 "Site access"; docs/DESIGN.md §12.2;
// D57), with the real database and browser lock and a stand-in for Chrome's permissions.
import { describe, expect, it, vi } from 'vitest';
import { SiteAccess, type SitePlatform } from '../../src/app/site-access';
import type { JobRecord, JobState } from '../../src/core/jobs/job';
import { grants } from '../../src/db/grants';
import { STORE_KEY, testDb } from './support';

const test = testDb();
const A = 'https://a.example';
const B = 'https://b.example';

/** Chrome: which sites it lets us read, and what it answers when asked for more. */
function fakePermissions(...had: string[]) {
  const has = new Set(had);
  const listeners = new Set<(change: { added: string[]; removed: string[] }) => void>();
  const tell = (added: string[], removed: string[]): void => {
    for (const listener of listeners) listener({ added, removed });
  };
  let answer = true;
  const request = vi.fn((origins: readonly string[]) => {
    const fresh = origins.filter((one) => !has.has(one));
    if (!answer && fresh.length > 0) return Promise.resolve(false);
    for (const one of fresh) has.add(one);
    if (fresh.length > 0) tell(fresh, []);
    return Promise.resolve(true);
  });
  const remove = vi.fn((origin: string) => {
    if (has.delete(origin)) tell([], [origin]);
    return Promise.resolve();
  });
  const platform: SitePlatform = {
    request,
    remove,
    has: (origin) => Promise.resolve(has.has(origin)),
    all: () => Promise.resolve([...has]),
    follow: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { platform, has, request, remove, refuse: () => (answer = false) };
}

async function addJob(id: string, state: JobState): Promise<void> {
  await test.db.put('jobs', {
    id,
    type: 'product-images',
    storeKey: STORE_KEY,
    state,
    createdAt: 1,
  } as unknown as JobRecord);
}

async function openAccess(platform: SitePlatform): Promise<SiteAccess> {
  const access = new SiteAccess(test.db, platform);
  test.onClose(() => access.close());
  // What Chrome already allows is known a moment later.
  await new Promise((resolve) => setTimeout(resolve, 0));
  return access;
}

describe('access to other sites', () => {
  it('[F11] [D57] Chrome is asked in the click itself, before anything else happens', async () => {
    const chrome = fakePermissions();
    const access = await openAccess(chrome.platform);
    const ask = access.ask([A, B]);
    // Already asked, although nothing was awaited: Chrome refuses once the click is over.
    expect(chrome.request).toHaveBeenCalledExactlyOnceWith([A, B]);
    expect([...ask.mine]).toEqual([A, B]);
    expect(await ask.granted).toBe(true);
  });

  it('[F11] [D57] removed once the job has ended, but not while another one uses it', async () => {
    const chrome = fakePermissions();
    const access = await openAccess(chrome.platform);
    await addJob('one', 'running');
    await addJob('two', 'paused');
    const begin = vi.fn(() => Promise.resolve('started'));
    const first = access.ask([A, B]);
    expect(await access.use(first, { jobId: 'one', remember: false }, begin)).toBe('started');
    await access.use(access.ask([A]), { jobId: 'two', remember: false }, begin);

    await access.sweep();
    expect(chrome.remove).not.toHaveBeenCalled();
    await addJob('one', 'completed');
    await access.sweep();
    expect([...chrome.has]).toEqual([A]);
    // A paused job keeps its access; a cancelled one doesn't.
    await addJob('two', 'cancelled');
    await Promise.all([access.sweep(), access.sweep()]);
    expect([...chrome.has]).toEqual([]);
    expect(await grants(test.db)).toEqual([]);
    expect(access.list()).toEqual([]);
  });

  it('[F11] "Remember access" keeps it, and access the user gave before is never removed', async () => {
    const chrome = fakePermissions(B);
    const access = await openAccess(chrome.platform);
    expect(access.list()).toEqual([B]);
    await addJob('one', 'running');
    const ask = access.ask([A, B]);
    expect([...ask.mine]).toEqual([A]);
    await access.use(ask, { jobId: 'one', remember: true }, () => Promise.resolve());
    await addJob('one', 'completed');
    await access.sweep();
    expect(access.list()).toEqual([A, B]);
    expect((await grants(test.db)).map(({ origin, jobs }) => [origin, jobs])).toEqual([[A, []]]);
  });

  it('[F11] refused: the job starts all the same, and nothing is noted', async () => {
    const chrome = fakePermissions(B);
    chrome.refuse();
    const access = await openAccess(chrome.platform);
    const begin = vi.fn(() => Promise.resolve());
    await access.use(access.ask([A, B]), { jobId: 'one', remember: true }, begin);
    expect(begin).toHaveBeenCalledOnce();
    expect(await grants(test.db)).toEqual([]);
    // One site of two may be readable already.
    expect([...(await access.readable([A, B]))]).toEqual([B]);
  });

  it('[F11] removed by another job’s end while this one starts: asked for again, unseen', async () => {
    const chrome = fakePermissions(A);
    const access = await openAccess(chrome.platform);
    const ask = access.ask([A]);
    await ask.granted;
    chrome.has.delete(A);
    await access.use(ask, { jobId: 'one', remember: false }, () => Promise.resolve());
    expect(chrome.request).toHaveBeenCalledTimes(2);
    expect(chrome.has.has(A)).toBe(true);
  });

  it('[F11] [F14] Revoke takes it away at once, and everyone who follows hears of it', async () => {
    const chrome = fakePermissions();
    const access = await openAccess(chrome.platform);
    const heard = vi.fn();
    const stop = access.follow(heard);
    await addJob('one', 'running');
    const ask = access.ask([A]);
    await access.use(ask, { jobId: 'one', remember: true }, () => Promise.resolve());
    expect(access.list()).toEqual([A]);
    await access.revoke(A);
    expect(heard).toHaveBeenLastCalledWith({ added: [], removed: [A] });
    expect(access.list()).toEqual([]);
    await vi.waitFor(async () => expect(await grants(test.db)).toEqual([]));
    stop();
    heard.mockClear();
    access.ask([B]);
    expect(heard).not.toHaveBeenCalled();
  });
});
