# M2 slice C: the fallback loads on live stores — 2026-12-15

Covers: [F5] [D72]

**Result: pass on two matrix stores after three product fixes.** Both fallbacks loaded every
product the store's own list holds, asked nothing they shouldn't, and sent no cookies. Comparing
each fallback with the same store's `products.json` load found three things the Storefront API way
got wrong or left out: variants linked to an image they don't have, prices written as short as
possible (`"1500.0"`), and weights in grams with decimals left blank without a word. All three are
fixed and covered by unit tests; one choice is left to the user (Finding 1). Not M2's acceptance
(SRS B13: exports that validate and re-import), which slice G checks.

## How it ran

- `npm run live:fallback` (`tests/live/m2-fallback.spec.ts`, DESIGN §13.7), by hand from this PC
  in Pakistan; never in CI or on a schedule.
- The built extension in Playwright's Chromium, in a visible window, with a temporary profile
  deleted at the end. Each store got a real toolbar click; the panel ran as a tab, as in
  `tests/e2e`.
- Per store: a `products.json` load as the reference; then the same load again with its
  `products.json` answered by the check itself with an empty list — the store was never asked for
  it — so the panel offered its fallbacks (the empty-but-reported case); then the Storefront API
  way, then the sitemap way. Dawn's sitemap load ran in full; Yuima's was cancelled at its
  question, so its 76 product files were never asked for.
- Both loads read back from the extension's database and compared field by field inside the panel.
- Results went to `tests/live/results/` (git-ignored): counts, request paths and statuses,
  timings, pass or fail, and each difference's shape with every digit written as 9 and every
  letter as `a` — no product, price, weight or currency code. Nothing else is copied here.

## Requests

| Store (MATRIX row) | Per run, counted | Per run, not counted | Runs |
|---|---|---|---|
| `theme-dawn-demo.myshopify.com` (1) | 38: GraphQL 3; `/cart.js` 1, sitemap 2, `.js` 32 | 3: the reference load's `/cart.js` and one page; the stand-in load's `/cart.js` | 3 |
| `store.yuimanakazato.com/en` (4, 10) | 7: GraphQL 4; `/cart.js` 1, sitemap 2 (the index and the `/en/` file) | 3, as above | 3 |

All answered 200. On both stores, in every run: no cookies; every request on the store's own
origin and under the load's prefix; at most 3 at once on Dawn and 1 on Yuima; no console error in
the panel.

## Results

Run 1: the code as committed in `f53069e`. Run 2: after the price fix, with the comparison
extended (weights, image links, amounts as numbers, dates as instants). Run 3: after the image and
weight fixes.

| Store | Way | Run 3 | Compared with `products.json` |
|---|---|---|---|
| Dawn (1) | Storefront API | 32 of 32, 3 queries, 2.5 s, complete; no country named (prefix `/`) | Same products and variants, same order of variants; titles, handles, vendors, types, tags, options, image addresses, alt text, availability, prices, SKUs and weights equal; barcodes added on 26 variants; 65 image links blank (Finding 1) |
| Dawn (1) | Sitemap | 32 of 32, 35 requests, 6.0 s, complete | The same as the reference, barcodes added on 26 variants, prices equal as text |
| Yuima (4, 10) | Storefront API | 76 of 76, 4 queries, 2.5 s, complete; country and language named on all 4, the country the visit's; the same currency as the reference | Same products and variants; prices equal as amounts in all 510; 450 weights blank and counted (Finding 3); 41 image links blank (Finding 1); barcodes added on 3 |
| Yuima (4, 10) | Sitemap | Asked first: "76 requests", unit products, the exact count of its list; cancelled | — |

In both ways on both stores: variant `position` blank (neither way has it); `createdAt` and
`publishedAt` written in UTC by the Storefront API (`…Z` where `products.json` gives the store's
offset), the same instant in all 108 products.

## Findings

1. **A variant linked to an image it doesn't have.** Storefront's `ProductVariant.image` "falls
   back to the product image if no image is available" (Shopify's reference, 2026-10), and its
   `ProductVariant` has no other image field (checked against Shopify's 2026-10 schema: no
   `media`). Run 1: 52 of 510 variants on Yuima and 1 of 266 on Dawn were linked to the first
   image though `products.json` gives them none. **Fixed, strictly (P1):** a link to the product's
   first image is left blank. Run 3: no wrong link on either store. The cost, measured against
   `products.json`: right links lost — Dawn 65 of 265, Yuima 41 of 451. The other rule measured,
   blanking only when every variant of a product links to the first image, kept no wrong link and
   lost 0 (Dawn) and 21 (Yuima), but it guesses: a product whose variants mix own images and none
   would keep wrong links (none on these two stores). **The user decides** (proposal below).
2. **Prices written as short as possible.** The Storefront API gives `"120.0"`, and `"1500.0"`
   in JPY. **Fixed:** amounts are written with two decimals, only adding zeros (`"1500.00"`), as
   the sitemap way already does without a `products.json` page (V251); the panel says so. Run 3:
   all 510 Yuima prices equal the reference's as amounts.
3. **Weights in grams with decimals.** Yuima's variants are weighed in grams (495) and kilograms
   (15); 450 in grams carry decimals (e.g. shape `99.99`), which `products.json` gives as whole
   grams by a rounding rule we haven't found documented. They stay blank (P1, V238) — **fixed:** each is now counted
   (`weight-not-grams`) and shown on its own panel line, not among values "not in the expected
   format", which they aren't; an end-to-end test covers the line. A weight of 0 is 0 g in any unit. Dawn: every
   weight in kilograms, all converted exactly.
4. **Dates in UTC.** The Storefront API writes `createdAt` and `publishedAt` in UTC; kept as
   received (exact), the same instant as `products.json`'s.
5. **Variant position** isn't in either fallback; left blank, never derived (P1).
6. **Confirmed live:** the sitemap way reads the prefix's own file (`/en/`, V234); the cost rule
   asks with the exact count and Cancel ends the load having asked for no product; `@inContext`
   under `/en/` names the visit's country; the currency pinned from the first answer matched the
   reference; tags came back without a token on both stores (no refusal seen, §6.3).

## Not covered

- The sitemap way in full under a prefix, and in a zero-decimal currency (Yuima's was cancelled to
  spare it 76 requests).
- GraphQL's `updatedAt`: `products.json` has no product date to compare it with (spike 12).
- A store whose `products.json` really fails: none in the matrix does; the offer was made by
  answering the reference store's `products.json` with an empty list.
- Pounds and ounces (no store used them), more than 100 variants, a store that limits requests,
  and Chrome's real side panel; one run from one country.
- The live check's three new assertions (image links, counted weights, amounts) were added after
  run 3 and haven't run; run 3's values pass all three.
