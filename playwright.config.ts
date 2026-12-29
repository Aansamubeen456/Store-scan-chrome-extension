import { defineConfig } from '@playwright/test';

// The unpacked extension is loaded into Playwright's bundled Chromium: branded Chrome stopped
// loading unpacked extensions from the command line in Chrome 137 (docs/DESIGN.md §13.2).

/** GitHub's machines took 1.6 times as long as ours (V538), too long for the longest test's 45 seconds. */
const onGitHub = process.env['CI'] !== undefined;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  // On GitHub a failed test is also noted on the run's own page, which anyone can read: the log needs
  // an account.
  reporter: onGitHub ? [['list'], ['github']] : 'list',
  // The panel is a tab behind the page here, and Chrome draws such a tab about once a second: a click,
  // which waits for two still frames, takes two. In the side panel it is at once.
  timeout: onGitHub ? 120_000 : 45_000,
  expect: { timeout: onGitHub ? 10_000 : 5_000 },
});
