import { createHash } from 'node:crypto';

/** The manifest fields this build step reads or writes. */
export interface Manifest {
  version: string;
  version_name?: string;
  key?: string;
  [field: string]: unknown;
}

/**
 * Chrome's manifest `version` accepts only 1–4 dot-separated integers, each 0–65535, so a semver
 * label such as `1.0.0-beta.1` is invalid there (docs/DESIGN.md §14.1). The numeric part goes to
 * `version`; the full string goes to `version_name` when it carries a label.
 */
export function toChromeVersion(semver: string): { version: string; version_name?: string } {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(semver);
  if (!match) {
    throw new Error(`package.json version "${semver}" is not semver (x.y.z, optional -label)`);
  }
  const parts = match.slice(1, 4).map(Number);
  for (const part of parts) {
    if (part > 65535) {
      throw new Error(`package.json version "${semver}": each number must be at most 65535`);
    }
  }
  const version = parts.join('.');
  return version === semver ? { version } : { version, version_name: semver };
}

/** The manifest written to dist/: the hand-written one with the version from package.json. */
export function buildManifest(source: Manifest, packageVersion: string): Manifest {
  const { version_name: _ignored, ...rest } = source;
  return { ...rest, ...toChromeVersion(packageVersion) };
}

/** Chrome's extension ID for a manifest `key`: SHA-256 of the key, first 32 hex digits as a–p. */
export function extensionIdFromKey(base64Key: string): string {
  const hex = createHash('sha256').update(Buffer.from(base64Key, 'base64')).digest('hex');
  return [...hex.slice(0, 32)]
    .map((digit) => String.fromCharCode(97 + parseInt(digit, 16)))
    .join('');
}
