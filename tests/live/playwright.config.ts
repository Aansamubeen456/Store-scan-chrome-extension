import { defineConfig } from '@playwright/test';

// Live checks on real stores (docs/DESIGN.md §13.7): run by hand, never in CI, never on a schedule.
// One site at a time, in a visible window: headless Chromium may look like a bot to stores.
export default defineConfig({
  testDir: '.',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: 90_000,
});
