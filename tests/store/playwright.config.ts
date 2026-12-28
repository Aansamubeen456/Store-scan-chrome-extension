import { defineConfig } from '@playwright/test';

// The Chrome Web Store's pictures (docs/store/listing.md): made by hand with `npm run store:images`,
// after the panel's looks have changed.
export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/store',
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: 120_000,
});
