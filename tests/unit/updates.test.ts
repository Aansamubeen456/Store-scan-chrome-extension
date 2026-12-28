// App-list updates (SRS F15; docs/DESIGN.md §11.5): what may take effect, how often we ask, where
// from, and the commands that make the key and sign a list (docs/app-list.md).
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import shippedSource from '../../data/update-source.json';
import { makeKey, repositoryOf, signList } from '../../scripts/app-list';
import type { FingerprintList } from '../../src/core/fingerprints/list';
import { readUpdateSource } from '../../src/core/fingerprints/source';
import {
  isCheckDue,
  judgeUpdate,
  readVersionHint,
  type Verdict,
} from '../../src/core/fingerprints/update';
import { tampered, testList, testSigner } from './signing';

const signer = await testSigner();
const keys = new Map([['k1', signer.publicKey]]);
const judge = (file: string, inUse = 2, extensionVersion = '0.0.1'): Promise<Verdict> =>
  judgeUpdate(file, { keys, inUse, extensionVersion });
const signed = (list: unknown): Promise<string> => signer.envelope(JSON.stringify(list));
const refused = (reason: string) => ({ kind: 'refused', reason });

describe('whether a downloaded list may take effect', () => {
  it('[F15] [D7] [D21] a newer list with a valid signature is accepted as it is', async () => {
    expect(await judge(await signed(testList()))).toEqual({ kind: 'accepted', list: testList() });
    // Signed over the exact bytes: spacing is part of them.
    const spaced = await signer.envelope(JSON.stringify(testList(), null, 2));
    expect(await judge(spaced)).toMatchObject({ kind: 'accepted' });
  });

  it('[F15] [F15-acceptance] [D7] a changed list, another signer or an unknown key is refused', async () => {
    const file = await signed(testList());
    expect(await judge(tampered(file))).toEqual(refused('signature'));
    // Genuine for someone else's key, sent under our key's name.
    const other = await testSigner();
    expect(await judge(await other.envelope(JSON.stringify(testList())))).toEqual(
      refused('signature'),
    );
    expect(await judge(await signer.envelope(JSON.stringify(testList()), 'k2'))).toEqual(
      refused('key'),
    );
  });

  it('[F15] [D21] a list without a signature, or that isn’t our file, is refused', async () => {
    const file = JSON.parse(await signed(testList())) as Record<string, string>;
    for (const wrong of [
      '',
      '<!doctype html><title>404</title>',
      '[]',
      JSON.stringify(testList()),
      JSON.stringify({ ...file, signature: undefined }),
      JSON.stringify({ ...file, signature: 'AAAA' }),
      JSON.stringify({ ...file, payload: 'not base64!' }),
      JSON.stringify({ ...file, payload: 'A' }),
      JSON.stringify({ ...file, keyId: 1 }),
    ]) {
      expect(await judge(wrong), wrong.slice(0, 40)).toEqual(refused('malformed'));
    }
  });

  it('[F15] [F15-acceptance] an old list, genuinely signed, never replaces the one in use', async () => {
    const file = await signed(testList({ version: 5 }));
    expect(await judge(file, 4)).toMatchObject({ kind: 'accepted' });
    expect(await judge(file, 5)).toEqual(refused('older'));
    expect(await judge(file, 6)).toEqual(refused('older'));
  });

  it('[F15] a list for another Store Scan version says so, even in a format we can’t read', async () => {
    const later = { min: '2.0.0' };
    expect(await judge(await signed(testList({ compatibleExtensionVersions: later })))).toEqual(
      refused('incompatible'),
    );
    const future = { version: 901, compatibleExtensionVersions: later, entries: 'a new shape' };
    expect(await judge(await signed(future))).toEqual(refused('incompatible'));
  });

  it('[F15] [F15-acceptance] signed content still has to keep the limits; a link elsewhere is dropped', async () => {
    const [app] = testList().apps;
    if (app === undefined) throw new Error('no app');
    const bad = [
      { ...testList(), version: '900' },
      { ...testList(), apps: [app, app] },
      { ...testList(), apps: [{ ...app, patterns: { addresses: ['^https://.*$'] } }] },
      'a text',
    ];
    for (const list of bad) expect(await judge(await signed(list))).toEqual(refused('content'));
    expect(await judge(await signer.envelope('{"version":'))).toEqual(refused('content'));
    const elsewhere = { ...app, url: 'https://evil.example/app' };
    const verdict = await judge(await signed(testList({ apps: [elsewhere] })));
    expect(verdict).toEqual({ kind: 'accepted', list: testList() });
  });
});

describe('when we ask, and what the hint says', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = Date.UTC(2026, 11, 23);

  it('[F15] at most once a week, whatever the last check’s result', () => {
    expect(isCheckDue(undefined, now)).toBe(true);
    for (const result of ['current', 'unreachable', 'unfinished', 'signature'] as const) {
      expect(isCheckDue({ time: now - 6 * DAY, result }, now)).toBe(false);
      expect(isCheckDue({ time: now - 7 * DAY, result }, now)).toBe(true);
    }
    // The clock was wrong then: years ahead mustn't hold checks off for years.
    expect(isCheckDue({ time: now + 900 * DAY, result: 'current' }, now)).toBe(true);
  });

  it('[F15] the unsigned hint gives a whole version number or nothing', () => {
    expect(readVersionHint('{"version":3,"publishedAt":"2026-12-23"}')).toBe(3);
    for (const text of ['', 'null', '{}', '{"version":"3"}', '{"version":0}', '{"version":1.5}']) {
      expect(readVersionHint(text)).toBeNull();
    }
  });
});

describe('where updates come from', () => {
  const file = (more: object = {}) => ({
    url: 'https://someone.github.io/list/',
    keys: { k1: signer.publicKey },
    ...more,
  });

  it('[F15] [D8] two fixed addresses in one folder, without a query', () => {
    expect(readUpdateSource(file())).toEqual({
      host: 'someone.github.io',
      versionUrl: 'https://someone.github.io/list/version.json',
      listUrl: 'https://someone.github.io/list/fingerprints.json',
      keys,
    });
  });

  it('[F15] anything but a plain https folder and good public keys means no updates', () => {
    for (const url of [
      null,
      'someone.github.io/list/',
      'http://someone.github.io/list/',
      'https://someone.github.io/list',
      'https://someone.github.io/list/?user=1',
      'https://me:pass@someone.github.io/list/',
    ]) {
      expect(readUpdateSource(file({ url })), String(url)).toBeNull();
    }
    for (const bad of [
      {},
      null,
      { main: signer.publicKey },
      { k1: { ...signer.publicKey, crv: 'Ed448' } },
      { k1: { ...signer.publicKey, x: 'short' } },
      // A private key put there by mistake.
      { k1: { ...signer.publicKey, d: signer.publicKey.x } },
    ]) {
      expect(readUpdateSource(file({ keys: bad }))).toBeNull();
    }
  });

  it('[F15] [D8] the shipped file names our address; without a key yet, updates stay off', () => {
    const { url, keys: shipped } = shippedSource;
    // The address is a good one, whichever keys the file holds.
    expect(readUpdateSource({ url, keys: { k1: signer.publicKey } })).toMatchObject({
      host: 'aansamubeen456.github.io',
      versionUrl: 'https://aansamubeen456.github.io/Store-scan-chrome-extension/version.json',
    });
    const source = readUpdateSource(shippedSource);
    if (Object.keys(shipped).length === 0) expect(source).toBeNull();
    else expect(source?.keys.size).toBe(Object.keys(shipped).length);
    expect(JSON.stringify(shippedSource)).not.toContain('"d"');
  });
});

describe('the publishing commands', () => {
  let folder = '';
  const at = (name: string): string => join(folder, name);
  const paths = () => ({
    listPath: at('list.json'),
    keyPath: at('key.pem'),
    sourcePath: at('source.json'),
    folder,
  });
  const writeList = (list: FingerprintList): void =>
    writeFileSync(at('list.json'), JSON.stringify(list, null, 2));
  const published = (): string => readFileSync(at('fingerprints.json'), 'utf8');

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'storescan-list-'));
    writeFileSync(at('source.json'), '{ "url": null, "keys": {} }');
    writeList(testList());
  });
  afterEach(() => rmSync(folder, { recursive: true }));

  it('[F15] [D7] a list signed with a new key is accepted by the extension', async () => {
    expect(makeKey(at('key.pem'), at('source.json'))).toBe('k1');
    expect(await signList(paths())).toEqual({
      keyId: 'k1',
      version: 900,
      changelog: '## 900 — 2026-12-23\n\n- Apps added: Test App\n',
    });
    const source = readUpdateSource({
      ...(JSON.parse(readFileSync(at('source.json'), 'utf8')) as object),
      url: 'https://someone.github.io/list/',
    });
    if (source === null) throw new Error('no source');
    expect(
      await judgeUpdate(published(), { keys: source.keys, inUse: 899, extensionVersion: '0.0.1' }),
    ).toEqual({ kind: 'accepted', list: testList() });
    expect(readVersionHint(readFileSync(at('version.json'), 'utf8'))).toBe(900);
  });

  it('[F15] a version that isn’t newer is refused, and nothing is written', async () => {
    makeKey(at('key.pem'), at('source.json'));
    await signList(paths());
    const first = published();
    await expect(signList(paths())).rejects.toThrow('isn’t newer than the published 900');
    expect(published()).toBe(first);
    const next = testList({ version: 901 });
    writeList({ ...next, apps: next.apps.map((app) => ({ ...app, name: 'Renamed' })) });
    expect((await signList(paths())).changelog).toContain('- Apps changed: Renamed');
  });

  it('[F15] a second key gets its own id; a key the package doesn’t hold signs nothing', async () => {
    makeKey(at('old.pem'), at('source.json'));
    expect(makeKey(at('key.pem'), at('source.json'))).toBe('k2');
    expect((await signList(paths())).keyId).toBe('k2');
    writeList(testList({ version: 901 }));
    const { privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(at('other.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }));
    await expect(signList({ ...paths(), keyPath: at('other.pem') })).rejects.toThrow('public half');
    await expect(signList({ ...paths(), keyPath: at('list.json') })).rejects.toThrow('private key');
    await expect(signList({ ...paths(), keyPath: at('gone.pem') })).rejects.toThrow('exist');
  });

  it('[F15] a private key is never written into a repository or over a file', () => {
    const inside = join(process.cwd(), 'keys', 'list.pem');
    expect(() => makeKey(inside, at('source.json'))).toThrow('inside the repository');
    expect(existsSync(inside)).toBe(false);
    writeFileSync(at('key.pem'), 'mine');
    expect(() => makeKey(at('key.pem'), at('source.json'))).toThrow('exists already');
    expect(readFileSync(at('key.pem'), 'utf8')).toBe('mine');
    expect(repositoryOf(at('key.pem'))).toBeNull();
  });

  it('[F15] a list the extension would refuse isn’t signed', async () => {
    makeKey(at('key.pem'), at('source.json'));
    const [app] = testList().apps;
    if (app === undefined) throw new Error('no app');
    writeList(testList({ apps: [app, app] }));
    await expect(signList(paths())).rejects.toThrow('duplicate');
    writeList(testList({ apps: [{ ...app, url: 'https://evil.example/' }] }));
    await expect(signList(paths())).rejects.toThrow('outside Shopify');
    expect(existsSync(at('fingerprints.json'))).toBe(false);
  });
});
