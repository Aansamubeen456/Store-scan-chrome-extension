import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Two layers (docs/DESIGN.md §13.1): `unit` in Node (`npm test`), and `browser` in Chromium through
// Playwright for what only a browser has — IndexedDB, Web Locks, BroadcastChannel
// (`npm run test:browser`). The browser layer uses the same full Chromium as the end-to-end tests.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'browser',
          include: ['tests/browser/**/*.test.ts'],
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
