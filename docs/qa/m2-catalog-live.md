# M2 slice B: the catalog load on live stores — 2026-12-15

Covers: [F5] [D56]

**Result: pass on five matrix stores after one product fix.** The first run found that no load
ever confirmed its currency: Shopify serves `/cart.js` as `text/javascript`, and the answer reader
took only a JSON type (DESIGN V231). After the fix, the three stores run again loaded completely
with the currency confirmed. Not M2's acceptance (SRS B13: exports that validate and re-import),
which slice G checks.

## How it ran

- `npm run live:catalog` (`tests/live/m2-catalog.spec.ts`, DESIGN §13.7), by hand from this PC in
  Pakistan; never in CI or on a schedule.
- The built extension in Playwright's Chromium, in a visible window, with a temporary profile
  deleted at the end. Each store got a real toolbar click, then "Load all products"; the panel ran
  as a tab, as in `tests/e2e`.
- One store at a time, 5 s apart, each loaded once at the extension's own pace (2–4 requests at
  once). Only kith.com got the full 100 pages, as spike 8 did on another store. Later runs loaded
  only the three small stores again, so kith.com was spared a second 100-page load.
- Results went to `tests/live/results/` (git-ignored): counts, request paths and statuses,
  timings and pass or fail — no product, price or currency code. Nothing else is copied here.

## Results

Run 1: the five stores, before the fix. Run 2: rows 1, 4/10 and 1b, after it; Reebok's result
there was read before its resumed load had finished (a fault in the check, which now waits for the
job to leave "paused"). Run 3 stopped before any store (the check closed its window's last tab
too early; fixed). Run 4: Reebok alone.

| Store (MATRIX row) | Run | Loaded | Ended | Requests | Currency | Result |
|---|---|---|---|---|---|---|
| `theme-dawn-demo.myshopify.com` (1) | 2 | 32 of 32, 1 page, 2.2 s | Complete | `/cart.js` once, 1 page, all 200 | Confirmed, the same as the page's | Pass |
| `store.yuimanakazato.com/en` (4, 10) | 2 | 76 of 76 under `/en/`, 1.4 s | Complete | `/cart.js` once, 1 page, all 200 | Confirmed, the same as the page's | Pass |
| `www.reebok.ae` (1b) | 4 | 1,433 of 1,433, 6 pages, 8.9 s with a 4 s pause | Complete | `/cart.js` once; 8 page requests (one cut off by the pause, asked again) | Confirmed, the same as the page's | Pass — paused after 1,000: nothing asked or saved while paused; Resume finished it |
| `denimtears.com` (Finding 4) | 1 | 229 of the 331 it reports, 1 page | Complete | `/cart.js` twice (the bug), 1 page | Not confirmed (the bug) | Pass apart from the currency — see below |
| `kith.com` (2) | 1 | 25,000 of 25,001, 100 pages, 28 s with a 4 s pause | Page cap, finished with gaps | `/cart.js` twice (the bug); 103 page requests, never past page 100, at most 4 at once | Not confirmed (the bug) | Pass apart from the currency — see below |

On every store: no cookies and no referrer on any answered request, every request on the store's
own origin and under the pinned prefix, no 429, 430 or 403; the saved rows matched the count, with
store order complete, each product once, ids as digit strings, pages saved in order and a record
for every row; 30 records per store hashed again to their own keys (D43); no console error.

## Findings

1. **`/cart.js` is JavaScript-typed JSON.** One request to the Dawn demo store showed
   `Content-Type: text/javascript; charset=utf-8`. The reader now accepts JSON served as JavaScript
   from Shopify's `.js` addresses only (`expect: "ajax"`, DESIGN V231); the test store answers the
   same way, and a unit test covers both types.
2. **Click access ending, live (D56):** on kith.com the store's tab was closed at 10,000 products;
   56 more pages loaded without it, and the load ended at the page cap as expected.
3. **Pause:** nothing was requested or saved while paused, on both stores paused. Playwright showed
   a `Referer` on the requests the pause cut off; an end-to-end test that holds a page and pauses
   shows the server receives none, so it was Chrome's draft headers.
4. **The store's count and its list differ** on Denim Tears (MATRIX Finding 4 changed): the panel
   said "Complete" beside "229 of 331" with no word on why. SRS R260 adds that line.
5. **The 100 ms goal (B8):** kith.com's load gave 8 tasks over 100 ms, the longest 122 ms; Reebok
   at most 111 ms. Measured with the panel as a background tab (DESIGN V232).

## Not covered

- kith.com and Denim Tears weren't loaded again after the fix; their currency path is the one
  checked on the other three.
- Stores that limit requests (none did), a password page mid-load, and a redirected product page:
  covered by the browser and end-to-end tests only.
- Chrome's real side panel; one run from one country.
