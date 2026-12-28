import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build, defineConfig, type Plugin } from 'vite';
import { buildManifest, type Manifest } from './scripts/manifest.ts';
import { OUT_DIR } from './scripts/out-dir.ts';
import { TEST_BUILD_FILE } from './scripts/release.ts';
import { packageOf, readNotice, renderNotices, type Notice } from './scripts/notices.ts';
import { PAGE_SCRIPTS, pageScriptConfig } from './vite.inject.config.ts';
import { UPLOAD_CORE_ALIAS } from './scripts/upload-core.ts';

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** Copies manifest.json into the build with the version from package.json (§14.1). */
function manifest(): Plugin {
  return {
    name: 'storescan-manifest',
    generateBundle() {
      const source = JSON.parse(readFileSync(fromRoot('manifest.json'), 'utf8')) as Manifest;
      const pkg = JSON.parse(readFileSync(fromRoot('package.json'), 'utf8')) as { version: string };
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: `${JSON.stringify(buildManifest(source, pkg.version), null, 2)}\n`,
      });
    },
  };
}

/**
 * For tests only: an update address and key of the test's own (tests/e2e/updates.spec.ts), in place
 * of data/update-source.json. Never in `dist/`, so a build people load can't carry them, and marked by
 * a file that `npm run package` refuses (§14.4).
 */
function testUpdateSource(): Plugin | null {
  const file = process.env['STORESCAN_UPDATE_SOURCE'];
  if (file === undefined) return null;
  if (OUT_DIR === fromRoot('dist')) {
    throw new Error('STORESCAN_UPDATE_SOURCE is for tests: set STORESCAN_DIST to another folder.');
  }
  const shipped = fromRoot('data/update-source.json').replaceAll('\\', '/');
  return {
    name: 'storescan-test-update-source',
    enforce: 'pre',
    load: (id) => (id === shipped ? readFileSync(file, 'utf8') : null),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: TEST_BUILD_FILE, source: 'Made for a test.\n' });
    },
  };
}

/** npm packages whose code is in the build; Vite builds each worker as a bundle of its own first. */
const shippedPackages = new Set<string>();

type Outputs = Record<string, { type: string; moduleIds?: readonly string[] }>;

function recordPackages(bundle: Outputs): void {
  for (const output of Object.values(bundle)) {
    for (const id of output.type === 'chunk' ? (output.moduleIds ?? []) : []) {
      const name = packageOf(id);
      if (name !== null) shippedPackages.add(name);
    }
  }
}

/** In each worker's own build: what it bundles ships too (§4.5). */
function workerPackages(): Plugin {
  return {
    name: 'storescan-worker-packages',
    generateBundle(_options, bundle) {
      recordPackages(bundle);
    },
  };
}

/**
 * Writes THIRD_PARTY_NOTICES.txt for every npm package whose code is in the build, and fails the
 * build on a licence outside the allowed list (§2, §14.1, D31).
 */
function licenceNotices(): Plugin {
  return {
    name: 'storescan-licence-notices',
    generateBundle(_options, bundle) {
      recordPackages(bundle);
      const notices: Notice[] = [];
      const refused: string[] = [];
      for (const name of [...shippedPackages].sort()) {
        const result = readNotice(join(fromRoot('node_modules'), name));
        if (result.kind === 'ok') notices.push(result.notice);
        else refused.push(result.reason);
      }
      if (refused.length > 0) this.error(`Licence check failed:\n${refused.join('\n')}`);
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD_PARTY_NOTICES.txt',
        source: renderNotices(notices),
      });
    },
  };
}

/**
 * Builds the page scripts after the main build (vite.inject.config.ts), so one `vite build` writes
 * everything, and watches their sources in `--watch` mode — nothing in the main build imports them.
 */
function pageScripts(): Plugin {
  return {
    name: 'storescan-page-scripts',
    buildStart() {
      for (const file of readdirSync(fromRoot('src/inject'))) {
        this.addWatchFile(fromRoot(`src/inject/${file}`));
      }
      this.addWatchFile(fromRoot('src/shared/limits.ts'));
    },
    async closeBundle() {
      for (const name of PAGE_SCRIPTS) await build(pageScriptConfig(name));
    },
  };
}

export default defineConfig({
  // HTML entries are placed relative to `root`, so src/panel/index.html becomes panel/index.html,
  // the path the manifest's side_panel.default_path names.
  root: fromRoot('src'),
  publicDir: fromRoot('public'),
  plugins: [react(), manifest(), licenceNotices(), pageScripts(), testUpdateSource()],
  resolve: { alias: UPLOAD_CORE_ALIAS },
  // Module workers, loaded from our own files (§4.5).
  worker: { format: 'es', plugins: () => [workerPackages()] },
  build: {
    outDir: OUT_DIR,
    emptyOutDir: true,
    target: 'chrome142',
    sourcemap: 'hidden',
    rollupOptions: {
      input: {
        panel: fromRoot('src/panel/index.html'),
        welcome: fromRoot('src/welcome/index.html'),
        offscreen: fromRoot('src/offscreen/index.html'),
        sw: fromRoot('src/sw/sw.ts'),
      },
      output: {
        // The manifest names the service worker sw.js at the root of the build.
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
});
