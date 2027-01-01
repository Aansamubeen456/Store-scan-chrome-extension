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

/** §7.4: how often a job's end is tried again that the full disk had no room for. */
export const SAVE_END_AGAIN_MS = 5_000;

/** §7.4: clean-up runs at most this often. */
export const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * §12.1, F14: a settings file larger than this isn't read. The largest one Store Scan can write, 100
 * URL rules with every field full, stays below it.
 */
export const SETTINGS_FILE_MAX_BYTES = 3_000_000;
/** §11.7: log entries shown at once in Settings; the file holds them all. */
export const DIAGNOSTICS_SHOWN = 100;

/** §4.5, D34: heavy jobs running at once across all stores. */
export const HEAVY_JOBS_MAX = 2;

/** §5.4, B7: a request with no answer, or no new bytes, for this long is stopped (not a total limit). */
export const REQUEST_STALL_MS = 30_000;

/** §5.4, B7: a load's answer that takes longer than this makes its row say that the store is slow. */
export const SLOW_ANSWER_MS = 10_000;

/** §5.4: the most a response may hold, counted while it arrives. */
export const RESPONSE_JSON_MAX_BYTES = 20_000_000;
export const RESPONSE_HTML_MAX_BYTES = 10_000_000;
/** §5.4, §6.6: a sitemap file — the Sitemaps protocol's own limit. */
export const RESPONSE_SITEMAP_MAX_BYTES = 50_000_000;
/** §4.3, §9.8: an image the panel reads itself, as bytes. */
export const RESPONSE_IMAGE_MAX_BYTES = 20_000_000;

/** §5.4, F10, F11: an image file being saved; Shopify itself takes product images up to 20 MB. */
export const RESPONSE_IMAGE_FILE_MAX_BYTES = 100_000_000;

/** §9.1, D50: image data downloading or waiting for the ZIP at once, across every image job. */
export const IMAGE_MEMORY_BYTES = 128_000_000;
/** What an image sets aside of it until its own size is known. */
export const IMAGE_HELD_BYTES = 20_000_000;
/**
 * §9.5, D50: width × height × 4 of the largest image converted, 40 megapixels, and of all the images
 * being converted at once.
 */
export const IMAGE_DECODED_BYTES = 160_000_000;
/** §4.5, D34: images converted at once, across every image job. */
export const IMAGE_WORKERS_MAX = 2;
/** F11: the longest side a shrunk image may be asked to have: a WebP's own limit. */
export const IMAGE_SIDE_MAX = 16_383;

/** §9.3, D49: a ZIP part closes before a file would take it past either. */
export const ZIP_PART_BYTES = 1_900_000_000;
export const ZIP_PART_FILES = 10_000;
/** §9.4: collected before each write into a ZIP in a chosen folder (spike 16). */
export const FOLDER_WRITE_BYTES = 4_000_000;
/** §9.6, F11: files Chrome downloads at once. */
export const DOWNLOADS_MAX = 3;
/** F11: from this many files on, "Ask where to save each file" would be a nuisance. */
export const LOOSE_FILES_MANY = 20;
/** F11: letters of a file's whole path under the Downloads or the chosen folder. */
export const SAVED_PATH_MAX = 150;

/** §9.1: images saved in one step of the job, and the longest a finished one waits for it. */
export const IMAGE_SAVE_EVERY = 100;
export const IMAGE_SAVE_EVERY_MS = 1_000;

/** §9.1: images in a row that got no answer before the job pauses instead of failing them all. */
export const IMAGES_FAILING_MAX = 5;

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

/** §9.7, F10: how long a page is read for its images, and how long at a time without a break. */
export const SCAN_BUDGET_MS = 3_000;
export const SCAN_SLICE_MS = 8;
/** F10: images listed at most, and how they are handed to the panel (§4.3). */
export const SCAN_IMAGES_MAX = 5_000;
export const SCAN_BATCH_IMAGES = 500;
export const SCAN_BATCH_CHARS = 4_000_000;
/** F10: the longest web address taken from a page. */
export const SCAN_ADDRESS_MAX = 8_192;
/** F10: an image the page holds itself (`data:`, `blob:`), and all of them in one scan as text. */
export const INLINE_IMAGE_MAX_BYTES = 20_000_000;
export const SCAN_INLINE_CHARS = 100_000_000;
/** §11.3: a drawing's text; cleaning one holds up the panel meanwhile. */
export const SVG_MAX_CHARS = 5_000_000;
/** §11.3: elements a drawing may come to once everything it points at is drawn. */
export const SVG_PARTS_MAX = 200_000;
/** §4.4: no word from the page for this long, and the scan ends with what it has. */
export const SCAN_SILENCE_MS = 6_000;
/** §4.4: reading one `blob:` image in its page. */
export const BLOB_READ_MS = 30_000;
/** Scans kept while the panel is open: a tab's list is there again when the user comes back to it. */
export const SCANS_KEPT = 5;
/** F10: a CSS selector the user types, and how many of those used are remembered (§12.1). */
export const SELECTOR_MAX = 1_000;
export const SELECTORS_KEPT = 50;
/** F10: the choosing layer stays this long after a choice, so a second click never reaches a link. */
export const CHOICE_SETTLE_MS = 300;
/** F10: an area smaller than this on a side is a click, not a drawing. */
export const AREA_MIN_SIDE = 5;
/** F10 "Auto-scroll": how long and how far, and the wait after each screen. */
export const SCROLL_TIME_MS = 60_000;
export const SCROLL_SCREENS_MAX = 200;
export const SCROLL_STEP_MS = 250;
/** F10: at its end, a page has this many longer waits to grow before it counts as finished. */
export const SCROLL_END_STEPS = 3;
export const SCROLL_END_STEP_MS = 1_000;
/** F12: Chrome takes two pictures a second at most (§10.2). */
export const FRAME_GAP_MS = 550;
/** §10.2: the waits before asking again, after "too many" and after "no access". */
export const FRAME_BUSY_MS = 1_000;
export const FRAME_REFUSED_MS = 500;
/** §10.2: how long a screen has at least to settle, and at most for its images and animations. */
export const SHOT_SETTLE_MS = 300;
export const SHOT_WAIT_MS = 1_500;
/** §10.2: how often a page that isn't shown is looked at again. */
export const SHOT_UNSHOWN_MS = 500;
/** §10.5: what a page that got the closed panel's room has to be laid out in: at most, and then unchanged. */
export const LAID_OUT_MAX_MS = 1_500;
export const LAID_OUT_STEADY_MS = 300;
/** §10.5: how long a screenshot without the panel waits for the page to be shown again. */
export const FULL_WIDTH_UNSHOWN_MS = 300_000;
/** F12: no file is higher than this, in its own pixels (spike 19), or larger than Chrome can draw. */
export const SHOT_PART_ROWS = 16_384;
export const CANVAS_AREA_MAX = 268_435_456;
/** F12: how long the page may take to say how large it is. */
export const VIEW_ANSWER_MS = 5_000;
/** F12: below this width many sites show another layout. */
export const DESKTOP_WIDTH = 1_280;
/** F12: a larger PNG is said to be better off as a JPG. */
export const LARGE_PICTURE_BYTES = 20_000_000;
/** F12: per cent. Not the setting for images: text suffers first. */
export const SCREENSHOT_QUALITY = 90;
/** F10: from putting the page back until it is read, for scripts that follow the scrolling. */
export const SCROLL_SETTLE_MS = 300;

/** F10 "URL rules": saved at most, used on one page at most, and the longest one may be. */
export const URL_RULES_KEPT = 100;
export const URL_RULES_ACTIVE = 5;
export const URL_RULE_CHARS_MAX = 500;
/** §11.4: addresses handed to the regex worker at a time, and how long it has for one or for many. */
export const REGEX_BATCH = 500;
export const REGEX_ONE_MS = 250;
export const REGEX_BATCH_MS = 1_000;
/** F11: the width a drawing without a size of its own is drawn at. */
export const DRAWING_WIDTH = 1_024;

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

/** SRS F5 step 7: a load is checked for missed products, and added to, this long after it ended. */
export const CHECK_WINDOW_MS = RESUME_WINDOW_MS;

/** §7.4: while saved products are on the screen, their use is noted again this often. */
export const USE_NOTED_EVERY_MS = 10 * 60 * 1000;

/** §5.1: messages a job record keeps; every error is still counted by its reason. */
export const JOB_ERRORS_KEPT = 50;

/** §7.2: rows removed per transaction when a snapshot is deleted. */
export const DELETE_CHUNK_ROWS = 500;

/** §7.4, D88: with less than this left on the disk, the panel says so. */
export const FREE_SPACE_LOW_BYTES = 1_000_000_000;

/**
 * §7.5: what a history backup may hold, checked while it is read: a file from someone else could be
 * made to fill the disk. Our own stay far below.
 */
export const BACKUP_FILE_MAX_BYTES = 4_000_000_000;
export const BACKUP_UNPACKED_MAX_BYTES = 20_000_000_000;
export const BACKUP_ENTRIES_MAX = 10_000;
export const BACKUP_INDEX_MAX_CHARS = 5_000_000;
export const BACKUP_LINE_MAX_CHARS = 30_000_000;
/** Text packs this well only when it was made to; counted from this size on. */
export const BACKUP_RATIO_MAX = 500;
export const BACKUP_RATIO_FROM_BYTES = 10_000_000;
/** Read from the packed file at a time, and at most in one piece: its list of files. */
export const BACKUP_READ_BYTES = 64 * 1024;
export const BACKUP_PIECE_MAX_BYTES = 10_000_000;

/** §7.4, F13: about what a saved product takes, for the size shown before a load. */
export const SAVED_PRODUCT_BYTES = 5_000;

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

/** SRS R203: a store's own product or collection count stops here; it stands for "more than 25,000". */
export const COUNT_CAP = 25_001;

/** SRS F6 step 1: collections asked for per `collections.json` page (§6.4). */
export const COLLECTIONS_PAGE_SIZE = 250;

/** §6.4: Storefront paging stops at 25,000 objects for collections too. */
export const COLLECTIONS_PAGES_MAX = 100;

/** SRS F5 step 2b: a product listed with exactly this many variants may have been cut short. */
export const VARIANTS_CUT_AT = 250;
/** Shopify's most variants per product, 2,048, as Storefront API pages of 250 (F5-FB). */
export const VARIANT_PAGES_MAX = 9;

/** F5-FB: a store without the Online Store shows by this many products whether it gives any data. */
export const HEADLESS_TRIES = 3;
/** F5-FB: pages of the collection list read to find products past 25,000: 5,000 collections. */
export const BEYOND_LIST_PAGES_MAX = 20;
/** F5-FB: products still missing past 25,000 that a report names. */
export const MISSING_NAMED_MAX = 20;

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
