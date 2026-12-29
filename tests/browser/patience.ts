// Run before every browser test file (vitest.config.ts). `vi.waitFor` gives up after 1 s unless told
// otherwise, which GitHub's machines don't always keep to (docs/DESIGN.md §14.5). A wait ends as soon as
// what it waits for is there, so a longer limit costs a passing test nothing. `expect.poll` has its own
// setting, beside this file's.
import { vi } from 'vitest';
import { PATIENCE_MS } from '../patience';

const { waitFor } = vi;
vi.waitFor = (callback, options = {}) =>
  waitFor(callback, typeof options === 'number' ? options : { timeout: PATIENCE_MS, ...options });
