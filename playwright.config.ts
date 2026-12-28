import { defineConfig } from '@playwright/test';

// The unpacked extension is loaded into Playwright's bundled Chromium: branded Chrome stopped
// loading unpacked extensions from the command line in Chrome 137 (docs/DESIGN.md §13.2).
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  // The panel is a tab behind the page here, and Chrome draws such a tab about once a second: a click,
  // which waits for two still frames, takes two. In the side panel it is at once.
  timeout: 45_000,
});
