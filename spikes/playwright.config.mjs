// M0.5 spike run — throwaway (docs/spikes.md). Run with: npm run spikes
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'spikes.spec.mjs',
  workers: 1,
  timeout: 5 * 60 * 1000,
  reporter: 'list',
  outputDir: './results/test-output',
  webServer: {
    command: 'node server.mjs',
    url: 'http://localhost:8765/health',
    reuseExistingServer: true,
    timeout: 15000,
  },
});
