# M1 acceptance check on live stores — 2026-12-14

Covers: [F1-acceptance] [D59]

**Result: S0–S5 pass on live matrix sites, S5 on matrix row 6 (our development store) after the
fixes below** (SRS B13: "S0–S5 shown correctly on matrix stores, S5 on a development store we
own"). S6 is covered by the hand-made test pages in `tests/e2e` (store-states, D20/R217). M1's
acceptance still waits on the manual side-panel check in branded Chrome (Not covered here;
`docs/qa/m1-side-panel.md`).

## How it ran

- `npm run live:m1` (`tests/live/m1-acceptance.spec.ts`), by hand from this PC in Pakistan; never
  in CI or on a schedule (DESIGN §13.7).
- The built extension in Playwright's Chromium, in a visible window. Each site opened in its own
  tab; the icon was clicked for real (`Extensions.triggerAction`); the panel page ran as a tab, as
  in `tests/e2e`.
- One site at a time, 3 s apart. The extension made at most one request per site (`/meta.json`);
  each site was otherwise visited once as a shopper would.
- For S3, the test read the page's own `window.Shopify` separately and compared it with what the
  panel showed (theme line, viewing currency).
- Results were written to `tests/live/results/` (git-ignored). Nothing from them is copied here
  except pass/fail and the request outcomes. Runs 1 and 2 also saved profile values and theme
  labels; from run 3 a site's record keeps only states, requests and pass/fail (DESIGN V197).

## Results

Run 1: all 16 sites. Run 2: the six sites that failed in run 1, after the harness fixes listed
below. Run 3: row 6 only, after the product fixes for S5 (SRS R244, R246; DESIGN D69).

| State | Site (MATRIX row) | Before click | Shown | Extension's requests | Result |
|---|---|---|---|---|---|
| S0 | Chrome Web Store | S0 | S0 | none | Pass (run 2) |
| S2 | `woocommerce.com` (12) | S1 | S2 | none | Pass |
| S2 | `kapten-son.com` (also checked) | S1 | S2 | none | Pass |
| S3 | `theme-dawn-demo.myshopify.com` (1) | S1 | S3 | `/meta.json` 200 | Pass |
| S3 | `www.reebok.ae` (1b) | S1 | S3 | `/meta.json` 200 | Pass |
| S3 | `kith.com` (2) | S1 | S3 | `/meta.json` 200 | Pass — products "more than 25,000" |
| S3 | `www.shoepalace.com` (2b) | S1 | S3 | `/meta.json` 200 | Pass |
| S3 | `www.madewithmanners.com` (3) | S1 | S3 | `/meta.json` 200 | Pass |
| S3 | `www.goodamerican.com` (3) | S1 | S3 | `/meta.json` 200 | Pass — market path `/en-pk/` |
| S3 | `www.originals.co.il` (13) | S1 | S3 | `/meta.json` 200 | Pass |
| S3 | `francfranc.com` (10) | S1 | S3 | `/meta.json` 200 | Pass |
| S3 | `www.princesspolly.com` (9) | S1 | S3 | `/meta.json` 200 (on `.com.au`) | Pass (run 2); run 1 ended on S1 — see below |
| S4 | `hydrogen.shop` (7) | S1 | S4 | `/meta.json` 404 | Pass (run 2) |
| S4 | `www.skims.com` (7) | S1 | S4 | `/meta.json` 404 | Pass (run 2) |
| S4 | `mejuri.com` (7) | S1 | S4 | `/meta.json` 302, not followed | Pass (run 2) |
| S5 | `aansa-dev.myshopify.com` (6) | S1 | S5 | none | Pass (run 3); runs 1–2 showed S2 — see below |

On every S3 site: each profile value named its source, both counts were shown, and the theme line
and viewing currency matched the page's own `window.Shopify`. No panel console errors.

## Failures and their causes

Both are fixed (run 3 passed: the tab on `/password`, S5, no request from the extension). The
probe now recognises Shopify's password pages — a POST form to `/password` with a password field
and one of Shopify's marks, its `storefront_password` form type or the `shopify-s` / `shopify-y`
meta tags — and that page decides S5 before any request (SRS R244, R246; DESIGN D69).

1. **S5 on our development store: shown as "Not a Shopify store" (S2).** The tab ended on
   `/password`. That page is Shopify's generic password page, not a theme's password template:
   it has no `window.Shopify`, no scripts and no store files; its only Shopify traces are fonts
   from `cdn.shopify.com/shopify-marketing_assets/` (which the classifier rightly ignores), a
   `<form action="/password" method="post">` with a password field, `<meta name="shopify-s">`
   and `<meta name="shopify-y">`, and the `powered-by: Shopify` response header (which the probe
   can't see). So the probe found no signal, and no store check ran.
2. **Behind that, a second gap:** the same store answers `/meta.json` with **200 and its details**
   while its storefront is password-protected (one request, 2026-12-14). SRS B5 assumed the JSON
   addresses answer 401. So even a password page that the probe does recognise — a theme's
   password template, which has `window.Shopify` — would be shown as S3 today: `checkStore`
   looks at the page's path only when `/meta.json` redirects.

Not product faults (fixed in the harness before run 2):

- **Web Store, "S1 before the click":** the panel showed S0 straight away, because Chrome names
  the Web Store in its refusal. That is the better answer; the check expected S1 before any click.
- **`hydrogen.shop`, `www.skims.com`, "console errors":** the one error was Chrome's own line for
  the 404 that `/meta.json` answers on a headless store. The check now ignores Chrome's
  "Failed to load resource" lines; the requests are checked separately.
- **`mejuri.com`, "two requests":** DevTools reported the redirect's next hop
  (`/world/en/meta.json`) and then aborted it (`net::ERR_ABORTED`, no answer). The extension asks
  with `redirect: "manual"`, and `tests/e2e` (D20) shows a server never receives that hop.

Not reproduced:

- **`www.princesspolly.com`, run 1:** after the click, the panel requested `/meta.json` (200) and
  then showed "Click the Store Scan icon…" (S1) until the time limit. In run 2 it showed S3, with
  no navigation of the tab after the click. Run 1 kept no navigation log, so the cause is unknown;
  a cross-site navigation after the click would explain it (access is lost, as F1 intends). The
  check now records the tab's navigations and every state the panel shows, so a repeat will show
  the cause.

Found while reading the results (fixed, SRS R245): **"Renamed copy" showed on all 5 S3 sites
whose `schema_name` our theme list doesn't hold** (Kith, Good American, Original's, Francfranc,
Princess Polly), some of them themes named for the store itself. It now shows only for a
`schema_name` our list holds. Not rechecked live: the unit tests cover the rule.

## Not covered here

- The real side panel in branded Chrome (icon, shortcut, right-click menu, one panel per window):
  a manual check per DESIGN §13.10, still to do.
- S6 on live stores: none of the matrix's bot-challenge sites is confirmed as Shopify (MATRIX
  row 8); S6 stays covered by test pages.
