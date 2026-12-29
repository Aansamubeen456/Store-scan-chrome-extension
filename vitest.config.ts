import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { UPLOAD_CORE_ALIAS } from './scripts/upload-core.ts';
import { PATIENCE_MS } from './tests/patience.ts';

/** What the coverage limit holds for. */
const COVERED = ['src/core/shopify', 'src/core/export', 'src/app', 'src/db'];

// Two layers (docs/DESIGN.md §13.1): `unit` in Node (`npm test`), and `browser` in Chromium through
// Playwright for what only a browser has — IndexedDB, Web Locks, BroadcastChannel
// (`npm run test:browser`). The browser layer uses the same full Chromium as the end-to-end tests.
export default defineConfig({
  test: {
    // The limit of §13.1, over both layers together (`npm run test:coverage`): each area reaches it
    // by itself, so a well-tested one can't hide another.
    coverage: {
      provider: 'v8',
      include: COVERED.map((area) => `${area}/**/*.ts`),
      reporter: ['text-summary', 'html', 'json-summary'],
      thresholds: Object.fromEntries(
        COVERED.map((area) => [`${area}/**`, { lines: 80, branches: 80 }]),
      ),
    },
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        // As the build does (vite.config.ts): the copied validator's parser, for browsers.
        resolve: { alias: { ...UPLOAD_CORE_ALIAS } },
        // Prepared before the first test. A package Vite finds only during a run makes it reload the
        // page under the tests, which then hang (V383).
        optimizeDeps: {
          include: [
            '@zip.js/zip.js',
            '@zip.js/zip.js/lib/zip-core-custom.js',
            'csv-parse/sync',
            'dompurify',
            'idb',
          ],
        },
        test: {
          name: 'browser',
          include: ['tests/browser/**/*.test.ts'],
          setupFiles: ['tests/browser/patience.ts'],
          expect: { poll: { timeout: PATIENCE_MS } },
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ launchOptions: { channel: 'chromium' } }),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
