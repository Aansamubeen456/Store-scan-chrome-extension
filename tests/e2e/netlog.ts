// Reads Chrome's net-log (docs/DESIGN.md §13.5). Every request in the log counts, whoever started
// it: the test doesn't rely on Chrome attributing a request to the extension.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Switches that keep Chromium's own background traffic out of the log (§13.5), on top of the ones
 * Playwright already passes (`--disable-background-networking`, `--disable-component-update`…).
 * Found by the first run, 2026-12-11 (Windows 11): Chromium's proxy auto-detection looked up
 * `wpad` — nothing else.
 */
export const QUIET_CHROMIUM = ['--no-proxy-server'];

/**
 * A new profile with Chrome's secure DNS off. Where the computer's DNS server is one Chrome knows
 * (8.8.8.8), Chrome asks `dns.google` by itself as soon as it starts; there is no switch against it.
 */
export function quietProfile(folder: string): string {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'Local State'), '{"dns_over_https":{"mode":"off","templates":""}}');
  return folder;
}

/** Schemes that never leave the computer. */
const LOCAL = /^(chrome-extension|chrome|chrome-untrusted|devtools|data|blob|about|file):/;

/**
 * Every network address the log records — request URLs and the host names Chrome looked up. A log
 * cut short (Chrome closed while writing) is read as far as it goes.
 */
export function networkAddresses(log: string): string[] {
  const found = new Set<string>();
  for (const match of log.matchAll(/"(url|original_url|host)":"((?:[^"\\]|\\.)*)"/g)) {
    const value = (match[2] as string).replace(/\\\//g, '/');
    if (value === '' || LOCAL.test(value)) continue;
    found.add(value);
  }
  return [...found].sort();
}
