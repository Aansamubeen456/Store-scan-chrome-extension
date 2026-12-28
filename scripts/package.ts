// `npm run package` (docs/DESIGN.md §14.4, D61, D89): the only way to make a release ZIP. It builds into a
// new folder of its own, so nothing left from another build can slip in and a copy in use in Chrome
// stays as it is; checks what came out; and writes release/<version>/. Sends nothing anywhere.
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Manifest } from './manifest.ts';
import {
  checkFiles,
  checkManifest,
  forWebStore,
  isSourceMap,
  releasesIn,
  sha256,
  zipOf,
} from './release.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

function filesIn(folder: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const name of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
    const path = join(folder, name);
    if (statSync(path).isFile()) files.set(name.replaceAll('\\', '/'), readFileSync(path));
  }
  return files;
}

async function makeRelease(build: string): Promise<string[]> {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    version: string;
  };
  const entry = releasesIn(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')).find(
    (one) => one.version === version,
  );
  if (entry === undefined) return [`CHANGELOG.md says nothing about ${version}`];

  // A test's own update address must not get into it, whatever is set where this runs.
  const { STORESCAN_UPDATE_SOURCE: _testsOnly, ...env } = process.env;
  execFileSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build'], {
    cwd: ROOT,
    env: { ...env, STORESCAN_DIST: build },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const files = filesIn(build);
  const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as Manifest;
  const workers = readdirSync(join(ROOT, 'src/workers')).map((name) => basename(name, '.ts'));
  const problems = [...checkManifest(manifest), ...checkFiles(files, workers)];
  if (problems.length > 0) return problems;

  const team = await zipOf(files, manifest);
  const hash = sha256(team);
  if (entry.sha256 !== null && entry.sha256 !== hash) {
    return [
      `${version} is out already, with other contents (${entry.sha256} in CHANGELOG.md).`,
      'Give this one a higher version in package.json.',
    ];
  }

  const folder = join(ROOT, 'release', version);
  const maps = join(folder, 'maps');
  rmSync(maps, { recursive: true, force: true });
  for (const [name, bytes] of files) {
    if (!isSourceMap(name)) continue;
    const path = join(maps, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, bytes);
  }
  const written = [`store-scan-${version}.zip`];
  writeFileSync(join(folder, `store-scan-${version}.zip`), team);
  // The Web Store takes plain version numbers only (§14.1).
  if (manifest.version_name === undefined) {
    const name = `store-scan-${version}-web-store.zip`;
    writeFileSync(join(folder, name), await zipOf(files, forWebStore(manifest)));
    written.push(name);
  }

  const changed = git('status', '--porcelain') !== '';
  process.stdout.write(
    `package — Store Scan ${version}, from commit ${git('rev-parse', '--short', 'HEAD')}` +
      `${changed ? ' with uncommitted changes: for trying out, not for giving to anyone' : ''}\n` +
      written.map((name) => `  ${relative(ROOT, join(folder, name))}\n`).join('') +
      `  For CHANGELOG.md: SHA-256 of store-scan-${version}.zip: ${hash}\n`,
  );
  return [];
}

const work = mkdtempSync(join(tmpdir(), 'storescan-release-'));
try {
  const problems = await makeRelease(join(work, 'build'));
  for (const problem of problems) console.error(`  ✗ ${problem}`);
  if (problems.length > 0) {
    console.error('package — no release was made.');
    process.exitCode = 1;
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
