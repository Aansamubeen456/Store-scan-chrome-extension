import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { chosenLicence, packageOf, readNotice, renderNotices } from '../../scripts/notices';

const scratch = mkdtempSync(join(tmpdir(), 'storescan-notices-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function fakePackage(name: string, licence: string | undefined, file: string | null): string {
  const folder = join(scratch, name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', license: licence }),
  );
  if (file !== null) writeFileSync(join(folder, file), `${name} licence text\r\n`);
  return folder;
}

describe('licence notices (DESIGN §2, §14.1)', () => {
  it('[D31] names the package a bundled module comes from, scoped and nested ones included', () => {
    expect(packageOf('D:/x/node_modules/react-dom/cjs/react-dom.production.js')).toBe('react-dom');
    expect(packageOf('D:\\x\\node_modules\\@zip.js\\zip.js\\lib\\zip-core.js')).toBe(
      '@zip.js/zip.js',
    );
    expect(packageOf('/x/node_modules/a/node_modules/b/index.js?commonjs-proxy')).toBe('b');
    expect(packageOf('\0/x/node_modules/scheduler/index.js')).toBe('scheduler');
    expect(packageOf('D:/x/src/app/jobs.ts')).toBeNull();
  });

  it('[D31] allows only the listed licences; a choice that offers one is used under it', () => {
    expect(chosenLicence('MIT')).toBe('MIT');
    expect(chosenLicence('(MPL-2.0 OR Apache-2.0)')).toBe('Apache-2.0');
    expect(chosenLicence('GPL-3.0-only')).toBeNull();
    expect(chosenLicence('MPL-2.0')).toBeNull();
    expect(chosenLicence('(GPL-2.0 OR MPL-2.0)')).toBeNull();
    expect(chosenLicence('MIT AND GPL-3.0')).toBeNull();
    expect(chosenLicence(undefined)).toBeNull();
  });

  it('[D31] refuses a GPL package and a package with no licence file to ship', () => {
    expect(readNotice(fakePackage('gpl-lib', 'GPL-3.0', 'LICENSE'))).toEqual({
      kind: 'refused',
      reason: 'gpl-lib: licence "GPL-3.0" isn\'t on the allowed list',
    });
    expect(readNotice(fakePackage('no-file', 'MIT', null))).toEqual({
      kind: 'refused',
      reason: 'no-file: no licence file to ship with it',
    });
  });

  it('[D31] writes each package with its own licence text', () => {
    const one = readNotice(fakePackage('zeta', 'ISC', 'LICENCE.md'));
    const two = readNotice(fakePackage('alpha', '(MPL-2.0 OR Apache-2.0)', 'license.txt'));
    if (one.kind !== 'ok' || two.kind !== 'ok') throw new Error('expected both to be allowed');
    const text = renderNotices([one.notice, two.notice]);
    expect(text.indexOf('alpha 1.0.0 (Apache-2.0)')).toBeLessThan(text.indexOf('zeta 1.0.0 (ISC)'));
    expect(text).toContain('zeta licence text\n');
    expect(text).not.toContain('\r');
  });

  it('[D31] every runtime package we ship today is allowed and has its licence file', () => {
    for (const name of ['react', 'react-dom', 'scheduler', 'idb']) {
      expect(readNotice(join('node_modules', name)).kind).toBe('ok');
    }
  });
});
