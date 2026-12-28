// The app-list check against a real IndexedDB and Chrome's own Ed25519 (SRS F15; docs/DESIGN.md
// §11.5): what is sent and when, and what is in use afterwards. The host is a stand-in `fetch`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeSetting } from '../../src/app/settings';
import { checkAtStartup, checkForUpdate, type CheckOutcome } from '../../src/app/updates';
import { readUpdateSource, type UpdateSource } from '../../src/core/fingerprints/source';
import { addDiagnostic, listDiagnostics } from '../../src/db/diagnostics';
import { readFingerprintRow, seedFingerprints } from '../../src/db/fingerprints';
import type { StoreScanDb } from '../../src/db/open';
import { attachDiagnosticsWriter } from '../../src/platform/diagnostics';
import { RESPONSE_LIST_VERSION_MAX_BYTES } from '../../src/shared/limits';
import { tampered, testList, testSigner } from '../unit/signing';
import { fakeChrome, present, testDb } from './support';

const test = testDb();
const signer = await testSigner();
const HOST = 'https://list.test/app-list/';
const source = readUpdateSource({ url: HOST, keys: { k1: signer.publicKey } }) as UpdateSource;
const WEEK = 7 * 24 * 60 * 60 * 1000;

let asked: { url: string; init: RequestInit }[] = [];
let hint: () => Response;
let file: () => Response | Promise<Response>;

const fetchFn: typeof fetch = async (url, init = {}) => {
  asked.push({ url: String(url), init });
  return String(url).endsWith('version.json') ? hint() : file();
};
const check = (byHand = false, db: StoreScanDb = test.db): Promise<CheckOutcome> =>
  checkForUpdate({ db, source, fetchFn }, byHand);
const row = async () => present(await readFingerprintRow(test.db));
const bundled = testList({ version: 2, apps: [] });

beforeEach(async () => {
  fakeChrome('0.0.1');
  asked = [];
  const envelope = await signer.envelope(JSON.stringify(testList()));
  hint = () => Response.json({ version: 900, publishedAt: '2026-12-23' });
  file = () => new Response(envelope);
  await seedFingerprints(test.db, bundled, '0.0.1', 1);
  await writeSetting('appListUpdates', true);
});
afterEach(() => vi.unstubAllGlobals());

describe('what is sent', () => {
  it('[F15] [F15-acceptance] nothing while updates are off, not even for "Check now"', async () => {
    await writeSetting('appListUpdates', false);
    expect(await check()).toBe('off');
    expect(await check(true)).toBe('off');
    fakeChrome('0.0.1');
    expect(await check(true)).toBe('off');
    expect(asked).toEqual([]);
    expect(await row()).not.toHaveProperty('lastCheck');
  });

  it('[F15] nothing while this version has no address', async () => {
    expect(await checkForUpdate({ db: test.db, source: null, fetchFn }, true)).toBe('off');
    expect(asked).toEqual([]);
  });

  it('[F15] [D21] the hint alone when we have the newest list', async () => {
    hint = () => Response.json({ version: 2, publishedAt: '2026-12-23' });
    expect(await check()).toBe('current');
    expect(asked.map(({ url }) => url)).toEqual([`${HOST}version.json`]);
    // Nothing that tells one user from another, and no redirect followed.
    expect(asked[0]?.init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'manual',
    });
    expect(asked[0]?.init).not.toHaveProperty('headers');
  });

  it('[F15] once a week, counted from the start of a check however it ended', async () => {
    hint = () => new Response('gone', { status: 404 });
    expect(await check()).toBe('unreachable');
    expect(await check()).toBe('not-due');
    expect(asked).toHaveLength(1);
    // "Check now" doesn't wait for the week.
    expect(await check(true)).toBe('unreachable');
    expect(asked).toHaveLength(2);
    const stored = await row();
    const last = present(stored.lastCheck);
    await test.db.put(
      'fingerprints',
      { ...stored, lastCheck: { ...last, time: last.time - WEEK } },
      'active',
    );
    expect(await check()).toBe('unreachable');
  });

  it('[F15] of two windows opening at once, one asks', async () => {
    const outcomes = await Promise.all([check(), check()]);
    expect(outcomes.sort()).toEqual(['not-due', 'updated']);
    expect(asked).toHaveLength(2);
  });

  it('[F15] nothing more after updates are turned off halfway', async () => {
    hint = () => {
      void writeSetting('appListUpdates', false);
      return Response.json({ version: 900 });
    };
    expect(await check()).toBe('unfinished');
    expect(asked).toHaveLength(1);
  });

  it('[F15] offline: nothing is sent and the week isn’t used up', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(await check(true)).toBe('offline');
    vi.restoreAllMocks();
    expect(asked).toEqual([]);
    expect(await row()).not.toHaveProperty('lastCheck');
  });
});

describe('at start-up', () => {
  it('[F15] a refusal is noted, and a check that fails never stops the panel', async () => {
    attachDiagnosticsWriter((entry) => addDiagnostic(test.db, entry), true);
    hint = () => new Response('<!doctype html>');
    await checkAtStartup({ db: test.db, source, fetchFn });
    vi.stubGlobal('chrome', {
      storage: { local: { get: () => Promise.reject(new TypeError('made up')) } },
    });
    await checkAtStartup({ db: test.db, source, fetchFn });
    await vi.waitFor(async () =>
      expect(
        (await listDiagnostics(test.db))
          .map(({ area, code, detail }) => [area, code, detail])
          .sort(),
      ).toEqual([
        ['updates', 'fingerprints.check-failed', 'TypeError'],
        ['updates', 'fingerprints.update-refused', 'malformed'],
      ]),
    );
  });
});

describe('what is in use afterwards', () => {
  it('[F15] [D7] a newer signed list is stored, with where it came from and the check', async () => {
    expect(await check()).toBe('updated');
    expect(asked.map(({ url }) => url)).toEqual([
      `${HOST}version.json`,
      `${HOST}fingerprints.json`,
    ]);
    expect(await row()).toMatchObject({
      list: testList(),
      source: 'updated',
      lastCheck: { result: 'updated' },
    });
    // Start-up keeps it over an older shipped list, and a newer shipped one keeps the check's day.
    expect((await seedFingerprints(test.db, bundled, '0.0.1', 2)).version).toBe(900);
    const { lastCheck } = await row();
    await seedFingerprints(test.db, testList({ version: 901 }), '0.0.1', 3);
    expect(await row()).toMatchObject({ list: { version: 901 }, source: 'bundled', lastCheck });
  });

  it.each<[string, () => Promise<Response>]>([
    [
      'signature',
      async () => new Response(tampered(await signer.envelope(JSON.stringify(testList())))),
    ],
    ['malformed', async () => new Response(JSON.stringify(testList()))],
    ['key', async () => new Response(await signer.envelope(JSON.stringify(testList()), 'k9'))],
    // An old file served again behind a hint that promises a new one.
    [
      'older',
      async () => new Response(await signer.envelope(JSON.stringify(testList({ version: 1 })))),
    ],
    ['unreachable', async () => new Response('', { status: 500 })],
    ['unreachable', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])(
    '[F15] [D7] refused (%s): the last good list stays, and the panel can say why',
    async (reason, answer) => {
      file = answer;
      expect(await check()).toBe(reason);
      expect(await row()).toMatchObject({
        list: bundled,
        source: 'bundled',
        lastCheck: { result: reason },
      });
    },
  );

  it('[F15] a hint that is no hint, or far too large, ends the check', async () => {
    hint = () => new Response('<!doctype html>');
    expect(await check()).toBe('malformed');
    hint = () => new Response(' '.repeat(RESPONSE_LIST_VERSION_MAX_BYTES + 1));
    expect(await check(true)).toBe('unreachable');
    expect(asked).toHaveLength(2);
  });

  it('[F15] a list another window stored meanwhile isn’t replaced by an older one', async () => {
    const envelope = await signer.envelope(JSON.stringify(testList()));
    file = async () => {
      await seedFingerprints(test.db, testList({ version: 950 }), '0.0.1', 5);
      return new Response(envelope);
    };
    expect(await check()).toBe('current');
    expect((await row()).list.version).toBe(950);
  });

  it('[F15] a list that can’t be saved leaves the one in use, and says so', async () => {
    const real = test.db.transaction.bind(test.db);
    let writes = 0;
    vi.spyOn(test.db, 'transaction').mockImplementation(((...args: Parameters<typeof real>) => {
      writes += 1;
      // The second write is the list itself; the first noted that a check began.
      if (writes === 2) throw new DOMException('made up', 'QuotaExceededError');
      return real(...args);
    }) as typeof real);
    expect(await check()).toBe('unsaved');
    vi.restoreAllMocks();
    expect(await row()).toMatchObject({ list: bundled, lastCheck: { result: 'unsaved' } });
  });
});
