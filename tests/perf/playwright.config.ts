import { defineConfig } from '@playwright/test';

// The speed and memory measurement (docs/DESIGN.md §13.8): by hand at each milestone, with nothing
// else running. `npm run perf`; the results go into docs/perf.md.
export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/perf',
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: 240_000,
});
