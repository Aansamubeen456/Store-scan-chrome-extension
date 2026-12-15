// Licence notices for the code that ships (docs/DESIGN.md §2, §14.1; D31). The build lists every
// npm package whose code ends up in the extension, writes `THIRD_PARTY_NOTICES.txt` from each
// package's own licence file, and fails on a licence outside the allowed list — that is what
// keeps GPL code out without anyone having to remember.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The licences a runtime package may carry (§2). */
export const ALLOWED_LICENCES: readonly string[] = [
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
];

/**
 * The npm package a bundled module comes from, or null for our own code. The last
 * `node_modules/` in the path wins, so a nested copy counts as itself.
 */
export function packageOf(moduleId: string): string | null {
  const path = moduleId.replace(/^\0/, '').replace(/\\/g, '/').split('?')[0] ?? '';
  const at = path.lastIndexOf('/node_modules/');
  if (at < 0) return null;
  const parts = path.slice(at + '/node_modules/'.length).split('/');
  const [first, second] = parts;
  if (first === undefined || first === '') return null;
  if (first.startsWith('@')) return second === undefined ? null : `${first}/${second}`;
  return first;
}

/**
 * The licence we use a package under, or null if none of its offers is allowed. An SPDX `OR`
 * expression is a choice: one allowed alternative is enough — DOMPurify's "(MPL-2.0 OR
 * Apache-2.0)" is used under Apache-2.0 (§2). Anything with `AND` or `WITH` must be added to the
 * list by hand, after a decision.
 */
export function chosenLicence(expression: string | undefined): string | null {
  if (expression === undefined) return null;
  const plain = expression.trim().replace(/^\((.*)\)$/, '$1');
  if (/\b(AND|WITH)\b/.test(plain)) return ALLOWED_LICENCES.includes(plain) ? plain : null;
  const offers = plain.split(/\s+OR\s+/).map((offer) => offer.trim());
  return ALLOWED_LICENCES.find((allowed) => offers.includes(allowed)) ?? null;
}

export interface Notice {
  name: string;
  version: string;
  licence: string;
  text: string;
}

export type NoticeResult = { kind: 'ok'; notice: Notice } | { kind: 'refused'; reason: string };

const LICENCE_FILE = /^(licen[cs]e|copying)(\.(md|txt))?$/i;

/** Reads a package's name, version, licence and licence file from its folder. */
export function readNotice(folder: string): NoticeResult {
  const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as {
    name?: string;
    version?: string;
    license?: string;
  };
  const name = pkg.name ?? folder;
  const licence = chosenLicence(pkg.license);
  if (licence === null) {
    return {
      kind: 'refused',
      reason: `${name}: licence "${pkg.license ?? 'none'}" isn't on the allowed list`,
    };
  }
  const file = existsSync(folder)
    ? readdirSync(folder).find((entry) => LICENCE_FILE.test(entry))
    : undefined;
  if (file === undefined) {
    return { kind: 'refused', reason: `${name}: no licence file to ship with it` };
  }
  return {
    kind: 'ok',
    notice: {
      name,
      version: pkg.version ?? 'unknown',
      licence,
      text: readFileSync(join(folder, file), 'utf8').replace(/\r\n/g, '\n').trim(),
    },
  };
}

/** `THIRD_PARTY_NOTICES.txt`: one section per package, sorted by name. */
export function renderNotices(notices: readonly Notice[]): string {
  const sections = [...notices]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((notice) => `${notice.name} ${notice.version} (${notice.licence})\n\n${notice.text}\n`);
  return ['Store Scan includes the following third-party software.\n', ...sections].join(
    `\n${'-'.repeat(72)}\n\n`,
  );
}
