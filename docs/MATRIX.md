# Store Scan — Store matrix

**Version:** 1.5 · **Date:** 2026-12-15 · **For:** SRS B11, the M0.5 spikes 8–14, and later the
fixtures (DESIGN §13.3) and the live check (§13.7)

Real public sites, one or more per kind of store the SRS must handle. Each entry says what was
seen, when, and which spikes and flows use it.

## How the stores were checked

- **Script:** `spikes/matrix-check.mjs`, run by hand on 2026-12-11. It makes at most 4 requests per
  site (the home page, then `/meta.json`, `/products.json?limit=1` and `/collections.json?limit=1`
  at the address the home page ended on), one at a time, 3 s apart, and names itself
  `StoreScan-matrix-check/0.1`. It keeps status codes, a few headers, the theme record, currency,
  locale and counts — **never product content**. Raw results are in `spikes/results/`
  (git-ignored).
- **39 sites tried:** 25 Shopify online stores, 6 Hydrogen (headless) stores, 3 sites that refused
  the script, 4 sites that aren't Shopify stores, and 1 name that doesn't resolve.
- **Limits of this check:**
  - These were **server-side requests**, which Shopify limits harder than a shopper's browser (SRS
    F5 facts). A refusal here is a lead to recheck in a browser, not a fact.
  - **Answers depend on where the request comes from.** This run came from Pakistan, without
    cookies: three stores showed prices in PKR, and four sent this PC to a different address for
    its country (Findings 3). Spikes 10 and 11 must record the requester's country.
  - Stores change themes, markets and catalogs often. Recheck a store before relying on it, and
    replace it if it no longer fits.

## The matrix

"Confirmed" means the check showed the property; "lead" means it still needs a browser.

| # | Kind (SRS B11) | Store(s) | What the check showed (2026-12-11) | Used by | Status |
|---|---|---|---|---|---|
| 1 | Dawn-based small store | `theme-dawn-demo.myshopify.com` | Dawn 15.0.0, Theme Store id 887; 32 products, 14 collections; CAD; an alternate address `/en-fr` | Spikes 9, 10, 12; F3 | Confirmed |
| 1b | Renamed copy of Dawn | `www.reebok.ae` | Theme "REEBOK-REVAMP-MASTER", `schema_name` Dawn 15.4.1, no Theme Store id; 1,421 products; AED | F3 ("Renamed copy of Dawn") | Confirmed |
| 2 | Large store (> 25,000 products) | `www.culturekings.com.au`, `www.jbhifi.com.au`, `www.dollskill.com`, `kith.com` | `/meta.json` reports **25,001** products for all four (Findings 2); 1,158 to 14,486 collections | Spikes 8, 12; F5 page cap | Confirmed as "more than 25,000" |
| 2b | Mid-size stores | `www.justmylook.com`, `www.shoepalace.com`, `www.princesspolly.com.au` | 17,930, 11,997 and 10,190 products | Spike 12; F5 | Confirmed |
| 3 | Multi-market store (market subfolders) | `www.goodamerican.com`, `nour-hammour.com`, `kotn.com`, `www.madewithmanners.com` | Good American lists 201 alternate addresses (`/en-ae`, `/en-be` …) and sent this PC to `/en-pk`; Nour Hammour has `/en-fr`, `/en-eu`, `/en-int` (EUR) and sent this PC to `/en-int`; Kotn `/en-gb`; Made With Manners `/en-gb` (base AED) | Spikes 10, 11 | Confirmed |
| 4 | Multi-language store (language prefix) | `kotn.com`, `denimtears.com`, `store.yuimanakazato.com`, `ohpolly.ae` | Kotn `/fr`; Denim Tears `/ja`, `/ko`, `/fr`; Yuima Nakazato `/en` (base Japanese); Oh Polly AE `/ar` (locale `ar`) | Spike 14 | Confirmed (whether the prefix translates the JSON is spike 14's question) |
| 5 | Product with 250+ variants | — | None among the sites checked (the most on a first product: 30) | F5 truncation | **Gap** |
| 6 | Password-protected store | Our development store (aansa-dev) | Checked 2026-12-14, with the owner's approval, storefront only: `/password` is **Shopify's generic password page** — no `window.Shopify`, no store scripts, a POST form to `/password` with a password field, and the `shopify-s` / `shopify-y` meta tags. **`/meta.json` answered 200 JSON with the store's details** while closed (Findings 8) | F1 (S5); M1 acceptance (`docs/qa/m1-acceptance.md`) | Confirmed |
| 7 | Headless (Hydrogen) store | `hydrogen.shop`, `www.showpo.com`, `www.skims.com`, `factorbikes.com`, `www.fashionnova.com`, `mejuri.com` | All send `powered-by: Shopify, Oxygen, Hydrogen`; `/meta.json`, `/products.json` and `/collections.json` answer 404. `hydrogen.shop` is Shopify's own demo; Showpo, SKIMS and Mejuri use market subfolders | Spike 9: tokenless GraphQL at the store's address failed on both stores tried (`docs/spikes.md`); F5-FB; S4 | Confirmed |
| 8 | Store behind a bot challenge | `humanmade.jp`, `www.cettire.com`, `www.gymshark.com` | Human Made: Cloudflare "Attention Required!" page (403); Cettire: 403 from CloudFront; Gymshark: home page 200 but `/products.json` 403. None showed Shopify signals, so none is confirmed as Shopify | S6 | **Lead** — the script was refused; a browser may not be |
| 9 | Redirects to a per-country domain | `www.princesspolly.com`; also `www.allbirds.com`, `peppermayo.com`, `kith.com`, `representclo.com`, `www.ohpolly.com` | Princess Polly sent this PC from `.com` to `.com.au` (302). The others list a separate domain per country (`allbirds.co.uk`, `peppermayo.co.uk`, `eu.kith.com`, `uk.representclo.com`, `ohpolly.ae` …) but didn't redirect this PC | Spike 11; F1, B7 redirects | Confirmed (Princess Polly); the others by their country lists |
| 10 | Zero-decimal currency (JPY) | `francfranc.com`, `store.yuimanakazato.com` | JPY, locale `ja`; 3,785 and 75 products; `products.json` prices like `"1500"` and `"430000"` — no decimal part (Findings 5) | Spike 13 | Confirmed |
| 11 | Site with a Shopify Buy Button | — (`shopify.github.io/buy-button-js/` was wrong) | Checked in a browser on 2026-12-11: that address is Shopify's documentation page. It names the script in example code (`sdks.shopifycdn.com/buy-button/latest/buybutton.js`), which the script's text search matched, but loads no Buy Button script and has no `Shopify` or `ShopifyBuy` object. The documented address is used meanwhile (SRS R223) | F2 (Buy Button row) | **Gap** — a site that really embeds a Buy Button is needed |
| 12 | Not Shopify: WordPress + WooCommerce | `woocommerce.com` | WordPress and WooCommerce markers; no Shopify signals | S2 | Confirmed |
| 13 | Right-to-left / Unicode store | `originals.co.il`, `ohpolly.ae/ar` | Original's: Hebrew (`he`), ILS, 3,762 products; Oh Polly AE: Arabic (`ar`), AED. Neither sets `dir` on `<html>` (it may be set lower down; see in a browser) | F7, F8, F10 | Confirmed |
| 14 | Store with zero products | — | None found (but see Findings 4) | F5 (empty catalog) | **Gap** |
| 15 | Our dev store | aansa-dev | Not checked here | M2 export check | — |
| 16 | Store listing more than 250 collections | — | None known: the collections live check's stores list 14 and 7 (2026-12-15) | F6 list paging (DESIGN D71) | **Gap** |

Also checked, fitting no row: `www.whitefoxboutique.com` (6,964 products), `www.polywood.com`
(3,134), `frankandoak.com` (123). Not Shopify stores: `www.nanamica.com` and `kapten-son.com` (no
Shopify signals in the page). `www.bandq.com.sa`: the name doesn't resolve.

## Which stores each spike uses

| Spike | Question (SRS B13) | Stores | Requests |
|---|---|---|---|
| 8 | Do 2–4 parallel requests from a browser trigger 429/430, with and without cookies? | One row-2 store, chosen when the spike runs, scanned once | Up to 100 pages of 250 — the load a real catalog scan makes |
| 9 | Tokenless Storefront GraphQL from the panel | `theme-dawn-demo.myshopify.com`, `kotn.com`; Hydrogen: `hydrogen.shop`, `www.showpo.com` | A few queries each |
| 10 | Does a market prefix or `?currency=` change `products.json` prices? | `www.goodamerican.com`, `nour-hammour.com`, `theme-dawn-demo.myshopify.com` (`/en-fr`), `www.madewithmanners.com` | A few pages each, with and without the prefix |
| 11 | Does `/cart.js` report the same currency as `products.json`? | The stores of spike 10, and `www.princesspolly.com.au` | One `/cart.js` and one `products.json` page each |
| 12 | In what order does `products.json` return products? | `theme-dawn-demo.myshopify.com` (32), `www.justmylook.com` (17,930), one row-2 store | All pages of the small store; the first and last pages of the others |
| 13 | How do `.js` integer prices map for JPY? | `francfranc.com`, `store.yuimanakazato.com` | A few `.js` products each |
| 14 | Does a language prefix translate titles and handles? | `kotn.com` (`/fr`), `denimtears.com` (`/ja`), `ohpolly.ae` (`/ar`), `store.yuimanakazato.com` (`/en`) | One page with and one without the prefix each |

**Run on 2026-12-11** (`docs/spikes.md`, run 8). Spike 8's row-2 store was Culture Kings
(`www.culturekings.com.au`, all 100 pages), which spike 12 used too. Of the answers, one changes
this matrix: row 7 (SRS R209).

## Findings

1. **All 25 Shopify online stores send `Access-Control-Allow-Origin: *`** on `/meta.json`,
   `/products.json` and `/collections.json` — the SRS R196 check. The requests carried no
   `Origin` header and no cookies, so the header is fixed, not echoed back. The Hydrogen stores
   have no such addresses (404). `/cart.js` wasn't requested.
2. **`published_products_count` appears to stop at 25,001.** Four large stores reported exactly
   25,001, so for those the number means "more than 25,000", not a count. `/meta.json` had 16
   keys on all 25 online stores (the SRS F2 list of 16 was seen on two; the names weren't
   compared this time).
3. **The answer depends on the requester's country.** Without cookies, from Pakistan: Good
   American, Denim Tears and Kith set the page currency to PKR (rate 284.39); SKIMS and Good
   American redirected the home page to `/en-pk`, Nour Hammour to `/en-int`, and Princess Polly to
   its `.com.au` domain. Eight stores set `Shopify.country` to `PK`. Whether `products.json`
   prices follow the requester's country is spike 10's question.
4. **A store can return an empty `products.json` while reporting products.** Denim Tears reports
   324 published products, yet `/products.json?limit=1` returned `{"products":[]}` twice. A
   likely cause is that its products aren't offered in the requester's market; spike 10 can
   check. SRS F5 called every empty first page "This store publishes no products to its online
   store", which would have been wrong here; R204 now tells the two cases apart.
   **Changed by 2026-12-15:** from the panel, read to its last page, it reported 331 and listed
   229 (`docs/qa/m2-catalog-live.md`). So the empty-but-reported case has no live example now;
   the browser tests cover it. A count higher than the list is still seen here (SRS R260).
5. **JPY prices have no decimal part in `products.json`** (`"1500"`, `"430000"`). This fits the
   SRS rule to keep prices as the exact strings received (B7); F5's facts table now shows a JPY
   example too (R207).
6. **JSON addresses weren't redirected.** Of the 75 JSON requests to the online stores (at the
   address each home page ended on), none was redirected, even where the home page was. Only
   Mejuri (Hydrogen) redirected them, into `/world/en/`, then answered 404. Home pages were
   redirected on 15 of 39 sites (mostly `www.` ↔ bare domain, and the country cases in
   Findings 3). This is a first answer to DESIGN §17's redirect question, from server-side
   requests.
7. **Theme Store ids seen:** Dawn 887, Modular 849 (Shoe Palace), Horizon 2481 (Made With
   Manners). The other 22 online stores' themes have none (custom or renamed builds).
   **The first theme list** (SRS F3, R243; `data/fingerprints.json`) holds these three, read on
   their Theme Store pages on 2026-12-14: Dawn by Shopify, latest 16.2.0; Modular by Presidio
   (its designer page's address still says `page-mill-design`), latest 7.0.1; Horizon by
   Shopify, latest 4.5.0. Shoe Palace's Modular reports 1.9.0, so its card shows "Update
   available: v1.9.0 → v7.0.1"; whether that store's numbering follows the Theme Store's is not
   checked.

8. **A closed store's `/meta.json` still answers** (row 6, 2026-12-14): 200 JSON with the
   store's details, not the 401 SRS B5 assumed, and no redirect. The generic password page
   carries none of the signals the probe looked for, so the panel said "Not a Shopify store".
   SRS R244 and R246 make the password page itself decide S5, before any request; whether a
   closed store's catalog JSON also answers was not checked, on purpose.

**Applied:** SRS v1.7 (R202–R207) and DESIGN v1.5 (V141–V143), agreed by the user on
2026-12-11. Finding 8: SRS v1.15 (R244–R247) and DESIGN v1.13 (V193–V198), 2026-12-14.

**Live check, 2026-12-14:** M1's acceptance check (`npm run live:m1`, DESIGN §13.7) opened 16
sites in a browser — rows 1, 1b, 2, 2b, 3, 6, 7, 9, 10, 12, 13, the Chrome Web Store and
`kapten-son.com`. Results and failures: `docs/qa/m1-acceptance.md`.

**Live check, 2026-12-15:** M2 slice B's catalog load (`npm run live:catalog`) on rows 1, 1b, 2
(`kith.com`), 4 and 10 (`store.yuimanakazato.com/en`) and Denim Tears (Finding 4). Results:
`docs/qa/m2-catalog-live.md`.

**Live check, 2026-12-15:** M2 slice C's fallback loads (`npm run live:fallback`) on rows 1 and
4/10 — the Storefront API way on both, the sitemap way in full on row 1 and to its question on
row 4/10. Results: `docs/qa/m2-fallback-live.md`.

**Live check, 2026-12-15:** M2 slice D's collections (`npm run live:collections`) on rows 1 and
4/10 — each list, three collections per store and the store's collections sitemap. Results:
`docs/qa/m2-collections-live.md`.

## Not covered by this run

- **Gaps 5, 14** (250+ variants, zero products): no public store found. Each can be made on a
  development store we own. Gap 6 is filled by our development store (row 6).
- **Row 8** needs a browser to tell a real challenge from a refusal of scripts.
- **Gap 16** (more than 250 collections): added after the collections live check (DESIGN V269);
  no store checked for it yet, so the list's paging past page 1 has run only on test data.
- **Gap 11** (Buy Button): found in M1 slice B, 2026-12-11 — the listed page was Shopify's
  documentation, not a site that embeds the button. Needs a public site that does (SRS R223).
- **Image checks (R190):** reading `/cdn/shop/…` images without access, and which CDN request
  returns the file as uploaded. Not needed by spikes 8–14; due before M4.
- **Checked in the matrix, not spikes (SRS B13):** Buy Button script address (the documented
  address is recorded; a site that embeds it is still needed, row 11), theme role names,
  pixel-frame address pattern (found 2026-12-23: SRS F4 signal 6, `docs/qa/m3-apps-live.md`),
  thumbnail size option, CDN size suffixes — recorded when M1 and M4
  need them.
- **Password and challenge page markers** (DESIGN §5.4) — need rows 6 and 8.
