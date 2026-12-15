import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build, defineConfig, type Plugin } from 'vite';
import { buildManifest, type Manifest } from './scripts/manifest.ts';
import { packageOf, readNotice, renderNotices, type Notice } from './scripts/notices.ts';
import { PAGE_SCRIPTS, pageScriptConfig } from './vite.inject.config.ts';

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
 * Writes THIRD_PARTY_NOTICES.txt for every npm package whose code is in the build, and fails the
 * build on a licence outside the allowed list (§2, §14.1, D31).
 */
function licenceNotices(): Plugin {
  return {
    name: 'storescan-licence-notices',
    generateBundle(_options, bundle) {
      const packages = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const id of output.moduleIds) {
          const name = packageOf(id);
          if (name !== null) packages.add(name);
        }
      }
      const notices: Notice[] = [];
      const refused: string[] = [];
      for (const name of packages) {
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
  plugins: [react(), manifest(), licenceNotices(), pageScripts()],
  build: {
    outDir: fromRoot('dist'),
    emptyOutDir: true,
    target: 'chrome142',
    sourcemap: 'hidden',
    rollupOptions: {
      input: {
        panel: fromRoot('src/panel/index.html'),
        welcome: fromRoot('src/welcome/index.html'),
        sw: fromRoot('src/sw/sw.ts'),
      },
      output: {
        // The manifest names the service worker sw.js at the root of the build.
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
});
