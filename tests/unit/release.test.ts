// What `npm run package` lets through (docs/DESIGN.md §14.4, D61), and what the checks on GitHub may do
// (§14.5, D63).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { Uint8ArrayReader, TextWriter, ZipReader } from '@zip.js/zip.js';
import { describe, expect, it } from 'vitest';
import updateSource from '../../data/update-source.json';
import { extensionIdFromKey, type Manifest } from '../../scripts/manifest';
import {
  checkFiles,
  checkManifest,
  DESCRIPTION_MAX,
  forWebStore,
  PERMISSIONS,
  releasesIn,
  sha256,
  TEST_BUILD_FILE,
  zipOf,
} from '../../scripts/release';

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8')) as Manifest;
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const files = (more: Record<string, string> = {}): Map<string, Uint8Array> =>
  new Map(
    Object.entries({
      'sw.js': 'let retrieval=1;medieval(retrieval);',
      'manifest.json': '{"version":"0.0.0"}',
      'panel/index.html':
        '<script type="module" crossorigin src="/assets/panel-DG9EI9eu.js"></script>',
      'assets/panel-DG9EI9eu.js': 'import("./strings-BnJRwmNg.js")',
      'assets/panel-DG9EI9eu.js.map': '{}',
      'assets/zip.worker-D-HpY2RQ.js': 'postMessage(1)',
      ...more,
    }).map(([name, text]) => [name, bytes(text)]),
  );

describe('[D61] what a release may ask for', () => {
  it('is SRS B9’s table, word for word', () => {
    const srs = readFileSync('docs/SRS.md', 'utf8');
    const table = srs.slice(
      srs.indexOf('\n## B9.'),
      srs.indexOf('**Deliberately not requested:**'),
    );
    const first = table
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) => line.split('|')[1] ?? '');
    const named = (cells: string[]): string[] =>
      cells.flatMap((cell) => [...cell.matchAll(/`([^`]+)`/g)].map(([, name = '']) => name));
    const isHost = (cell: string): boolean => cell.includes('host permissions');
    expect(named(first.filter((cell) => !isHost(cell)))).toEqual([...PERMISSIONS.permissions]);
    expect(named(first.filter(isHost))).toEqual([...PERMISSIONS.optional_host_permissions]);
  });

  it('is what the manifest asks for', () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(String(manifest['description']).length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });

  it.each<[string, Partial<Manifest>]>([
    ['one more permission', { permissions: [...PERMISSIONS.permissions, 'tabs'] }],
    ['one less', { permissions: PERMISSIONS.permissions.slice(1) }],
    ['none at all', { permissions: undefined }],
    ['another optional site', { optional_host_permissions: ['<all_urls>'] }],
    ['access to sites at install', { host_permissions: ['https://*/*'] }],
    ['optional permissions', { optional_permissions: ['history'] }],
    ['scripts on every page', { content_scripts: [] }],
    ['files a page can load', { web_accessible_resources: [] }],
    ['updates from elsewhere', { update_url: 'https://example.com' }],
    ['no description', { description: undefined }],
    ['a description that is too long', { description: 'x'.repeat(DESCRIPTION_MAX + 1) }],
  ])('refuses %s', (_what, change) => {
    expect(checkManifest({ ...manifest, ...change })).toHaveLength(1);
  });
});

describe('[D61] what a release may hold', () => {
  const problems = (more: Record<string, string>): string[] =>
    checkFiles(files(more), ['zip.worker']);

  it('takes what the build makes, source maps aside', () => {
    expect(problems({})).toEqual([]);
  });

  it.each([
    ['a file of a test build', TEST_BUILD_FILE, 'Made for a test.'],
    ['a file the build doesn’t make', 'notes.txt', ''],
    ['WebAssembly', 'assets/zip-AbCd1234.wasm', ''],
    ['a worker that isn’t ours', 'assets/deflate.worker-AbCd1234.js', ''],
    ['a link to a source map', 'sw.js', '//# sourceMappingURL=sw.js.map'],
    ['eval', 'sw.js', ';eval ("1")'],
    ['new Function', 'sw.js', 'new Function("return 1")()'],
    ['importScripts', 'sw.js', 'importScripts("https://example.com/a.js")'],
    ['code from another address', 'sw.js', 'import("https://example.com/a.js")'],
    ['code in a data: address', 'sw.js', 'new Worker("data:text/javascript,1")'],
    ['a page’s script from elsewhere', 'welcome/index.html', '<script src="//cdn.test/a.js">'],
    ['a script inside a page', 'welcome/index.html', '<script>1</script>'],
  ])('refuses %s', (_what, name, text) => {
    expect(problems({ [name]: text })).toHaveLength(1);
  });

  it('notices a worker that is missing', () => {
    expect(checkFiles(files(), ['zip.worker', 'csv.worker'])).toEqual([
      'csv.worker: missing from the build',
    ]);
  });
});

describe('[D61] the ZIP', () => {
  const read = async (zip: Uint8Array): Promise<Record<string, string>> => {
    const entries = await new ZipReader(new Uint8ArrayReader(zip)).getEntries();
    return Object.fromEntries(
      await Promise.all(
        entries.map(async (entry) => [
          entry.filename,
          entry.directory ? '' : await entry.getData(new TextWriter(), { useWebWorkers: false }),
        ]),
      ),
    ) as Record<string, string>;
  };

  it('is the same, byte for byte, for the same files', async () => {
    const one = await zipOf(files(), manifest);
    const other = await zipOf(new Map([...files()].reverse()), manifest);
    expect(sha256(other)).toBe(sha256(one));
    expect(sha256(await zipOf(files({ 'sw.js': '2' }), manifest))).not.toBe(sha256(one));
  });

  it('has the manifest at its root and no source maps', async () => {
    const inside = await read(await zipOf(files(), manifest));
    expect(Object.keys(inside)).toEqual([
      'assets/panel-DG9EI9eu.js',
      'assets/zip.worker-D-HpY2RQ.js',
      'manifest.json',
      'panel/index.html',
      'sw.js',
    ]);
    expect(JSON.parse(inside['manifest.json'] ?? '')).toEqual(manifest);
  });

  it('[D22] keeps the team’s key, and leaves it out for the Web Store', async () => {
    const store = JSON.parse(
      (await read(await zipOf(files(), forWebStore(manifest))))['manifest.json'] ?? '',
    ) as Manifest;
    expect(store.key).toBeUndefined();
    expect({ ...store, key: manifest.key }).toEqual(manifest);
  });
});

// The command itself writes to release/, where a ZIP may be waiting to be given out, so no test runs it.
describe('[D89] the build behind a release', () => {
  const script = readFileSync('scripts/package.ts', 'utf8');

  it('goes into a new folder of its own, never into dist/', () => {
    expect(script).toMatch(/const work = mkdtempSync\(join\(tmpdir\(\)/);
    expect(script).toContain("makeRelease(join(work, 'build'))");
    expect(script).toContain('STORESCAN_DIST: build');
    expect(script).not.toMatch(/\bdist\b/);
  });

  it('has no flag that adds or removes code', () => {
    expect(readFileSync('vite.config.ts', 'utf8')).not.toMatch(/\bdefine\s*:/);
    const sources = (readdirSync('src', { recursive: true }) as string[]).filter((name) =>
      /\.tsx?$/.test(name),
    );
    expect(sources.length).toBeGreaterThan(100);
    for (const name of sources) {
      expect(readFileSync(`src/${name}`, 'utf8'), name).not.toContain('import.meta.env');
    }
  });
});

describe('[D61] CHANGELOG.md', () => {
  it('gives each version and its ZIP’s hash', () => {
    const hash = 'a1'.repeat(32);
    expect(
      releasesIn(
        `# Changelog\n\n## 1.1.0-beta.1\n\nNew.\n\n## 1.0.0 — 2027-01-05\r\n\r\nSHA-256: \`${hash}\`\n\n## Notes\n`,
      ),
    ).toEqual([
      { version: '1.1.0-beta.1', sha256: null },
      { version: '1.0.0', sha256: hash },
    ]);
  });

  it('has the version in package.json', () => {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    const versions = releasesIn(readFileSync('CHANGELOG.md', 'utf8')).map((one) => one.version);
    expect(versions).toContain(version);
  });
});

describe('[F14] the texts and pictures for the Web Store', () => {
  const listing = readFileSync('docs/store/listing.md', 'utf8');
  const policy = readFileSync('docs/store/privacy-policy.md', 'utf8');

  it('say what the manifest says', () => {
    expect(listing).toContain(`\n> ${String(manifest['description'])}\n`);
    const why = listing.slice(
      listing.indexOf('**Why each permission'),
      listing.indexOf('**Remote code'),
    );
    const rows = [...why.matchAll(/^\| (.+?) \|/gm)].map(([, cell = '']) => cell).slice(2);
    const named = rows.flatMap((cell) =>
      [...cell.matchAll(/`([^`]+)`/g)].map(([, name = '']) => name),
    );
    expect([...named].sort()).toEqual(
      [...PERMISSIONS.permissions, ...PERMISSIONS.optional_host_permissions].sort(),
    );
  });

  it('[P3] name the one address Store Scan asks by itself', () => {
    const host = new URL(updateSource.url).host;
    expect(policy).toContain(host);
    expect(policy).toContain('Limited Use requirements');
  });

  it('[D22] give the team the ID that the manifest’s key makes', () => {
    const id = extensionIdFromKey(String(manifest['key']));
    expect(readFileSync('docs/install.md', 'utf8')).toContain(`\`${id}\``);
  });

  // https://developer.chrome.com/docs/webstore/images, read 2026-12-28.
  it.each([
    ...[1, 2, 3, 4, 5].map((n) => [`docs/store/images/screenshot-${n}.png`, 1280, 800] as const),
    ['docs/store/images/promo-small.png', 440, 280] as const,
    ['public/icons/128.png', 128, 128] as const,
  ])('%s has the size Chrome asks for', (file, width, height) => {
    const png = readFileSync(file);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([width, height]);
  });

  it('leave 16 clear pixels above and below the store icon', () => {
    const png = readFileSync('public/icons/128.png');
    const parts: Buffer[] = [];
    for (let at = 8; at < png.length;) {
      const length = png.readUInt32BE(at);
      if (png.toString('latin1', at + 4, at + 8) === 'IDAT') {
        parts.push(png.subarray(at + 8, at + 8 + length));
      }
      at += 12 + length;
    }
    const lines = inflateSync(Buffer.concat(parts));
    const line = 1 + 128 * 4;
    // A line may be packed as its difference from the one above, so the first clear line under the
    // drawing can hold something; every other clear line is zeros. Its first byte says how it is packed.
    const drawn = Array.from({ length: 128 }, (_, y) => y).filter((y) =>
      lines.subarray(y * line + 1, (y + 1) * line).some((byte) => byte !== 0),
    );
    expect(drawn[0]).toBe(16);
    expect([111, 112]).toContain(drawn.at(-1));
  });
});

describe('the checks on GitHub', () => {
  const folder = '.github/workflows';
  const workflows = readdirSync(folder).map((name) => readFileSync(`${folder}/${name}`, 'utf8'));
  const checks = readFileSync(`${folder}/checks.yml`, 'utf8');
  const scripts = (
    JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }
  ).scripts;

  it('[D63] use other people’s actions by commit, with a token that can only read, and no secret', () => {
    for (const workflow of workflows) {
      const used = [...workflow.matchAll(/^\s*(?:- )?uses: (.*)$/gm)].map(([, name = '']) => name);
      expect(used.length).toBeGreaterThan(0);
      for (const name of used)
        expect(name).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
      expect(workflow).toMatch(/^permissions:\n {2}contents: read\n\n/m);
      expect(workflow.match(/permissions:/g)).toHaveLength(1);
      expect(workflow).not.toMatch(/secrets\.|pull_request_target|\bwrite\b/);
      expect(workflow).toContain('persist-credentials: false');
    }
  });

  it('[D63] run on every push and pull request, and run every check', () => {
    expect(checks).toMatch(/^on:\n {2}push:\n {2}pull_request:\n/m);
    const run = [...checks.matchAll(/^\s*- run: (.*)$/gm)].map(([, command = '']) => command);
    for (const command of [
      'npm ci --ignore-scripts',
      'npm run typecheck',
      'npm run lint',
      'npm run format:check',
      'npm test',
      'npm run test:coverage',
      'npm run package',
    ]) {
      expect(run, command).toContain(command);
    }
    expect(run.some((command) => command.startsWith('npx playwright test --shard='))).toBe(true);
    // Each script it names is there.
    for (const [, name = ''] of checks.matchAll(/npm run ([\w:-]+)/g)) {
      expect(scripts[name], name).toBeDefined();
    }
  });

  it('[D63] [D59] never touch a real store or the signing key', () => {
    expect(workflows.join('\n')).not.toMatch(/live:|smoke|sign:|key:|LIVE_/);
  });

  it('[D64] look for known holes in the libraries that ship', () => {
    expect(scripts['check:audit']).toBe('npm audit --omit=dev --audit-level=high');
    expect(checks).toMatch(/^\s*- run: npm run check:audit$/m);
    expect(existsSync('docs/qa/release.md')).toBe(true);
    expect(readFileSync('docs/qa/release.md', 'utf8')).toContain('npm run check:audit');
  });
});
