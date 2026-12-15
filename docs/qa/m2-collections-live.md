# M2 slice D: collections on live stores — 2026-12-15

Covers: [F6] [D71] [D74] [D75]

**Result: pass on two matrix stores, no product fix needed.** Both lists loaded every collection
in one page, matching the stores' own counts, and the six collections loaded each finished
complete, in their own order, from their own `products.json`. Only the extension's own requests
went out: none carried a cookie, all stayed on the store's origin and under its prefix. The store
sitemaps named exactly the collections the lists did, so this run gives no reason to build menu
and sitemap discovery (Finding 2). The store's own product count for a collection was too high on
3 of the 6 (Finding 3). Not M2's acceptance (SRS B13): the collection export is slice G's.

## How it ran

- `npm run live:collections` (`tests/live/m2-collections.spec.ts`, DESIGN §13.7, V265), run by
  hand once from this PC in Pakistan; never in CI or on a schedule.
- The built extension in Playwright's Chromium, in a visible window, with a temporary profile
  deleted at the end. Each store got a real toolbar click; the panel ran as a tab, as in
  `tests/e2e`.
- Per store: "Load the collection list"; then "Load products" on three collections, the smallest
  by the store's count (ties in list order, `all` left out), each found with the panel's filter.
- Both read back from the extension's database inside the panel; the panel's lines compared with
  it.
- The check itself then read the store's `/sitemap.xml` and its `sitemap_collections_N.xml` file
  (at most two), from the store's page, without cookies, and compared the handles they name with
  the list in memory.
- Results went to `tests/live/results/` (git-ignored): counts, request kinds and statuses,
  timings, pass or fail. No title, handle or description was saved, and none is copied here.

## Requests

| Store (MATRIX row) | Extension, after connecting | The check's own | Runs |
|---|---|---|---|
| `theme-dawn-demo.myshopify.com` (1) | 7: `collections.json` 1, `/cart.js` 3, a collection's `products.json` 3 | 2: the sitemap index and one collections file | 1 |
| `store.yuimanakazato.com/en` (4, 10) | 7, as above, all under `/en/` | 2, as above | 1 |

All answered 200. On both stores: no cookie; no referrer on any answered request; every request
on the store's origin and under the load's prefix; one at a time; no 429, 430 or 403; no console
error in the panel.

## Results

| Store | The list | Collections loaded (store's count → loaded) |
|---|---|---|
| Dawn (1) | 14 of 14, 1 page, 1.7 s, complete; no warning; each has a title and a store count; no `all` | 3 → 0, 3 → 3, 8 → 8; each complete, 1.9–2.4 s |
| Yuima (4, 10) | 7 of 7, 1 page, 0.9 s, complete, read under `/en/`; no warning; each has a title and a store count; no `all` | 3 → 0, 10 → 10, 12 → 3; each complete, 1.4–2.5 s |

Every collection load: a `collection` snapshot of its own; its source `collection-products.json`
only; no store count kept as its report's count (D74); rows equal to the count, in order, each
product once, each with its record; the panel's line ("Loaded …" or "This collection lists no
products.") matched the database. The Products section showed no load after them.

| Store | Collection sitemap files | Named there | In both | Only in the sitemap | Only in the list |
|---|---|---|---|---|---|
| Dawn (1) | 1 | 14 | 14 | 0 | 0 |
| Yuima (4, 10) | 1 | 7 | 7 | 0 | 0 |

## Findings

1. **The list works as designed.** One short page ended each list complete (D71); the count
   matched `/meta.json`'s `published_collections_count` on both stores; the `/en/` prefix was
   kept for the list and every collection.
2. **The sitemap named nothing the list didn't.** On both stores the collections sitemap and
   `collections.json` named the same collections. Two small stores are weak evidence, but none
   for building menu and sitemap discovery: v1 reads the list alone (DESIGN D75, SRS R275).
3. **The store's product count for a collection was too high on 3 of 6**, never too low: two
   collections the store counts at 3 list no product, and one counted at 12 lists 3. Why is
   unknown (the count may include products the online store doesn't show). The extension already
   distrusts it (D74) and the panel says so; the check confirms the hint is needed (V267).
4. **One `/cart.js` per collection load.** Each load confirms its currency (SRS F5 step 0), as a
   catalog load does: 3 extra requests here. Fine for a person loading collections one at a time,
   but a run over every collection (the membership map, slice E) would ask once per collection;
   that run will ask once, at its start (SRS R276, DESIGN V268).
5. **Not seen:** a 404 (`collection-not-published`), a warning, or a collection without a title
   or count.

## Not covered

- A list longer than 250 collections (paging past page 1, the page cap, ignored paging): neither
  store has one, and none in the matrix is known to (MATRIX row 16, a gap).
- The `all` collection (neither store lists it), a collection the store doesn't publish (404),
  Pause and Resume on a list, and a collection longer than one page; each is covered by the
  browser or end-to-end tests only.
- Chrome's real side panel; one run from one country.
