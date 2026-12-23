// Publishing the app list (SRS F15 "Our publishing process"; docs/DESIGN.md §11.5; docs/app-list.md):
// making the signing key, signing the list, and checking the result with the extension's own code.
// key-fingerprints.ts and sign-fingerprints.ts are the commands. Both run offline.
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readFingerprintList, type FingerprintList } from '../src/core/fingerprints/list';
import { readUpdateSource, type ListKey } from '../src/core/fingerprints/source';
import { judgeUpdate, readVersionHint } from '../src/core/fingerprints/update';

/** A reason to stop that the person running the command can act on. */
export class Stop extends Error {}

interface SourceFile {
  url: string | null;
  keys: Record<string, ListKey>;
}

const readSourceFile = (path: string): SourceFile =>
  JSON.parse(readFileSync(path, 'utf8')) as SourceFile;

/** The git repository a path is in, or null. A private key must never be in one (§11.5). */
export function repositoryOf(path: string): string | null {
  for (let folder = dirname(resolve(path)); ; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) return folder;
    if (dirname(folder) === folder) return null;
  }
}

function publicHalf(key: KeyObject): ListKey {
  const { kty, crv, x } = createPublicKey(key).export({ format: 'jwk' });
  if (kty !== 'OKP' || crv !== 'Ed25519' || x === undefined) {
    throw new Stop('That isn’t an Ed25519 key.');
  }
  return { kty, crv, x };
}

/**
 * Makes a key pair: the private half goes to `out`, which must be a new file outside every
 * repository; the public half joins data/update-source.json. Returns the new key's id.
 */
export function makeKey(out: string, sourcePath: string): string {
  const repository = repositoryOf(out);
  if (repository !== null) {
    throw new Stop(
      `${resolve(out)} is inside the repository ${repository}. Choose another folder.`,
    );
  }
  if (existsSync(out)) throw new Stop(`${resolve(out)} exists already. Nothing was changed.`);
  if (!existsSync(dirname(resolve(out)))) throw new Stop(`${dirname(resolve(out))} doesn’t exist.`);
  const source = readSourceFile(sourcePath);
  const used = Object.keys(source.keys).map((id) => Number(id.slice(1)));
  const id = `k${Math.max(0, ...used) + 1}`;
  const { privateKey } = generateKeyPairSync('ed25519');
  // `wx`: never over a file that is there.
  writeFileSync(out, privateKey.export({ type: 'pkcs8', format: 'pem' }), {
    flag: 'wx',
    mode: 0o600,
  });
  source.keys[id] = publicHalf(privateKey);
  writeFileSync(sourcePath, `${JSON.stringify(source, null, 2)}\n`);
  return id;
}

function readPrivateKey(path: string): KeyObject {
  if (!existsSync(path)) throw new Stop(`${resolve(path)} doesn’t exist.`);
  try {
    return createPrivateKey(readFileSync(path));
  } catch {
    throw new Stop(`${resolve(path)} isn’t a private key this command can read.`);
  }
}

const LIST = 'fingerprints.json';
const HINT = 'version.json';

/** The list a publishing folder holds now, or null for the first one. */
function publishedList(folder: string): FingerprintList | null {
  const path = join(folder, LIST);
  if (!existsSync(path)) return null;
  const { payload } = JSON.parse(readFileSync(path, 'utf8')) as { payload: string };
  const reading = readFingerprintList(JSON.parse(Buffer.from(payload, 'base64').toString('utf8')));
  if (reading.kind !== 'ok') throw new Stop(`${path} holds a list that can’t be read.`);
  return reading.list;
}

function publishedVersion(folder: string, list: FingerprintList | null): number {
  const path = join(folder, HINT);
  const hint = existsSync(path) ? readVersionHint(readFileSync(path, 'utf8')) : 0;
  if (hint === null) throw new Stop(`${path} can’t be read.`);
  return Math.max(hint, list?.version ?? 0);
}

/** What changed since the last published list, for the changelog. */
export function changelog(before: FingerprintList | null, now: FingerprintList): string {
  const lines = [`## ${now.version} — ${now.publishedAt}`, ''];
  const compare = <T extends { name: string }>(
    kind: string,
    was: T[],
    is: T[],
    id: (x: T) => unknown,
  ) => {
    const old = new Map(was.map((entry) => [id(entry), entry]));
    const names = (entries: T[]): string => entries.map(({ name }) => name).join(', ');
    const added = is.filter((entry) => !old.has(id(entry)));
    const changed = is.filter((entry) => {
      const earlier = old.get(id(entry));
      return earlier !== undefined && JSON.stringify(earlier) !== JSON.stringify(entry);
    });
    const kept = new Set(is.map(id));
    const removed = was.filter((entry) => !kept.has(id(entry)));
    if (added.length > 0) lines.push(`- ${kind} added: ${names(added)}`);
    if (changed.length > 0) lines.push(`- ${kind} changed: ${names(changed)}`);
    if (removed.length > 0) lines.push(`- ${kind} removed: ${names(removed)}`);
  };
  compare('Apps', before?.apps ?? [], now.apps, (app) => app.id);
  compare('Themes', before?.themes ?? [], now.themes, (theme) => theme.themeStoreId);
  if (lines.length === 2) lines.push('- No entry changed.');
  return `${lines.join('\n')}\n`;
}

export interface Signed {
  keyId: string;
  version: number;
  changelog: string;
}

/**
 * Signs `listPath` with the private key at `keyPath` and writes the two published files into
 * `folder`. Refuses what the extension would refuse, and a version that isn't newer than the last.
 */
export async function signList(paths: {
  listPath: string;
  keyPath: string;
  sourcePath: string;
  folder: string;
}): Promise<Signed> {
  const { listPath, keyPath, sourcePath, folder } = paths;
  if (!existsSync(folder)) throw new Stop(`${resolve(folder)} doesn’t exist.`);
  const repository = repositoryOf(keyPath);
  if (repository !== null) {
    throw new Stop(`The private key is inside the repository ${repository}. Move it out first.`);
  }
  const payload = readFileSync(listPath);
  const reading = readFingerprintList(JSON.parse(payload.toString('utf8')));
  if (reading.kind !== 'ok')
    throw new Stop(`${listPath} breaks the list’s rules: ${reading.reason}.`);
  if (reading.droppedLinks > 0) {
    throw new Stop(`${listPath} has ${reading.droppedLinks} links outside Shopify’s two stores.`);
  }
  const { list } = reading;
  const before = publishedList(folder);
  const last = publishedVersion(folder, before);
  if (list.version <= last) {
    throw new Stop(
      `Version ${list.version} isn’t newer than the published ${last}. Raise it first.`,
    );
  }

  const key = readPrivateKey(keyPath);
  const { x } = publicHalf(key);
  const source = readSourceFile(sourcePath);
  const keyId = Object.keys(source.keys).find((id) => source.keys[id]?.x === x);
  if (keyId === undefined) {
    throw new Stop(
      `${sourcePath} doesn’t hold this key’s public half, so no Store Scan accepts it.`,
    );
  }
  const envelope = `${JSON.stringify({
    keyId,
    payload: payload.toString('base64'),
    signature: sign(null, payload, key).toString('base64'),
  })}\n`;

  // The extension's own decision, on the exact text that gets published.
  const keys = readUpdateSource({ ...source, url: source.url ?? 'https://not.set/' })?.keys;
  if (keys === undefined) throw new Stop(`${sourcePath} isn’t valid.`);
  const verdict = await judgeUpdate(envelope, {
    keys,
    inUse: last,
    extensionVersion: list.compatibleExtensionVersions.min,
  });
  if (verdict.kind !== 'accepted') throw new Stop(`Store Scan would refuse it: ${verdict.reason}.`);

  // The hint last: until it names the new version, nobody asks for the new file.
  writeFileSync(join(folder, LIST), envelope);
  const { version, publishedAt } = list;
  writeFileSync(join(folder, HINT), `${JSON.stringify({ version, publishedAt })}\n`);
  return { keyId, version, changelog: changelog(before, list) };
}
