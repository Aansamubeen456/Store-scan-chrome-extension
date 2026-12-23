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

/** F1: while a page loads, how often its status is checked again, in case Chrome's event was missed. */
export const PAGE_STATUS_RECHECK_MS = 1_000;

/** §4.4: the probe's own budget inside the page — it stops walking and says so, well before the
 * panel's 2 s limit, so a slow page still returns what was read. */
export const PROBE_WORK_BUDGET_MS = 1_000;

/** §4.4: `*.myshopify.com` names the probe keeps from links and inline scripts (F2 Buy Button). */
export const PROBE_SHOP_DOMAINS_MAX = 10;

/** §4.4: inline scripts the probe searches for a `*.myshopify.com` name, and how much of each. */
export const PROBE_INLINE_SCRIPTS_MAX = 50;
export const PROBE_INLINE_CHARS_MAX = 50_000;

/** §4.4, SRS B5 S5: forms the probe looks through for a store's password form. */
export const PROBE_FORMS_MAX = 50;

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

/** §5.4, B7: a request with no answer, or no new bytes, for this long is stopped (not a total limit). */
export const REQUEST_STALL_MS = 30_000;

/** §5.4: the most a response may hold, counted while it arrives. */
export const RESPONSE_JSON_MAX_BYTES = 20_000_000;
export const RESPONSE_HTML_MAX_BYTES = 10_000_000;
/** §5.4, §6.6: a sitemap file — the Sitemaps protocol's own limit. */
export const RESPONSE_SITEMAP_MAX_BYTES = 50_000_000;
/** §4.3, §9.8: an image the panel reads itself, as bytes. */
export const RESPONSE_IMAGE_MAX_BYTES = 20_000_000;

/**
 * §9.8: the panel starts no image while its list has scrolled within this long, so a fast scroll
 * through 25,000 products asks for nothing it only passed.
 */
export const IMAGE_SCROLL_QUIET_MS = 150;

/**
 * §11.3: a formatted description's images on the store's own address are read by the panel and
 * shown inline (`data:`); at most this many per description, each at most this large.
 */
export const DESCRIPTION_IMAGES_MAX = 30;
export const DESCRIPTION_IMAGE_MAX_BYTES = 5_000_000;

/** §5.4, F5, F14: requests in flight to one host — where each limiter starts, and its hard maximum. */
export const STORE_REQUESTS_START = 2;
export const STORE_REQUESTS_MAX = 4;
export const CDN_REQUESTS_START = 2;
export const CDN_REQUESTS_MAX = 6;
export const OTHER_REQUESTS_START = 2;
export const OTHER_REQUESTS_MAX = 4;

/** §5.4: a limiter allows one more request in flight after this many successes in a row. */
export const LIMITER_GROWTH_AFTER = 20;

/** §5.4: the wait after a 429 without a usable `Retry-After`. */
export const RETRY_AFTER_DEFAULT_MS = 60_000;

/** §5.4: a wait longer than this, or this many 429s in a row at one request at a time, pauses. */
export const RETRY_AFTER_PAUSE_MS = 5 * 60_000;
export const LIMITED_IN_A_ROW_MAX = 3;

/** §5.4: retries after a 5xx answer or a network error, waiting 1, 2, 4 … up to 60 s, ±20 %. */
export const RETRIES_MAX = 5;
export const BACKOFF_FIRST_MS = 1_000;
export const BACKOFF_MAX_MS = 60_000;
export const BACKOFF_JITTER = 0.2;

/** F1: store checks kept per origin while the panel is open (a click always checks afresh). */
export const STORE_CHECKS_KEPT = 20;

/** Data embedded in a page's scripts is read at most this far: 2 MB of text (§6.5). */
export const EMBEDDED_JSON_MAX_CHARS = 2_000_000;

// The app and theme list (SRS F15 "content limits", F3): caps checked on every copy we read.
export const FINGERPRINT_THEMES_MAX = 2_000;
export const FINGERPRINT_TEXT_MAX = 200;
export const FINGERPRINT_APPS_MAX = 1_000;
/** Patterns of one kind an app may have, and names or markers the whole list may ask a page for. */
export const FINGERPRINT_PATTERNS_MAX = 30;
export const FINGERPRINT_QUESTIONS_MAX = 500;
/** F15: an update check at most once a week, and the most its two files may hold. */
export const FINGERPRINT_CHECK_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
export const RESPONSE_LIST_VERSION_MAX_BYTES = 2_000;
export const RESPONSE_LIST_MAX_BYTES = 4_000_000;

/** §4.4, F4: what is read of a store page's apps — addresses in each list, inline scripts, time. */
export const APP_ADDRESSES_MAX = 2_000;
export const APP_INLINE_SCRIPTS_MAX = 200;
/** F4 signal 7: links kept from a page to the store's own product pages, and to collections. */
export const APP_LINKS_MAX = 50;
/** F13: pages of a store whose app readings one profile snapshot holds. */
export const APP_PAGES_SAVED_MAX = 10;
export const APP_WORK_BUDGET_MS = 500;
/** F4: a second look, for apps that load late. */
export const APP_SECOND_LOOK_MS = 10_000;
/** F4: evidence of one kind shown for an app. */
export const APP_EVIDENCE_MAX = 3;
/** "Update available" only while our entry is this fresh (SRS F3). */
export const THEME_ENTRY_FRESH_MS = 60 * 24 * 60 * 60 * 1000;

/** §5.3, SRS F5 step 6: catalog-type jobs resume within this long of their last checkpoint. */
export const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;

/** §5.1: messages a job record keeps; every error is still counted by its reason. */
export const JOB_ERRORS_KEPT = 50;

/** §7.2: rows removed per transaction when a snapshot is deleted. */
export const DELETE_CHUNK_ROWS = 500;

/** §8.1: an export reads the saved products in chunks of this many, or about this many bytes. */
export const EXPORT_CHUNK_PRODUCTS = 500;
export const EXPORT_CHUNK_BYTES = 5_000_000;
/** §8.1: a collections list export writes this many collections between two progress saves. */
export const EXPORT_CHUNK_COLLECTIONS = 250;
/** §8.1: a Shopify CSV part stays below this: the smaller reading of Shopify's "15 MB". */
export const SHOPIFY_PART_BYTES = 15_000_000;
/** SRS F8: Shopify imports pictures of at most this many pixels a side. */
export const SHOPIFY_IMAGE_SIDE_MAX = 5_000;
/** Import problems a paused export's row shows; its report has them all. */
export const IMPORT_PROBLEMS_SHOWN = 10;
/** §8.7: products an export's report names for one reason; past these it counts the rest. */
export const EXPORT_NAMED_MAX = 1_000;

/** SRS F5: products asked for per `products.json` page — Shopify's own maximum. */
export const PRODUCTS_PAGE_SIZE = 250;

/** SRS F5 step 2: Storefront paging stops at 25,000 objects, so 100 pages of 250. */
export const PRODUCTS_PAGES_MAX = 100;

/** SRS F6 step 1: collections asked for per `collections.json` page (§6.4). */
export const COLLECTIONS_PAGE_SIZE = 250;

/** §6.4: Storefront paging stops at 25,000 objects for collections too. */
export const COLLECTIONS_PAGES_MAX = 100;

/** SRS F5 step 2b: a product listed with exactly this many variants may have been cut short. */
export const VARIANTS_CUT_AT = 250;

/** SRS F5 "Fallback cost rule": a fallback needing more requests than this asks first. */
export const FALLBACK_ASK_ABOVE = 50;

/** §6.6: addresses read from one sitemap file — the Sitemaps protocol's own limit. */
export const SITEMAP_URLS_MAX = 50_000;

/** §6.3: Storefront API query cost without a token — Shopify's limit — and the share we plan to use. */
export const GRAPHQL_COST_LIMIT = 1_000;
export const GRAPHQL_COST_BUDGET = 900;

/**
 * §6.3, V237: products per query at first; later queries are sized from the cost the store reports.
 * Measured on Shopify's Dawn demo store (2026-12-15): 25 products with 25 variants and 20 images
 * cost 283; one product with 100 variants, 66; images are cheap (80 more cost 4).
 */
export const GRAPHQL_FIRST_START = 10;
/** Storefront connections give at most 250 per query. */
export const GRAPHQL_FIRST_MAX = 250;
/** Variants and images asked for with each product; more variants come by the product's own cursor. */
export const GRAPHQL_VARIANTS_PER_PRODUCT = 100;
export const GRAPHQL_IMAGES_PER_PRODUCT = 250;
/** Variants per query when one product's are read by its own cursor (F5-FB truncation fallback). */
export const GRAPHQL_VARIANTS_PER_QUERY = 250;
