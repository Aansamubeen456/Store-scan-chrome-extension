import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { buildManifest, type Manifest } from './scripts/manifest.ts';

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

export default defineConfig({
  // HTML entries are placed relative to `root`, so src/panel/index.html becomes panel/index.html,
  // the path the manifest's side_panel.default_path names.
  root: fromRoot('src'),
  publicDir: fromRoot('public'),
  plugins: [react(), manifest()],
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
