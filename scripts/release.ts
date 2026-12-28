// What a release has to be before it is made into a ZIP (docs/DESIGN.md §14.4, D61). `npm run package`
// (package.ts beside this) builds it, asks these questions and writes the files.
import { createHash } from 'node:crypto';
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import type { Manifest } from './manifest.ts';

/** What the extension may ask for (SRS B9). Another list needs a decision and a changelog line. */
export const PERMISSIONS = {
  permissions: [
    'activeTab',
    'scripting',
    'sidePanel',
    'contextMenus',
    'storage',
    'unlimitedStorage',
    'downloads',
    'offscreen',
  ],
  optional_host_permissions: ['https://*/*', 'http://*/*'],
} as const;

/** Fields that would let Store Scan do more than B9 says, or be reached from outside (D54). */
const NEVER = [
  'host_permissions',
  'optional_permissions',
  'content_scripts',
  'web_accessible_resources',
  'update_url',
];

/** The Web Store shows this much of it at most. */
export const DESCRIPTION_MAX = 132;

/** A build made for a test carries this file (vite.config.ts), and no release may. */
export const TEST_BUILD_FILE = 'TEST-BUILD.txt';

export type BuildFiles = ReadonlyMap<string, Uint8Array>;

const OURS = [
  /^manifest\.json$/,
  /^THIRD_PARTY_NOTICES\.txt$/,
  /^sw\.js$/,
  /^icons\/(?:16|32|48|128)\.png$/,
  /^inject\/(?:helper\.isolated|probe\.main)\.js$/,
  /^(?:offscreen|panel|welcome)\/index\.html$/,
  /^assets\/[\w.-]+\.(?:css|js)$/,
];
const WORKER = /^assets\/([\w-]+\.worker)-[\w-]+\.js$/;

/** Ways of running code that isn't in the package, or that only exists as text (Web Store rules). */
const FOREIGN_CODE: readonly (readonly [RegExp, string])[] = [
  [/\bnew Function\s*\(/, 'makes code from text (new Function)'],
  [/(?<![\w.$])eval\s*\(/, 'makes code from text (eval)'],
  [/\bimportScripts\s*\(/, 'loads scripts by address (importScripts)'],
  [/\bimport\s*\(\s*["'`](?:https?:)?\/\//, 'imports code from another address'],
  [/data:(?:text|application)\/(?:javascript|wasm)/, 'holds code as a data: address'],
];

export const isSourceMap = (name: string): boolean => name.endsWith('.map');

export function checkManifest(manifest: Manifest): string[] {
  const problems: string[] = [];
  for (const [field, allowed] of Object.entries(PERMISSIONS)) {
    const asked = Array.isArray(manifest[field]) ? (manifest[field] as unknown[]) : [];
    if (JSON.stringify([...asked].sort()) !== JSON.stringify([...allowed].sort())) {
      problems.push(`manifest.json: ${field} isn't SRS B9's list: ${JSON.stringify(asked)}`);
    }
  }
  for (const field of NEVER) {
    if (manifest[field] !== undefined) problems.push(`manifest.json: has ${field}`);
  }
  const { description } = manifest;
  if (typeof description !== 'string' || description.trim() === '') {
    problems.push('manifest.json: has no description, which the Web Store needs');
  } else if (description.length > DESCRIPTION_MAX) {
    problems.push(`manifest.json: description has ${description.length} characters, over 132`);
  }
  return problems;
}

/** What is wrong with these files, source maps aside; `workers` are the names in src/workers. */
export function checkFiles(files: BuildFiles, workers: readonly string[]): string[] {
  const problems: string[] = [];
  const found = new Set<string>();
  for (const [name, bytes] of files) {
    if (isSourceMap(name)) continue;
    if (name === TEST_BUILD_FILE) {
      problems.push('this build was made for a test (STORESCAN_UPDATE_SOURCE)');
      continue;
    }
    if (!OURS.some((shape) => shape.test(name))) {
      problems.push(`${name}: not a file this build makes`);
      continue;
    }
    const worker = WORKER.exec(name)?.[1];
    if (worker !== undefined) {
      if (workers.includes(worker)) found.add(worker);
      else problems.push(`${name}: a worker that isn't in src/workers`);
    }
    if (!/\.(?:css|html|js)$/.test(name)) continue;
    const text = new TextDecoder().decode(bytes);
    if (text.includes('sourceMappingURL=')) problems.push(`${name}: links to a source map`);
    if (name.endsWith('.js')) {
      for (const [code, what] of FOREIGN_CODE) {
        if (code.test(text)) problems.push(`${name}: ${what}`);
      }
    }
    if (name.endsWith('.html')) {
      for (const [, address = ''] of text.matchAll(/\s(?:src|href)="([^"]*)"/g)) {
        if (!/^\/(?!\/)/.test(address)) problems.push(`${name}: loads ${address}`);
      }
      if (/<script(?![^>]*\ssrc=)/.test(text)) problems.push(`${name}: has a script inside it`);
    }
  }
  for (const worker of workers) {
    if (!found.has(worker)) problems.push(`${worker}: missing from the build`);
  }
  return problems;
}

/**
 * The manifest for the Web Store: without `key`, which it refuses in an item's first upload. The team's
 * ZIP keeps it, so that everyone's extension has the same ID (§14.3).
 */
export function forWebStore(manifest: Manifest): Manifest {
  const { key: _teamOnly, ...rest } = manifest;
  return rest;
}

/**
 * The files as a ZIP with the manifest at its root. The same files give the same bytes, on any day and
 * any computer: sorted, without the time they were made.
 */
export async function zipOf(files: BuildFiles, manifest: Manifest): Promise<Uint8Array> {
  const zip = new ZipWriter(new Uint8ArrayWriter(), {
    useWebWorkers: false,
    extendedTimestamp: false,
    lastModDate: new Date(2026, 0, 1),
  });
  for (const name of [...files.keys()].filter((one) => !isSourceMap(one)).sort()) {
    const bytes = files.get(name) ?? new Uint8Array();
    await zip.add(
      name,
      name === 'manifest.json'
        ? new TextReader(`${JSON.stringify(manifest, null, 2)}\n`)
        : new Uint8ArrayReader(bytes),
    );
  }
  return zip.close();
}

export const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

export interface Release {
  version: string;
  /** Of the team's ZIP. None: this version hasn't been given to anyone yet. */
  sha256: string | null;
}

/** The versions in CHANGELOG.md, in its order: the newest first. */
export function releasesIn(changelog: string): Release[] {
  return changelog
    .replaceAll('\r\n', '\n')
    .split(/^## /m)
    .slice(1)
    .flatMap((section) => {
      const version = /^\d+\.\d+\.\d+[\w.+-]*/.exec(section)?.[0];
      if (version === undefined) return [];
      return [{ version, sha256: /\b[0-9a-f]{64}\b/.exec(section)?.[0] ?? null }];
    });
}
