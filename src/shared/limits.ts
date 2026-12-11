// Hard limits from the SRS and the design, in one place. Page scripts import this file too
// (docs/DESIGN.md §3), so it holds plain constants only — no imports, no code.

/** F1: how long the panel waits for a loading page before offering "Scan anyway". */
export const PAGE_LOAD_WAIT_MS = 20_000;

/** §4.4, D14: the probe's time budget; a slower probe counts as "the page didn't answer". */
export const PROBE_TIMEOUT_MS = 2_000;

/** §4.4, F2: the longest string the probe copies from the page. */
export const PROBE_STRING_MAX = 500;

/** §4.4, F4: page resources the probe lists at most. */
export const PAGE_RESOURCES_MAX = 2_000;

/** §11.7, F14: the diagnostics log is pruned to this size and age on every write. */
export const DIAGNOSTICS_MAX_BYTES = 1_000_000;
export const DIAGNOSTICS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** §11.7: diagnostics entries kept in memory until the database is open. */
export const DIAGNOSTICS_BUFFER_MAX = 50;

/** §7.4: clean-up runs at most this often. */
export const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/** §12.1: settings import size cap and list limits. */
export const SETTINGS_IMPORT_MAX_BYTES = 256 * 1024;
export const SELECTOR_HISTORY_MAX = 50;
export const URL_RULES_SAVED_MAX = 100;
export const URL_RULES_ACTIVE_MAX = 5;

/** §4.5, D34: heavy jobs running at once across all stores. */
export const HEAVY_JOBS_MAX = 2;
