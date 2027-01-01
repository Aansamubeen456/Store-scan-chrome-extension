# Store Scan — Software Requirements Specification

**Version:** 1.62 · **Date:** 2026-12-31 · **Status:** **signed off by the user on 2026-12-10**
(v1.0); v1.1 applies the agreed design choices (R170–R172); v1.2 applies the changes the design
review found (R173–R183); v1.3 applies the first M0.5 spike answers (R184–R191); v1.4 applies
the checks by hand in branded Chrome (R192–R196); v1.5 applies spike 20 (R197); v1.6 applies
spike 16 (R198–R201); v1.7 applies the store matrix (R202–R207); v1.8 applies spikes 8–14
(R208–R216); v1.9 sets M1's scope (R217–R220); v1.10 records when F0's opt-in question arrives
(R221); v1.11 applies what M1 slice B found while building the page states (R222–R228); v1.12
applies what M1 slice C found while building the store check (R229–R232); v1.13 applies what M1
slice D found while building the store profile (R233–R238); v1.14 applies what M1 slice E
found while building theme detection (R239–R243); v1.15 applies M1's live acceptance check
(R244–R247, `docs/qa/m1-acceptance.md`); v1.16 sets M2's scope (R248–R251); v1.17 applies what
M2 slice A found while building the job engine (R252–R254); v1.18 applies what M2 slice B found
while building the catalog load (R255–R259); v1.19 applies slice B's live check (R260,
`docs/qa/m2-catalog-live.md`); v1.20 applies what M2 slice C found while building the fallback
load (R261–R266); v1.21 applies the fallbacks' live check (R267–R270, `docs/qa/m2-fallback-live.md`);
v1.22 applies what M2 slice D found while building collections (R271–R274); v1.23 applies the
collections' live check (R275–R276, `docs/qa/m2-collections-live.md`); v1.24 applies what M2 slice
E1 found while building the product list (R277–R281); v1.25 applies what M2 slice E2 found while
building thumbnails, "Formatted" and the collection filter (R282–R285); v1.26 applies what M2 slice
F found while building barcode and weight enrichment (R286–R290); v1.27 applies what M2 slice G1
found while building the analysis CSV and JSON exports (R291–R296); v1.28 applies what M2 slice G2
found while building the Shopify import CSV, whose format was provisional (R297–R303); v1.29 locks
that format to a real export of Shopify's admin (R304–R307) and keeps the columns public data can't
fill, blank (R308); v1.30 applies what M2 slice G3 found while building the collections list export
(R309–R312); v1.31 applies what M2 slice G4 found while building the Shopify CSV's "Collection"
column (R313–R316); v1.32 names the source store of M2's round trip (R317);
v1.33 makes a sitemap file that couldn't be read a named gap (R318); v1.34 applies what M3 slice A
found while building app detection (R319–R324); v1.35 applies its check on live stores
(R325–R327); v1.36 applies what M3 slice B found while building app-list updates (R328–R332);
v1.37 names the account that hosts the list (R333), and v1.38 the repository (R334); v1.39 says what
an entry's address may rest on (R335–R336); v1.40 applies what M3 slice C found while building the
pixel frames and the store's other pages (R337–R341); v1.41 applies what M3 slice D found while
building the apps in history and the "Unrecognised" file (R342–R347); v1.42 splits M4 into slices
and applies what slice A found while building the catalog's images as ZIP files (R348–R355); v1.43 applies what slice B found while
building conversion and resizing (R356–R361); v1.44 applies what slice C found while building single
files, a folder you choose, access to other sites and "Retry failed" (R362–R370); v1.45 applies what
slice D found while building the page image scan (R371–R380); v1.46 applies what slice E found while
building the picker, the area, CSS selectors, auto-scroll and URL rules (R381–R391); v1.47 splits M5
into slices and applies what slice A found while building the screenshot of the visible part
(R392–R399); v1.48 applies what slice B found while building the screenshot of the whole page
(R400–R407); v1.49 applies what slice C found while building the screenshots of one element and of
an area (R408–R413); v1.50 applies what slice D found while building "Capture at full width"
(R414–R420); v1.51 splits M6 into slices and applies what slice A found while building the list of
saved stores (R421–R427); v1.52 applies what M6 slice B found while building the comparison of two
loads (R428–R434); v1.53 applies what M6 slice C found while building the changes between visits, the
comparison of collection lists and the file of a comparison (R435–R442); v1.54 applies what M6 slice D
found while building the history's backup and import (R443–R450); v1.55 applies what M6 slice E found
while building the product statistics and the best-selling order (R451–R457); v1.56 applies what
M6 slice F found while building the Settings screen with About (R458–R467); v1.57 applies what
M6 slice G found while getting ready for the Web Store (R468–R473); v1.58 gives the panel a new look,
with a store's view in tabs, as the user asked (R474–R479); v1.59 says more exactly what ten faults
showed was unclear, found by comparing the extension with this document (R480–R489,
`docs/qa/requirements-audit.md`); v1.60 says more exactly three small parts that comparison found
missing, now built (R490–R492); v1.61 says how four gaps in loading products are closed, now built:
a refused list, headless stores, variants past 250 and products past 25,000 (R493–R500); v1.62 says
how the check for missed products works, now built (R501–R505).
From here on, every change is recorded in the Revision Log (§B12); spike answers (M0.5) are
expected to cause some.

**Review history:** F0–F15 reviewed and agreed one at a time (2026-12-10) · consistency pass
(R163–R168) · open questions all settled (B14) · signed off (R169) · design choices applied
(R170–R172; see `docs/DESIGN.md`) · design review findings applied (R173–R183) · first spike
answers applied (R184–R191) · branded-Chrome checks applied (R192–R196) · spike 20 (R197) ·
spike 16 (R198–R201) · store matrix (R202–R207) · spikes 8–14 (R208–R216) · M1 scope (R217–R220) · M1 slice A (R221) · M2 scope (R248–R251) · M2 slice A (R252–R254) · M2 slice B (R255–R259) · M2 slice B live check (R260) · M2 slice C (R261–R266) · M2 slice C live check (R267–R270) · M2 slice D (R271–R274) · M2 slice D live check (R275–R276) · M2 slice E1 (R277–R281) · M2 slice E2 (R282–R285) · M2 slice F (R286–R290) · M2 slice G1 (R291–R296) · M2 slice G2 (R297–R303) · the real admin export (R304–R307) · blank columns kept (R308) · M2 slice G3 (R309–R312) · M2 slice G4 (R313–R316) · M2 acceptance check written (R317) · the coverage tests (R318) · M3 slice A (R319–R324) · M3 slice A live check (R325–R327) · M3 slice B (R328–R332) · the app list's host (R333–R334) · app list version 3 (R335–R336) · M3 slice C (R337–R341) · M3 slice D (R342–R347) · M4 slice A (R348–R355) · M4 slice B (R356–R361) · M4 slice C (R362–R370) · M4 slice D (R371–R380) · M4 slice E (R381–R391) · M5 slice A (R392–R399) · M5 slice B (R400–R407) · M5 slice C (R408–R413) · M5 slice D (R414–R420) · M6 slice A (R421–R427) · M6 slice B (R428–R434) · M6 slice C (R435–R442) · M6 slice D (R443–R450) · M6 slice E (R451–R457) · M6 slice F (R458–R467) · M6 slice G (R468–R473) · the panel's new look (R474–R479) · the requirements check's ten faults (R480–R489) · three of its missing parts (R490–R492) · four gaps in loading products (R493–R500) · the check for missed products (R501–R505).

## B0. Decisions already made (2026-12-10)

| Topic | Decision |
|---|---|
| Project folder | `D:\Personal projects\Shopify Store Scan` |
| Privacy | **Local-first**: everything runs in the browser; only a public fingerprint file may be downloaded from our static URL (and only after the user opts in, F15). No store URL or user data ever leaves the browser. |
| Scope | **Shopify data + images anywhere**: store data/CSV on Shopify stores; image saving and screenshots on any site. |
| Audience | **Our team first** (load unpacked), designed so it can go to the Chrome Web Store later without rework. |

## B1. Purpose and scope

**Product working name:** Store Scan.
**One line:** A private, local-first Chrome extension that turns any Shopify store into clean,
re-importable data (products, collections, theme, apps) and saves images or screenshots from any
website.

**In scope (v1):** store detection and profile, theme, apps, full catalog, collections, product
browser with filters, exports (Shopify CSV, JSON, analysis CSV, collections list), product image
ZIPs, page image scanner (any site), image download/convert, screenshots (visible / full page /
area / element), local history.

**Out of scope (v1, by decision):** any server that receives user or store data; accounts; cloud
backup; payments; scraping behind passwords, logins, CAPTCHAs or bot walls; reviews scraping;
inventory quantities and other private data Shopify does not publish; automatic import into stores
(the user imports via Shopify admin or our `shopify-upload-tool`).

**Non-goals that protect us legally:** no bypassing of protections, no proxy rotation, no faking
identity. The product shows a first-run notice: *use for research, or for stores you own or have
permission to copy; product text and photos are the owner's copyright.*

## B2. Principles (rules every flow must obey)

| # | Rule | Why |
|---|---|---|
| P1 | **Never invent data.** Every exported value comes from a store response. Unknown = blank. Unknown app = "Unknown app (evidence: …)", never a guessed name. | Wrong data costs money and trust. |
| P2 | **Never silently incomplete.** Every job ends with a completeness report: expected vs received, failed pages, skipped items, and why. | ShopScan treats a failed page as "last page" and exports a short CSV with no warning. |
| P3 | **Local-first.** No telemetry, no analytics, no remote logging. The only outbound request we make that is not to the page's own sites is the fingerprint-file GET — **off until the user opts in**, signed, at most weekly (no identifiers, no cookies; F15). | User decision; opposite of ShopScan. |
| P4 | **Polite by default.** Adaptive concurrency, honour 429 and `Retry-After`, hard caps on parallel requests that settings can only lower (F14), cancel at any time. | Avoid getting the user's IP blocked; be a good citizen. |
| P5 | **Least permission.** No `<all_urls>` content scripts, no `debugger` in v1. Host access is asked only for the exact hosts a job needs, at the moment it needs them, and removed after the job unless the user chooses to keep it (F11). | Clean install, easier Web Store review later. |
| P6 | **Every failure has a fallback and a human message.** No raw errors, no dead ends. | Usability. |
| P7 | **Jobs are resumable.** Long work is saved as it goes; closing the panel pauses, reopening offers resume. | MV3 lifecycles are short; big stores take minutes. |
| P8 | **Data is labelled.** Every dataset carries store domain, market/currency, locale, time of capture, and source endpoint. | Prices differ by market; data ages. |
| P9 | **Public view only.** Every request to a store is sent without cookies (`credentials: "omit"`): we see what a new, anonymous visitor sees. Never logged-in, wholesale (B2B) or customer-specific data, and never reuse of a bot check the user passed. Reading the live page the user already has open is not a request and is allowed. Image requests to any other site are also sent without cookies by default (F10), previews included: a plain `<img>` in the panel would send the user's cookies, so previews load only in ways that send none (spike 17, R184). **One exception, always the user's explicit choice:** handing an image URL to Chrome's own downloader ("Save the way right-click 'Save image as' does", F10; the no-access fallback, F11). Chrome then sends the user's `SameSite=None` and `Lax` cookies for that site, as following a link would, but not `Strict` ones (spike 3, R185). The extension never reads or sends cookies itself, and store data never goes that way. | Exports never leak private prices; consistent with "no bypass". A few stores that block anonymous automated requests won't scan (S6). |

## B3. Users and main use cases

| Persona | Goal | Key flows |
|---|---|---|
| Team researcher | Understand a competitor: theme, apps, catalog size, price ranges, bestsellers, recently added products | F2–F7, F13 |
| Store builder (our team) | Migrate a client's own store or a supplier's catalog (with permission) into a new store | F5, F6, F8, F9 + `shopify-upload-tool` |
| Content/design | Save product images or page images at the largest size available; capture full-page screenshots of themes | F9–F12 |
| Analyst | Track price and availability changes over time for a store | F13 |

## B4. System overview

```
 Toolbar click / shortcut / right-click menu   (each of these grants activeTab)
        │
        ▼
 Service worker: action.onClicked → chrome.sidePanel.open({tabId})   (router; state only in a full-width capture)
        │
        ▼
 Side panel (UI + job runner; has DOM, DOMParser, canvas, Web Workers, blob URLs, downloads)
        │  scripting.executeScript (read-only probe; temporary, undoable page changes only for
        │  auto-scroll and screenshots — F10, F12)  ┌───────────────┐
        ├─────────────► MAIN-world probe ──────────►│ window.Shopify │
        │               ISOLATED overlay            │ DOM, images    │
        │               (picker, area select)       └───────────────┘
        │  fetch (store origin under activeTab; extension pages bypass CORS)
        ├─────────────► Store endpoints (/meta.json, /products.json, …)
        │  postMessage
        ├─────────────► Web Workers (ZIP streaming, image re-encode, CSV building)
        ▼
 IndexedDB (stores, catalogs, snapshots, jobs, history)   chrome.storage.local (settings only)
 Fingerprint DB (bundled JSON + opt-in signed update, F15)
```

**Verified platform facts this design rests on** (Chrome docs / Chromium source, checked 2026-12-10):
- `openPanelOnActionClick: true` makes the toolbar click toggle the panel **without granting
  activeTab** (Chromium returns before granting tab permissions). So we must **not** use it: the
  service worker handles `action.onClicked` and calls `sidePanel.open({tabId})` (needs a user
  gesture; available since Chrome 116 — our minimum is 142, F1). Buttons inside the panel never
  grant activeTab.
- activeTab is granted by toolbar click, keyboard shortcut (`commands`), context-menu item; kept on
  same-origin navigation; lost on navigation to another origin or tab close; never on chrome:// or
  the Web Store.
- Extension pages with host access bypass CORS, so the panel can fetch the store's JSON directly.
- MV3 service worker: 30 s idle timeout, 5 min max per event → it holds no job state, except a
  full-width screenshot while it runs (F12), which keeps it awake by calling Chrome every 20 seconds
  (R418).
- Offscreen documents can't call `chrome.downloads` (only `runtime`). The panel can do everything
  we need, so jobs run in the panel + Web Workers and **pause when the panel closes** (resume from
  IndexedDB). **One exception** (R195): "Capture at full width" (F12) closes the panel, so an
  offscreen document stitches those screenshots and the service worker saves them.
- `chrome.storage.local` is 10 MB → settings only (never `chrome.storage.sync`, F14); catalogs go
  to IndexedDB with `unlimitedStorage`.
- In-memory Blob limit ≈ 2 GB on 64-bit desktop (overflows to disk after) → ZIPs stream, and are
  split into parts below ~2 GB and 10,000 files on every route (F11, R181, R199).

**Stack (decided in DESIGN.md D1–D11, R171):** TypeScript (strict); plain Vite 8 with a
hand-written manifest; React 19 + TanStack Virtual for the panel; `idb` for IndexedDB; zip.js
(streaming, its minimal entry run in our own Worker, R198); DOMPurify; Ed25519 signatures via
WebCrypto; the app list hosted on GitHub Pages; Vitest + Playwright; ESLint, Prettier — matching
`shopify-upload-tool` conventions.

**Reuse:** the Shopify CSV column catalog from
`D:\Personal projects\shopify-upload-tool\packages\core\src\headers\columns.ts` (current template
names + legacy aliases, metafield and Markets header parsers). Both tools must agree on columns;
our exports are verified with that repo's `npm run cli -- validate file.csv`. **Checked
(DESIGN.md D11):** its validation code (16 files in `packages/core`) needs only `csv-parse`, whose
browser build replaces the Node one, so the extension runs that same validator before download
(F8).

## B5. Page states (the first thing every flow checks)

| State | How detected | What the panel shows |
|---|---|---|
| S0 Restricted page | Chrome **refuses to inject** the probe (chrome:// pages, the Web Store, other extensions' pages, Chrome's error pages, file:// without access, a blank tab). We can't read these URLs without the `tabs` permission, so the refusal itself is the signal. **A PDF is not refused** (spike 7, R186): the probe runs in the tab's top document, so the probe reports the document's type and `application/pdf` also means S0. **A blank tab is refused in the same words as a page without access** (checked 2026-12-11), so a page is also S0 when the probe is still refused right after a click on it, once it has loaded: the click gave all the access Chrome allows (R225). | "This page can't be scanned." Image tools disabled. |
| S1 Not connected | Injection refused because there is no activeTab grant (new tab, navigated to another site). Chrome's error text is not a stable API → any **unrecognised** injection error also lands here, since "click the icon" is the right advice either way. | "Click the Store Scan icon to connect this page." |
| S2 Connected, not Shopify | Probe finds no Shopify signals → **no network request is made** | Image + screenshot tools only. "Not a Shopify store" + signals checked. |
| S3 Shopify online store | `Shopify.shop` on the page + `/meta.json` answers with the store's details. **Also S3** when, on such a page, `/meta.json` is missing, refused (a 403 without challenge markers), changed (JSON without any known key) or an unexpected page: the panel says which, and the profile comes from the page (F2 edge case "`/meta.json` 404"; R230). | All features. |
| S4 Shopify, headless | Shopify signals without `Shopify.shop`: Shopify's own files (`cdn.shopify.com/oxygen-v2/`, `cdn.shopify.com/shopifycloud/`), its analytics (`monorail-edge.shopifysvc.com`) or its consent API; weaker, shown as "Possibly a Shopify store": store files on Shopify's CDN or a `*.myshopify.com` address in the page's links or scripts. Shopify's marketing files are not a signal (R222). Once a request is made, the `Powered-By: Shopify, Oxygen, Hydrogen` header (store matrix row 7) confirms it. `/products.json` / `/meta.json` missing (Shopify: Ajax API is not available on custom storefronts) | Profile from page signals; catalog from the Products tab, in one load: one Storefront GraphQL try, which failed on both Hydrogen stores in spike 9 (R209), then the sitemap (F5-FB (b)) (R494); clear "headless" label. |
| S5 Shopify, password/closed | **The tab shows the store's password page**, decided by the probe alone, **with no request** (R244, R246): the page is at `/password` (also under a market prefix), holds a POST form to `/password` with a password field, and carries one of Shopify's marks — the theme form's hidden `form_type` input `storefront_password`, or the `shopify-s` / `shopify-y` meta tags of Shopify's own generic password page, which has no `window.Shopify` and no store scripts (our development store, matrix row 6, 2026-12-14). A closed store's `/meta.json` may still answer 200 JSON with its details (seen on that store), so it is never asked there, and no catalog load (F5) starts on S5. Otherwise, from the `/meta.json` answer: 401 **or a 200 OK password page**; or a redirect while the tab itself shows `/password` — Chrome hides where a redirect points, so the tab's own path tells (R231; not seen yet: the development store didn't redirect). B2B-only stores require login. Any other redirect: DESIGN §5.5's "another address" message on a page with `Shopify.shop`, S4 on a headless page. | "Store is password-protected / login-only. Nothing to scan." No bypass. |
| S6 Blocked/challenged | **430** (Shopify's "suspected malicious"), 403/503 challenge page, **a 200 OK challenge page**, or — for the connect check's one request — a 429 that doesn't clear (inside a job it pauses instead: F5 "Repeated 429", R255) | "The store is limiting automated requests." Stop, keep partial data, offer retry later: a "Try again" button, which waits out a 429 wait that is still running before it asks (R232). |

**How the panel shows a store (S3, S4; R474).** The store's name, address and state stay at the top.
Below them are six tabs: **Overview** (F2, F3, and what points to Shopify), **Products** (F5, F7, F8, F9),
**Collections** (F6), **Apps** (F4), **Images** (F10) and **Screenshots** (F12). One shows at a time. The
others keep what was done in them and their jobs go on; a tab says when a job of it runs or waits for the
user, and Apps how many were found (R475). The chosen tab stays for the next page. A page that isn't a
store has no tabs: it shows Images and Screenshots, one below the other. History (F13) is folded at the
bottom, whichever tab is open.

**When the store doesn't answer normally** (S5, S6, no internet, another address; R482), what was loaded
from it before stays in reach: Products and Collections keep their tabs while a load of theirs is saved or
a job of theirs isn't finished. There the user can browse, compare and export, and pause or cancel a job.
Nothing that would ask the store is offered, not even its own pictures, and the panel says that nothing
new can be loaded now. A paused load can go on once the store answers again.

---

## B6. Flows

Each flow: **Trigger → Preconditions → Steps → Output → Edge cases & fallbacks → Acceptance.**
Flows are reviewed in order; later flows may send changes back to earlier ones (see §B12).

### F0 — Install and first run
- **Trigger:** extension installed / updated.
- **Steps:** on install open a local welcome page (no external URL) with the usage notice (B1), a
  3-step how-to, and the opt-in question for app-list updates (F15; no answer = off). The
  question names the host the update comes from, so it is asked only by a version that has an
  update address; without one there is nothing to opt in to and the setting stays off (R221, R328). Default
  settings apply until changed; the bundled app list is stored, and any IndexedDB upgrade runs,
  the first time the panel opens (R174).
- **Edge cases:** update with a new IndexedDB schema → run versioned migration; on failure keep old
  data read-only and show "Data upgrade failed — export your history" (never delete). An older
  Store Scan finds data from a newer version → "This data was made by a newer Store Scan (version
  X). Install that version or newer." No jobs start; nothing is deleted (R183).
- **Acceptance:** fresh install makes zero network requests.

### F1 — Connect to the current tab
- **Trigger:** user clicks the toolbar icon, presses the shortcut, or right-clicks the page →
  "Scan with Store Scan". (All three grant activeTab; nothing inside the panel can.)
- **Preconditions:** Chrome 142+ (`minimum_chrome_version`; R170 — gives built-in Ed25519
  signatures for F15 and the side panel's open/close events).
- **Steps:**
  1. Service worker `action.onClicked` → `sidePanel.open({tabId})`; panel binds to tab id + origin.
  2. Classify page state S0–S6 (B5), **probe first, network second**:
     a. Inject the MAIN-world probe (F2 step 1). If Chrome refuses → S0 or S1 from the error (B5).
     b. Probe finds no Shopify signal → S2, with **no request to the site**. Probe finds the
        store's password page (B5) → S5, also with **no request**; nothing is kept for the next
        page, which is read afresh (R246).
     c. Probe finds any other Shopify signal → one `/meta.json` call decides S3 / S4 / S5 / S6. The
        answer is kept for that site while the panel is open (up to 20 sites), so moving around
        a store doesn't ask it again (P4); a click on the icon, "Scan anyway" or "Try again" asks
        afresh, and a check that couldn't be made (offline, failed) is never kept (R229).
        Offline → checked again by itself when Chrome is back online (R232).
  3. Show the matching panel view.
  4. Panel listens to `tabs.onActivated` / `tabs.onUpdated`: same-origin navigation keeps the
     session; another origin or another tab without a grant → S1 "Click the icon to connect".
     (We don't request the `tabs` permission, so we can't read other tabs' URLs — by design.)
- **Edge cases & fallbacks:**
  | Case | Behaviour |
  |---|---|
  | Page still loading | Show "Waiting for page…" and retry the probe when the tab reports complete (ShopScan pattern); the status is also checked again every second, in case Chrome's event was missed (R228). Timeout 20 s → offer "Scan anyway". |
  | Icon clicked in the first moments of a page load | Chrome drops access granted just as a page commits (measured 2026-12-11: a click about 100 ms after the page appeared lost it; one 1 s later kept it for 21 s while the page still loaded). The panel shows "Waiting for page…", then S1 once loaded: the user clicks again (R228). |
  | User switches to another tab while a job runs | Job continues (it fetches by URL, not by tab) unless the job needs the tab (F10 live scan, F12 screenshots) → pause with message. |
  | User navigates to another store in the same tab | Access lost (other origin) → keep the old store's data, show "Click the icon to scan this store". |
  | Tab goes to another site or closes while a job on the store runs | The access from the click ends once no tab is still on the store and the store has no lasting access. Requests any page may make (`products.json`, `collections.json`) go on; a step that needs the click's access (the currency check `/cart.js`, page HTML), or any request that fails in that state, pauses the job — "Store Scan lost access to <store> when the tab left it." Resume after clicking the icon on the store again, or give lasting access to that one store (F11 rules: exact site, removed after the job unless remembered). (R182, R256; DESIGN D56) |
  | Multiple windows | One panel per window; each bound to its own active tab. |
  | Incognito | Not supported in v1 (manifest `incognito: "not_allowed"`) — avoids mixing private browsing into local history. |
  | Page is an iframe-heavy app (e.g. store inside a page builder preview) | Probe top frame only in v1; say so. |
- **Acceptance:** for each state S0–S6 the correct view appears within 2 s of a loaded page (goal).

### F2 — Shopify detection and store profile
- **Trigger:** F1's probe found a Shopify store signal (→ S3/S4), unless a special case below
  applies first.
- **Steps:**
  1. **MAIN-world probe (read-only)** returns whatever exists of: `Shopify.shop`, `Shopify.theme`
     {name, id, handle, role, schema_name, schema_version, theme_store_id}, `Shopify.currency`
     {active, rate}, `Shopify.country`, `Shopify.locale`, `Shopify.routes.root`,
     `Shopify.designMode`, `ShopifyAnalytics.meta`. Facts: `schema_name`/`schema_version` are
     official (Shopify changelog, Oct 2024); `theme_store_id` is null for non-Theme-Store themes;
     `routes.root` always ends in `/` and carries the market prefix (e.g. `/en-ca/`). The rest come
     from community typings and `ShopifyAnalytics.meta` is undocumented → every field optional;
     `Shopify.country` is the market country the store applied to this visit: the visitor's own
     on some stores (store matrix: 8 reported `PK`, the requester's country; spikes 8–14: 5), the
     store's own on others (spikes 8–14: 7, e.g. `JP`, `AU`, `GB`) → shown as "Market country for
     this visit", never as the store's location (R205, R215). `Shopify.currency.rate` is a
     string such as `"1.0"` (seen on a live store, 2026-12-11; R227). Shopify's consent API
     (`Shopify.customerPrivacy`, `Shopify.trackingConsent`) counts only by being present: it
     holds visitor tokens, so the probe **never reads inside it** (R226).
     **The page controls these objects, so they are untrusted input.** A site can fake
     `window.Shopify` or plant getters that loop, throw or report what we read. The probe
     therefore reads only the listed fields, copies only strings, numbers and booleans that pass
     type and length checks (strings ≤ 500 characters), wraps every read in try/catch, stops at a
     time budget, never calls a page function, and returns plain data only.
  2. **`/meta.json`** (undocumented; the same 16 keys seen on two large stores, and 16 keys on
     all 25 online stores in the store matrix): `id, name, city,
     province, country, currency, domain, url, myshopify_domain, description, ships_to_countries,
     money_format, published_collections_count, published_products_count,
     shopify_pay_enabled_card_brands, offers_shop_pay_installments`. Every key optional. Fetched
     from the origin root, not under a market prefix.
  3. Merge into a **StoreProfile** with each field's source: **page** (the probe), **meta**
     (`/meta.json`) or **home** (the home page fallback below). Facts about the store come from
     `/meta.json` only: name, domain, store country, base currency and the counts; the
     myshopify domain comes from `/meta.json`, else the page, else the home page. Facts about this
     visit come from the page, else the home page: market country, viewing currency, language,
     market path (`routes.root`) and theme. A value no source gave is left out (R234).
  4. **Revisit:** if this store has a saved profile (history on, F13), show it at once labelled
     "as of <time>", then refresh it. Differences (theme, apps, counts) are handed to change tracking (F13).
     If the refresh gives no profile — the store is password-protected (S5), stops us (S6), or the
     check couldn't finish (e.g. offline) — the saved profile stays on screen, still labelled
     "as of <time>" (R237).
- **Output:** profile card: name, domain + myshopify domain, country, base currency vs viewing
  currency, locale/market, product and collection counts (labelled "store-reported"; a
  product count of exactly 25,001 means "more than 25,000" and is shown that way, R203), theme
  (F3), apps (F4), **oldest product date** (after F5; labelled as exactly that — it is not the
  store's founding date: the earliest creation day among the latest load's products, in the store's own
  time, with how many products that was and whether some are missing, R490).
- **Special cases (not a store, or not the storefront):**
  | Case | How recognised | Behaviour |
  |---|---|---|
  | Shopify admin | Connected origin is `admin.shopify.com`, or a page at `/admin` or under `/admin/` that also shows a Shopify signal — other sites have `/admin` pages too (R224) | "This is the Shopify admin. Open the storefront to scan." No request made. |
  | Theme editor | `Shopify.designMode === true` | "You're in the theme editor. Open the storefront to scan." |
  | Site with an embedded Shopify Buy Button (e.g. WordPress) | Probe sees the Buy Button SDK script — Shopify documents it under `sdks.shopifycdn.com/buy-button/`; not yet seen on a real site (store matrix row 11, R223) — and no storefront `Shopify.shop`. The linked domain comes from a link or an inline script that names it. The SDK alone is not a store signal, so **no `/meta.json` call** is made. | S2 with label "Site with a Shopify Buy Button"; show the linked `*.myshopify.com` domain if the embed names one. Image tools only; no catalog scan of this site. |
- **Edge cases & fallbacks:**
  | Case | Behaviour |
  |---|---|
  | `/meta.json` shows an online store (S3), but the page gave no `Shopify.shop` (its `window.Shopify` is missing, faked or unreadable) | Read the store's home page once, under the viewing prefix (DESIGN D66, D67), and take Shopify's object from its inline scripts: only values written as JSON (`Shopify.shop = "…"`, `Shopify.theme = {…}`), never run. Each value it gives is labelled "home page" and fills only what the page lacked. A home page that redirects or can't be read adds nothing. **Not for S4 headless stores:** in the store matrix the home page carried Shopify's object on exactly the stores whose `/meta.json` answered, and on none of the 7 whose `/meta.json` was missing (R233). |
  | Store's requests redirect to another domain (e.g. a separate domain per country) | Our access covers only the current domain, and Chrome hides a redirect's target unless it is followed. Never follow silently: say that the store sends our requests to another address, and ask the user to open the store at the address they want and click the icon there (R173). |
  | Store-written text (name, description, address) | Always displayed as plain text, never as HTML. |
  | `/meta.json` 404 | Profile from probe only; counts "unknown". |
  | Market prefix in URL (`/en-gb/`) | Record `routes.root`, locale, currency; all later fetches use the same prefix so data is consistent. Ajax money is in the buyer's presentment currency (documented); a market prefix and `?currency=` both change `products.json` prices (spike 10). Catalog loads use the prefix, never `?currency=`: F5 step 0's currency check is confirmed for prefixes only (spike 11, R210). The dataset's currency comes only from F5 step 0 — confirmed, or "currency not confirmed" — and never claims more. Whether a catalog load uses the prefix or the store's default is the user's choice (F5). |
  | Viewing currency ≠ base currency | Show three things separately: the store's base currency (`/meta.json`), the user's viewing currency (probe), and the public data currency (F5 step 0, confirmed or not). Exports use only the last. |
  | Store-reported counts disagree with what we load | Never fail on it; report both in the completeness report (P2). |
- **Acceptance:** every displayed value names its source next to it and on hover (hover alone
  fails keyboard and touch users, B8; R235); nothing shown that wasn't returned; a page that fakes or booby-traps `window.Shopify` cannot crash the panel, hang it, or
  run code in it.

### F3 — Theme detection
- **Steps:** from `Shopify.theme`: display name (the merchant's own name for it), reported theme
  (`schema_name`) and version (`schema_version`), Theme Store id, role. Look up the Theme Store id
  in **our theme list** (part of the fingerprint DB, F15) → official name, developer, Theme Store
  URL, latest known version, and the date we last checked that entry (`checkedAt`).
- **Our theme list:** Shopify publishes no list of Theme Store ids, so we build and maintain it
  ourselves (from matrix stores and Theme Store pages). An entry is added only when its id was
  seen on a store next to its `schema_name`, and its official name, developer and latest version
  were read from its Theme Store page, with that date as `checkedAt`. The first list ships in M1
  with themes only; apps follow in M3 (R219). Until an id is in the list, show the reported name
  and "Theme Store id <id>, not in our theme list yet", with no link (R239). The first list holds
  the three ids the store matrix saw — Dawn 887, Modular 849 and Horizon 2481 — read on their
  Theme Store pages on 2026-12-14 (`docs/MATRIX.md`, R243).
- **Labels (the wording is part of the requirement):**
  | Situation | Label |
  |---|---|
  | Always, when `schema_name` exists | "Reports itself as <schema_name> <schema_version>". Never "is <name>": a heavily customised theme keeps its base name. |
  | No `schema_name`, only the merchant's name | "Theme named '<merchant's name>'" (R239) |
  | Theme Store id found in our list | "Theme Store theme: <official name> by <developer>" + link "Theme Store page" (a new tab, no referrer). The label names our list as its source, with the day we checked the entry (R241). |
  | Theme Store id not in our list | "Theme Store id <id>, not in our theme list yet": no name, no link (R239) |
  | Merchant's name ≠ `schema_name`, and that `schema_name` is one an entry in our list was seen with (exact match) | "Renamed copy: '<merchant's name>'". Not for a `schema_name` our list doesn't hold: that may be a theme built for the store itself, so a different merchant's name there doesn't show a copy (R245) |
  | No Theme Store id (`theme_store_id` is null; a missing field claims nothing, R239) | "Installed outside the Theme Store". Neutral on purpose: we never suggest a theme is unlicensed. |
  | No Theme Store id and no `schema_name` | "Custom theme (publishes no theme information)", in place of "Installed outside the Theme Store" (R239) |
  | `role` is anything other than `main` | "Not the live theme (role: <role>)" for `unpublished`, `development` and `demo`; "Not the live theme" for any other role — `archived`, `locked` (Shopify's word for an unlicensed theme) or one we don't know — so a label never hints at licensing. Covers preview links and Shopify CLI development themes. Role names from Shopify's `ThemeRole` list (R218). |
  | Every theme result | Footnote "Theme served to this browser" — theme A/B testing apps can show different visitors different themes. |
  | Headless (S4) | "Headless — no Online Store theme", shown by the view itself, even when the page gives no value for a profile card; a card on that view shows no theme lines and no footnote (R242) |
- **Update available:** "Update available: vX → vY" only when our entry's `checkedAt` is within the
  last 60 days, counted from the start of that day (UTC), and both versions are dotted numbers with
  X older than Y; otherwise say nothing about updates (R240).
- **Edge cases:** old themes missing schema fields → show what exists.
- **Acceptance:** never claims an official name or link without a match in our list; never states
  more than "reports itself as".

### F4 — App and technology detection (local engine)
- **Runs on:** Shopify stores only (S3, S4). Not on other sites in v1.
- **What we can and can't see (always shown with the results):** "Only apps that add code to the
  storefront can be detected." Back-office apps (inventory, accounting, server-side email, Shopify
  Flow…) leave no trace on the storefront, so the result is never presented as the store's full
  app list.
- **Signals collected (all local):**
  1. Script/link URLs on the live page (`src`, `href`).
  1b. The browser's list of resources the page has loaded (Resource Timing). It keeps scripts
     that were loaded and then removed from the page, which a DOM snapshot misses.
  2. Theme app extension assets: `cdn.shopify.com/extensions/<uuid>/<handle-or-version>/assets/<file>`
     (community-reported). The uuid is new for **every uploaded version** (Shopify staff,
     2025-08-26), and the middle segment is usually the extension's handle and a number, sometimes
     only a version or a name its developer chose → match on the **handle without its number**, or
     on a **file name**, never on the uuid (R319). Shopify now also serves assets from the store's own
     `/cdn/…` path; whether extensions use it is unknown → match both forms.
  3. Inline ScriptTag loader list: `asyncLoad` / `var urls=[…]` injected via `content_for_header`
     (URLs carry `?shop=`). It can still list **uninstalled** apps → an asyncLoad-only match is
     "Medium — may be leftover".
  4. Page globals: the MAIN-world probe checks whether known names **exist** (`name in window`).
     It never reads their values — page objects are untrusted (same rule as F2, R22).
  5. DOM markers (selectors, meta tags, custom elements).
  6. Shopify's sandboxed pixel frames (Customer events / Web Pixels): apps' tracking pixels run in
     sandboxed iframes, invisible to signals 1–5. We read their addresses and list them as
     "App pixel" evidence: `/web-pixels@<hash>/` on the store's own host, with `web-pixel-<id>` for
     an app's, `custom/web-pixel-<id>` for one the merchant wrote, and `web-pixel-shopify-…` for
     Shopify's own, which isn't listed (R325). An id doesn't say which app it is, so a pixel always
     stands under "Unrecognised", as "App pixel" or "Custom pixel", once per id, and the panel says
     why. Its address is shown without what follows the id: that repeats the page the user is on
     (R337).
  7. Static HTML of up to 3 other pages (home if not already open, one product page, one
     collection page) — apps often load only on product pages. The product and collection URLs
     come from links on the current page, then from the pages already read, else from the sitemap
     (its first product), so **app detection never waits for a catalog load** (F5). A collection no
     link leads to is `/collections/all`, which every online store has; on a headless store none is
     guessed (R339).
     They are read **only when the user presses "Look at other pages too"** (R338): opening the
     panel on a store asks it for nothing but `/meta.json`, and "Scan again" reads the open page
     only. The button's line says what it asks the store for. Pages are read one at a time and kept,
     per store and market prefix, while the panel is open: another page of the store shows what was
     read (P4), and pressing again asks only for what is missing. A store that answers with a
     password page, a challenge, a block or a long wait isn't asked for the rest. The panel names each page read and, for one that wasn't, the reason (P2); evidence
     seen on another page says which (R340). These fetches use the polite limiter (F5) and the prefix of the
     page the user is viewing (`Shopify.routes.root`): stores redirect other markets' pages to the
     visitor's own (spikes 8–14: 6 of 12 product pages; none under the visitor's own prefix, one
     store tried `[confirm in M3]`). A page that still redirects is listed as not read, never
     followed (R216). Static HTML can't show
     page globals, so signal 4 runs on the live page only.
- **Timing:** first pass when the panel connects; an automatic **second pass after 10 s** (apps
  that load late: on idle, scroll or click); a manual **"Scan again"** button any time.
- **Matching:** fingerprint DB entries {app name, category, maker, Shopify App Store URL, patterns
  per signal type}. Confidence: **High** (≥2 signal types), **Medium** (1 strong signal: an address
  or an app extension file), **Low** (1 weak: only a global name or a DOM marker, which a removed
  app can leave behind). A script on the page and the same script in Shopify's `asyncLoad` list are
  one signal, not two: Shopify loads whatever is listed, removed apps included (R320). Each detected
  app shows its evidence ("Script or file: static.klaviyo.com/…") — not "loaded", since a consent
  tool can hold a script back while it is on the page (R321).
- **An entry in our list** rests on facts read at their source — the app's Shopify App Store page and
  the maker's own documentation — with the day they were read. An address may also rest on the
  maker's own script file, or on a live store that loads it from the maker's own domain or from an
  app extension with the app's name (R335). An app with a fact we couldn't read stays out: its files
  still show under "Unrecognised", which is true, where a guess might not be (R322). A maker's
  general library is listed as that library, never as the maker's Shopify app.
- **Shopify's own apps** (e.g. Shopify Inbox, Shopify Forms, Search & Discovery) are labelled
  "by Shopify" so they are not read as third-party apps.
- **Also detected:** tracking pixels (Meta, TikTok, GA4, Pinterest…), page builders, review apps,
  currency converters, chat widgets.
- **Unknown:** unmatched theme app extension handles, pixel frames and third-party script domains
  are listed as "Unrecognised" with evidence. The user can **export them to a file** and send it
  to us to grow the DB. Nothing is ever sent automatically (P3).
  - **What the file holds** (R345): each extension and script host with one address and
    the kind of page that showed it, the app list's version, Store Scan's version and the time.
    Pixels are only counted: their numbers belong to the store and name no app (R325).
  - **What it doesn't hold:** the store's hosts and its name, wherever an address or a handle has them,
    nor the page's address. The name is taken from the hosts and from what the store calls itself, in
    every way an app writes it: joined, with a hyphen, a line or a space between, or without accents. A
    name of six letters or more goes even inside a longer word, and each word of it wherever it stands
    alone (R484). An address may still tell something about the store
    that we can't recognise, so the panel says to look through the file before sending it.
- **Headless stores (S4):** headless storefronts don't use theme app extensions, so results are
  labelled "Limited: headless store".
- **Edge cases:** consent banners hold back scripts → we **never accept a banner for the user**;
  show "Some apps may load only after you accept cookies" and rescan after they do; apps removed but
  leftover code → Low confidence; huge pages → cap scanned resources at 2,000 and say so; patterns in
  the DB are plain text compared piece by piece, never regular expressions, so none can hang the
  panel (R323); a page that can't be read again → the earlier result stays, with its time.
- **Change tracking:** each result is saved with its confidence and evidence. F13 reports "app
  added / removed" only for High and Medium matches, so weak matches never raise false alerts.
  The raw signals are saved too, so two visits can be re-matched with the same app list (F15).
  They are kept **page by page**, since pages of one store show different apps: each with its kind,
  how it was read (the open page or another page's HTML), when, and which names it was asked for —
  a later list looks for names this one didn't, and a name never asked for isn't a missing one
  (R342).
  - **Left out:** the store's own files, except app extensions and pixels; the page's address when
    it isn't a home, product or collection page, because an account or order page is the visitor's
    (R344).
- **Seed data for the DB:** `feracommerce/shopify_app_detector` (Apache-2.0, ~300 apps) — usable
  with attribution. Wappalyzer forks (`enthec/webappanalyzer`, `HTTPArchive/wappalyzer`) are
  **GPL-3.0** → learn from their approach, do not copy their data (or the extension becomes GPL).
- **On screen (R476):** each app shows its name, maker, category and confidence; its evidence is one press
  away, on a line that says how much there is.
- **Acceptance:** zero network calls to any app-lookup server; every result has evidence; the
  "storefront apps only" notice is always visible with the results; app detection completes on a
  store where the catalog was never loaded.

### F5 — Catalog load (all products)
- **Primary path:** `/products.json?limit=250&page=N` (+ market prefix pinned from F2), sent
  **without cookies** (P9).
- **Market / language prefix choice:** if the user is viewing under a prefix (e.g. `/fr/`,
  `/en-gb/`), the Load dialog offers **"As you're viewing (/fr/)"** (default) or **"Store
  default (root)"**, and recommends the root for migrations (F6). The choice is pinned for the
  whole job and labelled on the dataset (P8).
- **Known facts (research 2026-12-10):**
  | Fact | Source / confidence |
  |---|---|
  | `limit` max 250 (default 30) | community, widely reported |
  | Storefront pagination stops at 25,000 objects → **page cap 100** at limit 250 | shopify.dev (Liquid paginate); matches ShopScan |
  | Product fields: id, title, handle, body_html, published/created/updated_at, vendor, product_type, tags, variants, images, options | observed live |
  | Variant fields: id, title, option1-3, sku, requires_shipping, taxable, featured_image, **available**, price, grams, compare_at_price, position | observed live |
  | **Missing:** barcode, inventory quantity; image **alt** appears only in a variant's `featured_image` | observed live |
  | Prices are decimal strings (`"64.80"`); a zero-decimal currency has no decimal part (`"1500"` in JPY) | observed live; JPY in the store matrix (R207) |
  | **Variants cut at 250 per product, with no flag** (products can have up to 2,048) | shopify.dev Ajax docs |
  | No hard rate limit for Ajax, but bot protection applies; since May 2026 unsigned bots get stricter limits, **430** for suspected abuse; unsigned server requests got **429, Retry-After: 60** on 3 big stores | shopify.dev changelog + observed |
  | From the panel at 2–4 parallel requests, with or without cookies: 100 pages of 250 in 24 s, all 200, no 429, 430 or `Retry-After` | spike 8: one large store, one run, one country (R208) |
  0. **Currency check (before page 1).** `products.json` prices carry no currency. Request
     `/cart.js` in the **same request mode** (no cookies, same market prefix) and read its
     `currency` — it matched the `products.json` prices in all 6 cases a product page could
     confirm (spike 11, R211). The dataset is labelled "Public prices in <currency>". If the check
     fails, label
     **"Currency not confirmed"** everywhere (panel, exports, file names). **Never borrow the
     currency from the page the user is viewing** — our requests can get a different market. If
     the user's page shows another currency, say "You're browsing in Y; public prices are in X".
  1. Page 1 first (shows results fast), then remaining pages with **gentle adaptive concurrency**:
     start 2, +1 per 20 successes, max 4 (lower than ShopScan's 4–12, because Shopify's 2026 bot
     rules make bursts risky); on 429 wait `Retry-After` (default 60 s) and halve concurrency; 5xx →
     backoff 1, 2, 4 … 60 s with jitter; max 5 retries per page. **430 → stop at once (S6).**
     **Planning:** the store-reported count (F2) only decides how many pages to request in
     parallel at first. If the last planned page is full, keep going page by page. A reported
     count of 25,001 means "more than 25,000" (R203), and is written so wherever it shows (R499): the
     panel says at the start that the store has more products than `products.json` can list, and that
     the load goes on past them by itself, asking first when that takes many requests (R497).
  2. **Stop rule:** do not trust the store-reported count. Continue until a page returns fewer
     than `limit` items or is empty, or page 100 is reached (→ fallback "page cap"). **A failed
     page** (after its retries) is listed in the report and the next page is tried; two failed
     pages in a row stop the load ("The store stopped serving its product list"), and so does a
     failed first page — nothing is saved then, and the job ends "The store's product list
     couldn't be read" (R259, DESIGN D71).
  2b. **Truncation check:** any product with exactly 250 variants is flagged "variants may be
     cut off" and goes to the variant fallback below, by itself, once the list is read (R496).
  3. **Response check:** every response must be JSON with a `products` array. A **200 OK HTML
     page** is classified: password page → S5, bot-challenge page → S6, anything else → the page
     failed (retried, then reported). It is **never read as "0 products"**. The product list is
     asked for only on an online store (S3); a headless one (S4) has a load of its own (F5-FB). A plain
     refusal (403 without challenge marks) isn't asked again: the load stops, what was saved stays, and
     the other ways are offered (R493). A password page met partway through (a 401, or a
     password page answered) stops the load like a challenge: what was saved stays, the job ends
     with gaps (failed, if nothing was saved), and nothing is retried by itself (R257).
  4. Dedupe by product id (pages shift if the store changes during the scan). Keep the order
     received as **"Store order"** (`fetchIndex`) as well as sorting by id. Store order is newest
     published first, ties by id, highest first (spike 12, R212): a product published again moves
     up.
  5. Save each page to IndexedDB as it arrives, with its `fetchedAt` (P7). Job state: queued →
     running → paused → completed | completed_with_gaps | failed | cancelled.
  6. **Resume window:** a paused scan can resume within 24 h. After that only "Start fresh" is
     offered — old and new pages mixed would describe a store that never existed. The report shows
     the scan's start and finish time. A scan paused by an older Store Scan, whose saved place this
     version no longer reads, ends the same way: only "Start fresh", its pages kept and labelled.
     One paused by a newer Store Scan is left as it is (R252).
  7. **Verify completeness (optional, a few requests):** compare our product handles with the
     product sitemap (`sitemap_products_N.xml`). List "possibly missed: N" and offer to fetch them
     one by one. This catches products skipped when pages shifted mid-scan, which dedupe can't.
     It runs only when the user presses "Check for missed products" under the latest load, and changes no
     product. A second button, "Load the N missed products", reads one `.js` each and adds them to that load,
     last in store order (R501). A product that answers 404 is gone from the store and no longer counts as
     missed; one already in the load under another address counts as neither. A failure leaves it missed, and
     two in a row stop the reading.
     **When it is offered** (R502): for 24 hours after the load ended, as for resuming one (step 6). Not for a
     load read from the sitemap itself, one past 25,000 products in which nothing was missing, an empty one,
     one the store or a changed format stopped, or a headless store's.
     **The same prices** (R503, P8): before anything is added, `/cart.js` must give the load's own currency.
     Otherwise nothing is added, and the panel says so.
     **What "complete" then means** (R504): the check decides. With products possibly missed the load is
     incomplete, though every page was read. With none missed and every sitemap file read, it is complete,
     also when a page had failed. A check that couldn't read every file can only find gaps.
     The report also lists products found through a collection load (F6) but missing from this
     scan: under the same market prefix, with the collections that hold them and when those were read. One
     that only F6 step 4's run saw has no product data (R282), so it shows by its number (R492).
- **Shared limiter:** one polite limiter per host, shared by every request to that host (F2
  `/meta.json` and homepage HTML, F4 static pages, F5 incl. `/cart.js`, F6, F7b, F9, F10). The 2–4 limit holds for the total, however many jobs run.
  Shopify's image CDN is not the store's server and has its own limiter (at most 6 at once, F9).
  These are **hard limits**: settings can only lower them (F14).
- **Enrichment (optional, off by default):** per-product `/products/{handle}.js` adds **barcode**
  (documented field), weight and stock tracking (`inventory_management`). Nothing runs until the
  user starts it from the product list (F7), on the **selected products, or else the products the
  filters show** (R287); a load still in progress can't be enriched. It **fills that load's own
  products** — no new snapshot, and the load keeps its place and report in History (R286, DESIGN
  D78) — and **only where the list left a value blank**: a barcode (`products.json` has none), a
  weight, a stock tracker; an empty barcode isn't one. Its prices are integers in minor units →
  never taken; each is compared with the list's and a difference is reported, the list's price
  kept (R213, R288). Each product records which values came from its `.js` and when. One request
  per product → before starting, show the request count; **above the setting (1,000 products),
  ask first**, before any request, and suggest enriching only filtered or selected products; no
  time is guessed before a request has been timed (R287). Same limiter. Per product: a 404 is
  "no longer in the store" and the run goes on; a handle that now names another product gives
  nothing and is counted; other variants than the list's are counted, with "load it again"; two
  failures in a row stop the run with what it filled kept; a store that stops answering (S6)
  stops it at once (R289). One enrichment of a store at a time, never while its product list is
  loading. The report — read, filled per field, price differs, changed, replaced, not found,
  failed, why it stopped — shows under the load it belongs to.
- **Fallbacks (F5-FB), tried in order and shown to the user:**
  | Problem | Fallback |
  |---|---|
  | products.json 404/401/blocked or refused (403), or headless store (S4) | (a) **Tokenless Storefront GraphQL** at the store's `/api/{version}/graphql.json` — official, cursor paging, barcodes. From the panel it works on online stores, where tags came back without a token too (spike 9; Shopify's documentation says tags need one, so a refused tag field is left blank). On a headless store (S4) it failed on both stores tried (500; a redirect), so there it is tried once and any failure goes to (b) (R209), in the same load (R494). (b) Product URLs from `/sitemap.xml` → `sitemap_products_N.xml` (has `lastmod`), then per-product `.js`. |
  | Page cap reached (> 25,000 products) | By itself, after page 100 (R497): the sitemap first, since it names every product and so tells what is missing; then per-collection products.json (F6) merged by id, or one `.js` each, whichever takes fewer requests; then the rest one by one. Report exactly what is still missing: how many, and the first 20 by handle. |
  | Product with 250 variants (may be truncated) | Storefront GraphQL for that product (cursor paging past 250), by itself after the list; taken only when it repeats the list's own 250 (R496). If unavailable → keep 250, mark "truncated by Shopify" in the panel and in `report.txt` (F8). (`.js` has the same 250 cap, so it does not help.) |
  | Repeated 429 | Pause, keep partial data, show "store is limiting us — resume in N min". If the panel is still open when the wait is over, the job resumes once by itself (R255). |
  | 430 or bot challenge (S6) | Stop immediately, keep partial data, no automatic retry. |
  | Store changes mid-scan | Dedupe + completeness report shows expected vs received; offer "rescan changed pages". |
  | Empty first page, and `/meta.json` reports 0 products or no count | Not an error: "This store publishes no products to its online store." |
  | Empty first page, but `/meta.json` reports products (store matrix: a store reporting 324 returned none, R204) | Not "no products": "The store reports N products, but its product list came back empty. It may not sell to your country." Offer fallbacks (a) and (b) above, under the fallback cost rule. Likely cause: the store doesn't sell to the requester's country — on the store seen, its own `/cart.js` answered in this PC's currency (PKR) (spikes 10–11, R211). |
  | Every page read, but the store's own count is different (store matrix: a store reporting 331 listed 229, 2026-12-15) | Complete — and the panel says why the numbers differ, so "229 of 331" next to "Complete" doesn't read as a contradiction: the store's count may include products it doesn't list to visitors in the user's country (R260). |
  | **Not used on purpose:** `/collections/all.atom` | Reported to expose products the merchant restricted to B2B customers → using it would bypass the merchant's choice. |
  | Not useful for full catalogs | `search/suggest.json` (max 10 results), `recommendations/products.json` (max 10) — used only for single-product lookups. |
- **The market of a Storefront API load** (R489): under a market prefix it asks for the visit's country,
  because there the address alone doesn't change the prices. When the page doesn't say which country it
  is for, the load is one of the store's default market, saved as such, and the panel says so. A country
  is never guessed from the prefix.
- **Running a fallback** (R261): when the product list failed, was refused, or came back empty beside a
  count, the panel offers (a) and (b) side by side, (a) first, each with one line on what it
  costs; the user picks one. Each runs as its own catalog load, with its own snapshot labelled
  with its source, under the same market choice as the Load button. A way whose answer changed
  (DESIGN §6.7) isn't offered again until the panel reopens.
  - **(a)'s currency and order** (R262): the API's prices carry their own currency code, so (a)
    asks for no `/cart.js` — its currency is that of its first priced answer, and a product
    priced in another currency is left out and counted, so one dataset never mixes currencies.
    Its products come in id order, not the store's own order, and the panel says so. Its prices
    are written with two decimals, only ever adding zeros (`"1500.0"` → `"1500.00"`, the same
    amount), as (b)'s are, and the panel says so (R268).
  - **(a)'s image links and weights** (R267, R269): the API links a variant without an image of
    its own to the product's first image — Shopify's documented fallback — and gives no way to
    tell that from a real link, so (a) leaves every link to the first image blank (P1, DESIGN
    D73); a shopper sees that image either way. A weight in pounds, ounces or part grams is left
    blank, since Shopify's rounding to whole grams isn't published; the report counts these
    weights on their own line.
  - **Failures** (R265): (a) stops at its first page that still fails after its retries — a
    cursor can't skip a page; a failed first page ends the job with nothing saved ("Shopify's
    Storefront API gave no product list for this store"). (b) goes past a product whose `.js`
    answers 404 (gone since the sitemap was written) — it is counted, not a reason to stop; two
    other failures in a row stop the load (as step 2, DESIGN D72), and with nothing saved yet the
    job fails. A sitemap that can't be read ends (b) with nothing saved.
- **A headless store's load** (R494): the Products tab has one button for both ways. The API is asked once,
  at the store's own address and without a market; if it fails or lists nothing, the same load goes on with
  the sitemap. A headless store may name its products there and still give no data for them: when the
  first three products all fail, the load stops, and the panel says that neither way gave the products'
  details. Loading collections, best-selling order (F7b) and enrichment aren't offered there: each needs
  addresses that these stores don't have.
- **Variants past 250** (R496): once the list is read, each product listed with exactly 250 variants is
  asked for at the Storefront API, to its last page. The variants the list lacks are added **only when the
  API repeats every variant the list gave**: same currency, same prices, same option values. Otherwise they
  would be another market's, or the product has changed; then the 250 stay, marked. The API is asked for
  the visit's market under a market prefix; at the root for the store's default market, then for the
  visit's country. Each product records how many variants came from the API, and when (P8). Two
  products failing in a row, or a refusal, leave the rest as listed. It works the same for a
  collection's load (F6). A product with exactly 250 loses its mark.
- **Products past 25,000** (R497): the sitemap's product files and the collection list are read to learn
  what is missing. The collections' lists are then read only when that takes fewer requests than one per
  missing product, and only until nothing is missing. When the sitemap can't be read, the collections are
  read anyway, and the panel says that nobody can say what is missing. A product whose `.js`
  answers 404 stays counted as missing, since the sitemap still names it. Products read this way come after the first 25,000 in store
  order, since nobody knows their place there.
- **Fallback cost rule:** any fallback that needs more than 50 requests shows its estimated
  request count and time first, and runs only if the user agrees. The primary path never asks:
  `/cart.js` and at most 100 `products.json` pages, started by the user's own Load click (R258).
  **How it asks** (R263): the job pauses, "Waiting for your OK before it makes more requests",
  with the estimate; Continue resumes it. (a)'s estimate comes from its first page's cost and the
  store's count and errs high; with no count, it always asks. (b) asks before reading its
  product files if they would pass 50, and again with the exact number of products once the
  files are read — an OK covers only what it showed. The steps a load adds after its own list
  (products past 25,000: finding out what is missing, then reading them; variants past 250) are each
  counted from zero and asked about by themselves. Cancel at such a question keeps everything loaded so
  far (R498). So are the check for missed products, by the sitemap's files, and the reading of those it
  found, by their number (R505).
- **One converter per source:** `products.json`, `.js`, Storefront GraphQL and the sitemap return
  different shapes — prices as decimal strings / integer minor units / amount + currency code;
  images as objects / plain URLs; ids as numbers / `gid://shopify/Product/…`. Each source has its
  own converter into the single model (B10), and every product records its `source`. Money is
  stored as exact decimal strings. A `.js` integer price is 100 × the `products.json` price in
  every currency, JPY included (spike 13), so its converter divides by 100 exactly. Where a
  product has both, a `.js` price that doesn't match goes to the report and the `products.json`
  price stays (R213).
- **Output:** Catalog {products, variants, images, options, tags, vendor, type, created and
  published dates, updated date only from a source that gives a real one (`products.json`'s
  `updated_at` is the time of the response, spike 12, R212), availability per variant, prices + compare-at, source per product, store order,
  currency + whether it was confirmed, request mode (public, no cookies), scan start and finish
  time}.
- **Acceptance:** for a store of N published products the report states "N of N" or lists exactly
  which pages/products failed and why. UI stays responsive at 25,000 products. Prices are never
  labelled with a currency that wasn't confirmed for the same request mode. A password or
  challenge page never produces "0 products". A fallback's report also counts the products that
  couldn't be read, those left out for another currency and those whose variants couldn't all be
  read, and (b) gives the number the sitemap lists and how many of its product files couldn't be
  read (R318); the load is complete only when all of these but the listed number are zero. A product too large for the Storefront API even alone stops (a) there, and
  says so (R264). A load that went past 25,000 is complete only when no product the sitemap names is missing,
  and every product file of the sitemap was read; the report also says how many products came from the
  collections and how many one by one (R497), and for how many the variants past 250 were read (R496).
  After a check for missed products (step 7) the report also gives how many are possibly missed, the first 20
  by name, how many were added, and how many are gone from the store; whether every product is there is then the check's
  answer (R504).

### F6 — Collections and collection membership
- **Request rules:** the same as F5 — no cookies (P9), the shared per-host limiter, the response
  check (200 OK HTML → S5/S6, never "empty"), the 24 h resume window, and the 50-request consent
  rule for work across many collections (step 4). One collection's load is read like F5's own
  product list, which doesn't ask first (R273).
- **Steps:**
  1. `/collections.json?limit=250&page=N` until a short page → collection list. Each collection's
     `products_count` is **store-reported: a hint only** (as R48); differences from what we load are
     reported, never trusted.
  2. For a chosen collection: `/collections/{handle}/products.json` paged. The order received is
     kept as **"Collection order"** (often the merchant's hand-picked featured order) and offered
     as a sort inside that collection.
  3. **A snapshot of its own** (DESIGN D74, R271): a collection load saves that collection's
     products in collection order as a collection snapshot, compared only with the same collection
     (F13). It never changes a catalog snapshot: a partial set added to a full catalog would make
     its "complete" untrue. The products are read with F5's converter, and a product whose content
     matches one already saved is stored once (F13). Loading one collection does **not** require
     a full catalog load first. A product found through a collection but missing from a completed
     catalog scan is reported by F5 step 7.
  4. **Product → collections map** only when a feature needs it (export by collection, "Collection"
     CSV column, collection filter), started by the user. It costs one request per 250 products in
     **every** collection (a store with 300 collections → 300+ requests), so the cost estimate and
     consent rule apply. The run reads the collection list again, then each collection's products,
     and saves **only which products each collection holds, in collection order** (R282, DESIGN
     D77): no product data, so it asks for no `/cart.js` and never pauses for the tab. What it
     feeds works over the loaded catalog (F7's collection filter and "Collection order"); a product
     a collection lists that isn't in that catalog is counted and reported, never shown without
     its data. A collection that answers 404 is "not published", not a gap; one that can't be read
     to its end is a gap, named in the report.
- **Collections export (CSV / JSON):** handle, title, description (plain text), image URL,
  product count (store-reported), products loaded, and how the collection was found. Needed for
  migrations; not part of Shopify's product CSV. It writes the whole latest list, one row per
  collection in the store's order (F8 format 4). The JSON also has the id, the image's alt text and
  the published date.
  - **"Products loaded"** is what Store Scan really read of a collection, in its own load (step 2)
    or in the latest product → collections run (step 4), under the list's own market prefix. A
    reading of every page beats one with pages missing; otherwise the latest counts. The file says
    beside it whether that was every product and when. A collection never loaded is **blank, not 0**
    (R309).
  - **The report** names each collection whose store count differs from a full reading, and each not
    read in full (R310).
  - The dialog and the report say that the file can't tell which collections are automated, and that
    Shopify can't import it (R312).
- **Migration warnings (shown in the export dialog):**
  - **Automated (smart) collections can't be copied.** Their rules aren't public, and Shopify's
    CSV import creates **manual** collections — a migrated "Sale" collection would stop updating
    itself.
  - **"Collection" CSV column:** it holds one collection per product, and filling it creates
    collections in the target store. **Default: none**, and then the file has no such column. Other
    choices: "first found" = the first in the store's list, or "most specific" = the smallest
    collection by product count, ties broken alphabetically.
    - **It needs step 4's run**, finished, under the products' own market prefix (P8): without one
      the dialog says so and can't export with a rule chosen. A run that didn't read every
      collection in full needs "Export anyway" (R315).
    - **Product count** means the products the run found in it, not the store's own count (a hint
      only). A collection not read to its end takes the larger of the two, so that it isn't chosen
      for what is missing (R314).
    - **In the file:** the last column, headed `Collection` with both sets of names; the
      collection's name exactly as the store gives it, on the product's first row. A product in no
      collection is blank, and a collection without a name is never chosen (R316).
    - **The dialog says what an import does** (Shopify's help page, read 2026-12-22, R313): it
      creates collections that don't exist, without conditions. When it overwrites a product, a name
      here **takes the product out of every other collection it was added to by hand**; a blank
      changes nothing. It refuses the product when the name belongs to certain collections, such as
      one with several product sources.
    - **The report** says when the collections were read and how completely, names each collection
      used with its number of products and each product without one, and names shared by several
      collections, which an import makes into one (R316).
- **Translated stores:** under a language prefix (e.g. `/fr/`), product and collection titles are
  translated and handles never are (spike 14, R214). Every dataset is labelled with its
  language (P8); for migrations we recommend scanning the default-language root, and F8 shows the
  language in the export dialog.
- **Edge cases:** **v1 reads the collection list alone** (DESIGN D75, R275): collections named only
  by a menu link or `sitemap_collections_N.xml` aren't looked for. In the live check (2026-12-15)
  each store's collections sitemap named exactly the collections of its list; this is reopened if
  a store shows a collection only there. A collection whose products answer 404 is "not published
  to the online store", not an error; `all` is Shopify's built-in "every product" collection (= catalog) — a
  listed `all` is labelled so, with the product list named as the complete way to read it, and can
  still be loaded (R274); collection with 0 products; automated
  collections whose membership changes during the scan (report shows scan time).
- **Acceptance:** a collection export's count equals the products loaded for it, and the report
  shows the store-reported count beside it with any gap explained; the "Collection" column is
  empty unless the user chose a rule.

### F7 — Browse, search, filter, sort, product detail
- **States of the list:**
  - Nothing loaded yet → profile + a **"Load catalog"** button showing the request estimate (F5).
  - Loading → the list fills live; every result, filter count and stat carries a banner
    **"Results cover 3,250 of ~12,000 products loaded so far"** until the load finishes. A
    filtered "0 results" during loading never reads as "the store has none".
- **List:** virtualized grid/table. **Thumbnails:** request a small size from Shopify's image CDN
  (size option to confirm in the store matrix; fall back to the original if it fails) and load
  only rows on screen. Images on Shopify's CDN load as images; images on the store's own address
  are read by Store Scan itself, without cookies, while it has access to the store, and shown
  from what it read — Chrome sends the store's cookies to an image loaded there (R284). Any other
  host, or a store image once the access has ended, shows "Preview not available".
- **Definitions (the same everywhere: list, filters, stats, exports):**
  | Term | Definition |
  |---|---|
  | Product price | Lowest variant price, with the range shown ("$20–$45"). |
  | Price filter | Matches if **any** variant is in range. |
  | On sale | A variant with compare-at > price > 0. Compare-at of "0.00", empty, or ≤ price is **not** a sale (messy data). |
  | Discount % | (compare-at − price) / compare-at per variant; a product's discount is its highest variant discount. Shown, filtered and exported as the same whole per cent (R480). |
  | **Available to buy** | Shopify's `available` flag. It is true when stock is tracked and present, **or** the store keeps selling when out of stock, **or** stock isn't tracked. So the label is "Available to buy" — **never "In stock"**. |
  | Currency | Every price, filter and stat shows the data currency, or "currency not confirmed" (F5 step 0). Floating-point numbers are used only for sorting and on-screen stats, never in exports. |
- **Search:** title, handle, vendor, type, tags, SKU — case- and accent-insensitive with Unicode
  normalisation, so Urdu, Arabic and other non-Latin titles match. Invisible format characters
  (e.g. U+2062–U+2064, seen around translated Arabic titles, spike 14) are ignored (R214). Every
  word of the search must match, each in any of these fields; two fields never join to make a
  match. Marks are dropped only after Latin, Greek, Cyrillic, Arabic and Hebrew letters: Japanese
  voicing marks and Indic vowel signs change the word, so they stay (R278).
- **Filters:** collection (R283), vendor, type, tag, available to buy (any variant / none), price range,
  on sale, discount at least N % (what the list shows as N % or more, R480), created/published date range, variants (one / more than one),
  images (none / at least one / more than one) (R281). A date filter uses the day written in the
  store's own timestamp, not the computer's time zone: a product created at 00:30 store time
  counts on that day wherever the user is (R279). The collection filter needs F6 step 4's run: it
  offers the collections of the newest finished run, each with how many loaded products it holds,
  says when that run read them, and counts the products the collections list that aren't loaded
  (R283).
- **Sort:** store order (as received, F5), collection order (offered only while the collection
  filter has a collection chosen, F6 step 4, R283), newest/oldest (created/published), price ↑↓, title, discount %, variant count,
  bestseller rank (offered only once F7b's order was read, R454). A missing value (no date, no
  price, no discount, no place in that order) always sorts last,
  whichever the direction; equal values keep store order; titles sort in the browser's language
  order, ignoring case and accents, with numbers in order ("Product 2" before "Product 10")
  (R280).
- **F7b Bestsellers:** parse product order from `/collections/all?sort_by=best-selling` HTML
  (`var meta = {…}` analytics object — undocumented, ShopScan relies on it). If it's missing,
  fallback: order of product links in that page's HTML. Same request rules as F5 (no cookies,
  shared limiter, response check), under the prefix of the page the user is viewing, like F4's
  pages (R216). **First page only by default**, labelled "Top N by the store's
  best-selling sort — not sales numbers"; more pages on request with an estimate. If both
  methods fail: hide the feature for that store and say why.
  - **Only on a press, one page for each** (R453): Shopify's default robots rules keep crawlers off
    sorted collection pages, so Store Scan never reads several in a row. Each button says what it
    asks for: one request, about as many products as the first page listed. A page that adds nothing
    is the end.
  - **What the user sees** (R454): after the first page the list takes this order, and each product
    says its place in it. Products without a place come last, in store order; how many of the
    products read aren't in the loaded list is counted. A filter keeps each product's place, and an
    export of the products shown keeps the order (R294). The order is kept in memory for that store
    and market while the panel is open, with the time it was read; it is never saved, so it is in no
    history or backup.
  - **When it can't be read** (R455): the panel says when the order came from links, which may be
    less exact; only links in the page's main part count, not those of menus, the cart or
    suggestions. The button goes, with the reason, when the store sends the address elsewhere, has no
    such page, or the page names no product. After a passing fault (offline, busy, blocked, a
    password, no answer) it stays, as "Try again", and what was read before stays too.
- **Detail view:** gallery, variants table (options, price, compare-at, SKU, barcode once F5's
  enrichment found one, available to buy), and when the product's `.js` was read (R286); tags. **Description:** plain text by default. A "Formatted" toggle shows sanitized HTML in a
  sandboxed frame (no scripts), with images **only from Shopify's image CDN and the store's own
  domain**; any other image (e.g. a tracking pixel in the description) is blocked and marked
  "external image blocked". The store's own images are read by Store Scan, without cookies, and
  put into the frame, which itself loads only from Shopify's CDN; links in it don't open, and a
  style naming an address is dropped (R285).
- **Selection:** checkboxes + "select all filtered" → feeds F8/F9. Kept by product id, so it
  survives filter changes **and rescans**; products no longer in the store drop out with a notice.
  In v1 it is kept in memory for each store while the panel is open, together with the list's
  search, filters, sort and open product, so switching to another tab and back keeps both;
  closing the panel clears them (R277).
- **Stats panel:** product count, product price min/median/max (median of each product's lowest
  price, labelled so), on-sale share, vendors/types/tags top 10, **"Products created per month
  (store's records)"** — not launches: a bulk import at store setup shows as one big spike —, and
  the share of products not available to buy.
  - **Of which products** (R451): of those the list shows, so filters and search narrow the numbers
    too; it says so ("Of the 120 products shown, out of 1,400 loaded"), and also when the load is
    still running or has gaps. It is folded, and worked out only while it is open.
  - **Prices** (R451): each product counts once, at its lowest variant price, also for the lowest and
    the highest. Both are the store's own text; only a median between two prices is worked out.
    Products without a price, and those the store doesn't give an availability for, are counted
    apart. A share under 1 % or over 99 % is written so, never as 0 % or 100 %.
  - **Months** (R452): by the day in the store's own timestamp (R279), drawn as columns from the first
    month with a product to the last, the empty ones too. The tallest month is named in words, and a
    table gives every month. Products without a date, or with one outside 2000–2099, are counted
    apart.
- **Selection:** a product leaves it only when a load with nothing missing no longer has it, and the panel
  says how many did. After a load with gaps they stay selected, and the panel says how many weren't
  among those loaded (R481).
- **Acceptance:** filters combine (AND); counts update within 100 ms (B8); selection survives
  filter changes and rescans; no screen says "in stock"; no price appears without its currency
  label; the partial-results banner shows whenever loading is unfinished.

### F8 — Export
- **Scopes:** all / filtered / selected / collection. All and selected keep the store's order;
  filtered keeps the order the list shows (R294).
- **Formats:**
  1. **Shopify import CSV** — the older (legacy) headers by default, which Shopify's admin still
     writes, current headers as an option (R304); one row per variant, extra rows per additional image; Option1 "Title"/"Default Title" for
     single-variant products; exactly one barcode column (Shopify fails a file with both `Barcode`
     and `Barcodes` — from upload tool's column notes). UTF-8, LF line endings, no BOM.
     **Source of truth for headers and value formats:** Shopify's docs table, its 61-column sample
     template and the legacy names disagree (e.g. "Barcodes" vs "Variant Barcodes"). So we
     **export a real CSV from aansa-dev and lock both the headers and the value formats to it**
     (true/false spelling, weight values, status values, option and tag separators), cross-checked
     with upload tool `columns.ts`. **Locked since 2026-12-22** (R304) to the export of all products
     the user made from Shopify's admin. Left out: that store's own metafield and market columns, and
     columns nothing public fills and that weren't planned (linked options, unit price, packed size).
     Two spellings differ on purpose (R306): SKUs and barcodes have no apostrophe, weights are whole
     grams. The optional "Collection" column (F6) is added last: Shopify imports it but never
     exports it, so the real export doesn't have it (R316).
     **Rows:** what describes the product (title, description, vendor, type, tags, published, option
     names, status) is on its first row only, as in Shopify's template (R299). Inventory policy is
     `deny` and fulfilment service `manual` on every variant row (R298). Weight and its unit are
     blank when the weight isn't known.
     **Row order:** one product's rows are always together and in Shopify's order — variant n and
     image n share row n; when there are more images than variants, the rest are rows of their own
     (R305). Never re-sorted (Shopify separates image rows
     from their product if a file is sorted).
  2. **Analysis CSV** (one row per variant, flat, Excel-friendly, UTF-8 BOM, formula-injection-safe).
     Its columns use **F7's definitions**, so the file agrees with the screen: product handle,
     title, variant options, SKU, barcode, price, compare-at, **currency** (or "not confirmed"),
     on sale, discount %, **available to buy**, weight in grams, vendor, type, tags,
     created/published dates, product `source` (both, when enrichment filled something), scan
     time. What isn't known is blank, never a guess; a product listed without variants still gets
     one row (R293). With the semicolon separator (F14), prices and discount % use a decimal
     comma — text only, never recalculated (R179).
  3. **JSON** (normalized catalog with a metadata header: store, scan times, request mode,
     currency status, language). Every product as Store Scan holds it, with its source, when it
     was read and what enrichment filled.
  4. **Collections list** (CSV / JSON, defined in F6): the analysis CSV's writing rules and separator
     setting. It holds no prices, so its name and its gate leave the currency out: only a list with
     something missing needs "Export anyway" (R311).
  5. XLSX — v1.1.
- **Large exports:** every format is built in a Web Worker, streamed from IndexedDB in chunks,
  never holding the whole catalog in memory (a 25,000-product export can pass 100 MB).
- **Export dialog always shows:** data currency (confirmed or not), data language (locale), scan
  time, and the F6 migration warnings (automated collections; "Collection" column default none).
  Plus, for Shopify-import CSV:
  - **Currency:** "Prices are in X. Shopify imports these numbers unchanged, in your target
    store's own currency." We don't know the target store, so an optional **"Target store
    currency"** field turns this into a real check (match / mismatch).
  - **Matching handles:** "If your target store already has products with these handles,
    Shopify's import replaces them when 'Overwrite products with matching handles' is ticked.
    Run a dry run in `shopify-upload-tool` first" — it shows create / update / blocked per
    product. The dialog also says that such an import **empties what the file leaves blank**: cost,
    SEO, category, tax code and stock tracking, and any barcode, weight or picture alt text that
    wasn't loaded (R300, R308).
  - The migration warnings are shown for this format only: the other files can't be imported (R303).
- **Gate on incomplete data:** if the catalog finished with gaps or the currency isn't confirmed,
  **every format** needs an explicit **"Export anyway"** (R292), and the affected products are
  listed in `report.txt`. So does a "Collection" column filled from collections not all read in full
  (R315).
- **An export that is cancelled or fails** while its one file is being built saves nothing, and
  starts again from the beginning. Asked for products that are no longer saved, it writes the
  rest, ends "completed with gaps" and the report says how many (R295).
- **Defaults that protect the target store:** Status = **draft** (Shopify's own default is
  *active* — we always write the column; "Active" is a setting, F14, and the dialog then warns); "Published on online store" = false; inventory columns
  blank (not public); cost blank; SEO blank — the columns stay in the file (R308); image alt only where products.json exposes it.
- **Shopify limits checked before export (warn, never silently drop):** 15 MB per file → split
  by whole products; 3 options; 250 images; 250 tags; handles letters/numbers/dashes only (flag
  others); image URLs must be public https; **images larger than 5000 × 5000 px flagged**
  (Shopify's import limit; width/height come from products.json). More than 3 options and too large
  images need "Save anyway", as an error does (below, R487).
- **Links back to the source store:** descriptions often link to the source store's pages and
  embed its images. `report.txt` counts and lists every link and image in descriptions that
  points at the source store's domain. Relative links count, since they would mean the target store
  after an import, and so do pictures on Shopify's own CDN (R302). Nothing is rewritten
  automatically (it would change the data).
- **Images stay hosted by the source store:** image URLs in the CSV point at the source store's
  CDN, and Shopify downloads them at import time. If the source removes them first, those images
  fail. `report.txt` says so and suggests downloading them first with F9.
- **Files named** `<domain>_<scope>_<currency or "currency-unconfirmed">_<date>-<time>_partN.csv`
  (`_partN` only when there are several parts), plus a report with the same name ending
  `_report.txt` (R178). Wherever this document says `report.txt`, it means the export's report.
- **`report.txt` contents:** source store and myshopify domain, scan start and finish, request
  mode (public, no cookies), currency, whether confirmed and by what — the store's cart, or the
  Storefront API, which gives it with every price (R488) —, language, product/variant/image
  counts, the store's own count of its products or the collection's, if it gave one, whatever the scope
  (R485; the JSON file's header has it too), completeness gaps (F5), pages that couldn't be read by their
  reason (R486; the panel says it as well), products still missing past 25,000 (R497), products cut off at 250
  variants and those whose further variants were read (R496), skipped fields (and why),
  titles with invisible characters (below), broken and control characters (DESIGN §8.7), links to the source domain, oversized images, all warnings
  shown in the dialog, the user's "Export anyway" choice, extension version.
- **Invisible characters in titles** (U+2060–U+2064; spike 14 saw U+2062–U+2064 around translated
  Arabic titles): written exactly as received, never stripped silently; `report.txt` counts the
  titles that have them (R214).
- **Edge cases:** HTML bodies with quotes/newlines (proper CSV escaping); protocol-relative image
  URLs (`//cdn…`) → `https:`; duplicate handles; empty titles; >3 options impossible but guard;
  variant image mapping via image `variant_ids`; prices kept as strings exactly as returned (no float
  rounding).
- **Validation:** every Shopify CSV passes `shopify-upload-tool` `validate` in tests. **In the
  extension too:** the upload tool's own validator (`packages/core`) runs before download, so the
  user sees the same errors (checked in DESIGN.md D11). When it finds errors, or one handle on two
  products, or a part that is too large or couldn't be checked, or something over a limit of Shopify's
  that would go missing, **nothing is saved until the user chooses "Save anyway"** (R301, R487). Its
  **warnings** hold nothing back: the export's row shows them, folded, and the report lists them.
- **Acceptance:** re-importing an export into a dev store recreates the same titles, handles,
  options, variants, prices and images (verified on a development store we own in M2, R248); an export from incomplete
  data is impossible without "Export anyway"; `report.txt` lists every warning the dialog showed.

### F9 — Product images (from catalog)
- **Scopes:** one product / selection / collection / all — including "the products in this
  export", offered from F8 so images are saved before a migration (the source store may remove
  them before the target store's import fetches them).
- **What is saved:** product images only. The dialog and the report say **"Images only — videos
  and 3D models aren't in the store's public product data."** (The manifest is a table: a sentence
  in it would break the sheet, R349.)
- **Size label:** **"Largest size the store's CDN serves"** — never "original file". products.json
  `src` has no size parameter, but Shopify's CDN may re-encode what the merchant uploaded, so we
  can't promise the uploaded file. For page-scanned Shopify CDN URLs, a size-param/suffix rule —
  exact patterns collected from matrix stores in M0, tested before shipping.
- **File type:** taken from the type the server actually sent (`Content-Type`, checked against the
  file's first bytes), never from the URL — the CDN may send WebP or AVIF for a `.jpg` URL.
- **Before the job starts (one dialog):**
  - Image count, rough total size (from width × height where known) and time estimate; **asks
    before starting above 500 images**.
  - One-line reminder: "Product photos are the store owner's copyright (see the first-run notice)."
  - Host access: if we lack access to an image host, ask once (F11 rule). The dialog says up front
    what refusing means: **"Without access, files download one by one into folders: no ZIP, no
    conversion."** **Shopify's image CDN (`cdn.shopify.com`) needs no prompt:** it lets any
    page read its images (spike 15, R190). Images on the store's own domain (`/cdn/shop/…`) are
    covered by the click's access while it lasts; whether that address also allows reading
    without access is a store-matrix check (B11).
  - **The CDN may convert images:** it picks the format from what the request says it accepts
    (a `.png` address came back as JPEG). Which request returns the file exactly as the merchant
    uploaded it is a store-matrix check (B11); until it's known, "original quality" means the
    largest size the CDN sends, and the file type is still taken from the bytes.
- **Request rules:** no cookies (P9). Shopify's image CDN gets **its own limiter, at most 6 at
  once** (a CDN, not the store's server); images served from the store's own domain share the
  store's 2–4 limiter (F5).
- **Output:** ZIP with a folder per product (`<handle>/…`) or flat. The files keep the store's own
  names (F14); the template `{position}` gives `<handle>/01.jpg …` (R350). **Duplicates** (one image
  used by several products): downloaded **once**, written into every product folder that uses it
  (default, so every folder is complete); "store once" stays as an option for smaller ZIPs, with
  the manifest pointing to the shared file. An image with more copies than a ZIP part holds is
  stored once in any case.
- **Manifest (CSV, optional, on by default):** handle, product title, position, variant options,
  alt (where exposed), original URL, **local file path, status (saved / failed / skipped + reason),
  file type, size in bytes, SHA-256**. Enough to check the download or re-upload from it.
- **Options:** size (largest / max dimension), convert to JPG/PNG/WebP, quality. Naming, conversion
  and ZIP rules are **F11's**, shared with page images (F10): Windows-safe names, transparency
  background, animated images left unconverted, never enlarged, parts below ~2 GB and 10,000 files.
- **Resume:** ZIP parts already finished stay finished (they're downloaded files); only the part in
  progress restarts when the panel reopens (P7). The manifest is written per part. **Pause** saves
  the part as it is first, so nothing already downloaded is lost (R352).
- **When images fail** (R352): one image without an answer is listed as failed. **Five in a row**
  pause the job — "Several images in a row didn't answer" — and Resume asks for them again. A store
  that stops us (S5, S6) ends the job: what is there is saved, and every image not reached is listed
  "the job was stopped before it". Cancelling keeps the ZIPs already saved, with a report. A job
  that saved nothing says so, and still leaves its list and report.
- **Edge cases:** very large job → parts or individual downloads into a subfolder (F11); failed
  images listed in the manifest and the job report, never silently dropped.
- **Acceptance:** a 2,000-image job resumes after the panel is closed without re-downloading
  finished parts; every manifest row has a status; no file name fails to save on Windows; a
  transparent PNG converted to JPG shows the chosen background, not black.

### F10 — Page image scanner (any website)
- **Modes:** (a) Scan page, (b) Pick element (hover outline, click a gallery/section), (c) CSS
  selector (with history), (d) Area (draw a rectangle).
  - **Pick element:** the topmost part under the mouse that may show an image is outlined, so a link
    laid over a picture doesn't hide it. Arrow up takes what is around it, arrow down goes back, also
    while the panel has the keyboard (R381).
  - **Area:** every image at least partly in it (R382).
  - The page's own icons and sharing pictures are listed by "Scan page" only (R382).
  - Until something was chosen and read, the list made before stays; cancelling changes nothing (R383).
- **Sources:** `<img>` (+ `currentSrc`, `srcset`/`<picture>` candidates), CSS backgrounds
  (including `::before`/`::after` and `image-set()`), lazy attributes (`data-src`, `data-srcset`,
  `data-lazy`…), `<video poster>`, inline `<svg>` and sprite `<use>`, open shadow DOM, links to
  image files, favicon/OG/Twitter images.
- **The scan reads the page only — zero network requests.** Requests start only when the user
  saves, or asks to measure sizes.
- **Page data is untrusted (same rule as F2's probe):** only `http(s):`, `data:` and `blob:`
  addresses are accepted, resolved against the page's base URL, length-capped (8 KB for web
  addresses); everything else is ignored. The scan has a **3 s time budget**, works in chunks so
  the page stays responsive, and reports coverage ("scanned 18,000 of 25,000 elements"). More
  than 5,000 images → capped and paged, and said so.
- **One entry per image:** all `srcset` / `<picture>` candidates of one element form **one entry**,
  using the largest (by `w` descriptor, or `x` descriptor × natural size); other sizes kept as
  alternates. CDN size parameters (from tested URL-rule presets) are ignored when matching
  entries across elements; until those presets are there, only Shopify's own (R371). Identical bytes are saved once (F9 rule) — content is compared only at
  save time, never by downloading during the scan.
- **Sizes:** taken from images the page has already loaded (`naturalWidth` × `naturalHeight`), from
  what the page states in `srcset`, and from a drawing's own `width` and `height`.
  Unknown sizes are measured only when the user asks ("Measure sizes: N requests"), from the start of
  the downloaded file. Measuring never asks for access to a site: images on sites Store Scan can't
  read are counted and said (R372). A size filter shows **"size unknown"** items separately — never
  silently hidden.
- **What the list represents:** labelled with the page URL and scan time. A same-origin navigation
  or in-page route change shows **"Page changed — rescan"**; the list is not silently replaced. Another
  place on the same page (`#…`) is no change. Each tab has its own list, kept while the panel is open,
  for the last five tabs scanned (R373).
  Selection is kept across rescans by normalized URL. Images that exist but aren't shown (carousel
  slides, collapsed sections, `display:none`, zero size) are **included and labelled "hidden on
  page"**; "visible" means rendered on the page (not only inside the current viewport).
- **Filters:** format, min width/height (+ "size unknown"), source type, domain, visible / hidden
  on page; select all / visible / none.
- **Auto-scroll to load lazy images (optional):**
  - Never clicks anything (no "load more" buttons).
  - Stops at once on any user wheel, key or mouse press; otherwise after **60 s**, **200 screens**,
    or when the page stops growing for 3 steps — whichever comes first. Stop button always shown.
  - Scrolls the page's inner container when the page scrolls inside one (same detection as F12).
  - Puts the page back at the user's scroll position afterwards, even on error — and if the panel
    closes, through F12's in-page undo list.
  - Needs the tab visible: pauses if the user switches tabs (R7). That time doesn't count.
  - However it ends — by its limits, the user's hand or "Stop scrolling and list the images" — the
    images there by then are listed, with how far it went and why it stopped. "Cancel" lists nothing
    (R384).
  - Offered with "Scan page" and with a selector. Who points or draws scrolls themselves.
  - Before the first run: "Scrolling may make the page load more content or count as activity."
- **Picker and area overlay (ISOLATED world):**
  - A transparent full-page layer catches every pointer event, so the page's links and buttons
    don't react; the element underneath is found with `document.elementsFromPoint`.
  - Built inside a closed shadow root (page styles can't leak in) with DOM APIs only, never HTML
    strings — so it works on pages that restrict HTML injection (Trusted Types).
  - Esc cancels. The overlay is removed on cancel, finish, navigation, disconnect, or panel close.
  - Top frame only in v1 (F1), and the overlay says so when the page has iframes.
- **CSS selector mode:** an invalid selector shows "Not a valid CSS selector", never an error;
  results capped like the scan. Open shadow parts are searched too. The last 50 valid ones are offered
  again, with a button to forget them.
- **URL rules (originals):** regex rules (max 5 active per page), scoped to: this site / listed
  sites / pages matching a CSS selector. Built-in presets (Shopify CDN, WordPress, …) ship only
  after each is tested on real samples from the store matrix (M0 task); **none ships yet** (R386). Preview + test before
  saving. How they work (R385):
  - for saving a page's images only: a store's product images are at their full size already (F9);
  - the rules are tried in the list's order, and the first that changes an address is the one for that
    image. It replaces the first match, whether letters are capitals or not; `$1` is the first group;
  - a site stands for its subdomains too. More than five that fit the page: the first five are used, and
    the others say so;
  - the files keep the names the page gives them (R388).

  Safety:
  - Patterns run in a Web Worker with a **time limit per rule** and a pattern length cap (a
    badly written pattern can't freeze the panel); a rule that times out is switched off with a
    message.
  - A rewritten URL must be `http(s):`; anything else is discarded and the original kept.
  - Hosts of rewritten URLs join the pre-flight host list (F11), so access is asked before the job.
  - Each rule is **tried on one sample image first**; if it fails there, the job uses originals
    without trying the rule on every image (no doubled requests). A rewrite that fails on a single
    image falls back to the original. The manifest and the report say which images that was (R387).
- **Request rules when saving:** no cookies by default (P9). Limiters: the connected Shopify store
  shares F5's limiter; Shopify's image CDN has F9's (max 6); **any other host at most 4 at once**.
  30 s timeout (B7). A file over **100 MB** asks first; without a size header the download stops
  at 100 MB and asks.
- **Images that refuse our request** (401/403: sign-in needed; or hotlink protection that wants the
  site's own page as referrer): listed with the reason — "needs your sign-in to this site" / "site
  blocks downloads from outside its pages". **We never fake headers** (B1). Offered fallback:
  **"Save the way right-click 'Save image as' does"** — Chrome's own downloader, individual files,
  no ZIP or conversion (F11 fallback). It carries the user's `SameSite=None` and `Lax` cookies
  for that site (spike 3, R185), so the offer says: "Chrome will send your cookies for this site,
  as when you right-click and save." It is the ended job's "Let Chrome save them" (F11 "Retry
  failed").
- **SVG safety:** a saved SVG is cleaned — no `<script>`, no `on…` event attributes, no
  `javascript:` links, no external references — because an SVG opened from disk in a browser can
  run scripts. Sprite `<use>` icons are resolved into standalone files. **This holds for every SVG
  saved, a store's product images included** (R374). The file's own `<style>` stays, unless it
  reaches outside the file (R375). A drawing over 5 MB, or one that would draw more than 200,000
  parts, is refused with the reason. An icon keeps the colour the page gives it (R376). Note shown:
  "Colours set by the page's CSS may differ in the saved file." Previews show SVG only as an image, so its code
  never runs.
- **Previews in the panel:** only for images the page itself loaded, and only rows on screen (B8).
  **Never a plain `<img>`:** it would send the user's `SameSite=None` cookies for that site, and
  every cookie once we have access to it (spike 17, R184). A preview loads either with
  `crossorigin="anonymous"` (works when the site allows it, as Shopify's image CDN does) or
  through our own request without cookies (needs access to the site, e.g. the page's own site
  under the click's access). Otherwise the row says "preview not available". For backgrounds, posters
  and icons Chrome only remembers the page's first 250 files, so past those a row can lack its
  preview though the page did load the image (R377).
- **Edge cases:** `data:` images decoded locally, max 20 MB each (larger: "too large to read from
  the page"); `blob:` images are read in the page at save time by our page helper (the page's own
  JavaScript world only as a fallback), max 20 MB each (R175) — that save needs the page still
  open, so they are saved first; one the page let go of, or whose page is gone, is listed "no longer
  available on the page", and the job goes on (R378);
  cross-origin canvas (can't read → "canvas, not saveable"); closed shadow roots and cross-origin
  iframes (not reachable → say so).
- **Acceptance:** scanning makes zero network requests (network-log test); the page's links never
  fire while picking; the overlay never remains after cancel or navigation; auto-scroll restores
  the scroll position; a `srcset` image appears once; a saved SVG contains no script; no image is
  hidden by a size filter just because its size is unknown.

### F11 — Download, convert, name
- **Delivery:** ZIP (default for >1 file) or individual files. One image, used once, is always saved
  as it is (R362).
- **Where files go:**
  - **One folder per job:** `StoreScan/<site>/<YYYY-MM-DD_HHmm>_<scope>/` (site = store domain or
    the page's domain, sanitized), so jobs on the same site never mix.
  - **"Save to a folder you choose" (preferred, if the M0.5 spike passes):** the user picks a folder
    (`showDirectoryPicker`, needs a click). Files and ZIPs are written straight to disk — **no
    in-memory ZIP, no download entry per file**; ZIPs are still split into parts (ZIP rules below)
    so a resume only redoes the part in progress (R181). We never write outside that folder.
    A remembered folder asks Chrome's permission again when needed. A job keeps the folder it
    started with; a second job of the same minute gets a folder ending in `-2` (R365).
  - **Otherwise:** Chrome's Downloads folder via the downloads API (rules below).
- **Naming:** keep original names, or a template. Duplicates within a job get `-2`, `-3`.
  - **Variables per source:** product images (F9) — `{handle}`, `{title}`, `{position}`,
    `{variant}` (option values), `{alt}`, `{index}`, `{original}`; page images (F10) — `{site}`,
    `{page}` (page title), `{alt}`, `{index}`, `{original}`. A variable not available for the
    source is not offered.
  - An **empty field** (e.g. no alt text) falls back to `{index}`; `{alt}`, `{title}` and `{page}`
    are cut to 60 characters.
  - **Original name** = the last part of the URL path, percent-decoded (`%20` → space), query and
    fragment removed; no usable name (e.g. `/image?id=5`) → `image-{index}`.
  - The **extension always comes from the actual file type** (F9 rule), never from the URL.
  - **Every name is made safe for Windows** (the strictest common case):
    - characters `< > : " / \ | ? *` and control characters replaced with `-`;
    - reserved names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, with or without
      an extension) get a `_` suffix; trailing dots and spaces removed;
    - Unicode normalised (NFC) and **kept** — Urdu, Arabic, accented handles are not dropped or
      transliterated;
    - the whole relative path kept under **150 characters** (Windows' classic limit is 260 for
      the full path, and the Downloads folder already uses part of it); long names are shortened
      with a short hash so they stay unique. **Inside a ZIP the limit is 100** (R351): unpacking
      puts the job's folder and the ZIP's own name in front. For single files the 150 are shared
      out: 40 at most for the store, 32 for what is saved, the rest for the image's own path (R366).
- **Conversion rules (F9 and F10):**
  - Image with transparency → JPG: the user picks a background colour (**default white**) and the
    dialog warns that transparency is lost.
  - **Animated** GIF/WebP: saved **unconverted**, with a note — converting would keep only the
    first frame.
  - Resizing **never enlarges** an image; "max dimension" only shrinks.
  - Converted files lose embedded metadata (EXIF, colour profile) — said in the dialog; "no
    conversion" keeps the server's bytes exactly.
  - **Same format and no resize → no re-encode** (no quality loss for nothing).
  - Formats Chrome can't decode (e.g. HEIC, TIFF) and images beyond the browser's canvas limits
    are **saved unconverted, with the reason** in the manifest and the report. The limits (R358):
    40 megapixels, and for WebP 16,383 px a side.
  - **Only made smaller, an image keeps its type** — so a GIF, AVIF, BMP or ICO, which Chrome can't
    write, stays at its own size, with the reason (R356).
  - A photo that its file says to turn is saved the right way up (R357).
  - Default quality for JPG/WebP: **90 %** (a setting, F14); PNG is lossless.
  - SVG → PNG, JPG or WebP: at its own size; an SVG with no size in pixels uses **1024 px wide**, stated
    in the dialog. The longest side chosen only shrinks it, as with any image (R379).
- **ZIP rules:** streamed; a part closes before ~2 GB **or at 10,000 files**, whichever comes
  first, on every route — through the downloads API because of the Blob memory limit, in a chosen
  folder so a resume keeps finished parts (R181). The file limit keeps memory small: the ZIP
  library keeps about 2.5 KB per file until its part closes (spike 16, R199). So a part never
  reaches Zip64's limits (65,535 files or 4 GB); the library still writes Zip64 if one ever did,
  and Windows Explorer opens it (spike 16).
- **Host permission rule:** before a job, compute the set of image hosts; if we lack access, ask
  once with `permissions.request` (must run inside the button's click handler, before any `await`;
  only prompts if warnings change).
  - Ask only for the **exact sites** the job needs (e.g. `https://cdn.shopify.com/*`), **never a
    wildcard** such as "all sites".
  - Chrome keeps a granted permission until it is removed, so **after the job we remove the access
    granted for it** (`permissions.remove`), unless the user ticked **"Remember access to these
    sites"**. Resuming a job later asks again if needed (the Resume click allows it).
  - Settings (F14) lists every site we have access to, each with **Revoke**.
  - **Before asking, the dialog says what refusing means:** "Without access, files download one
    by one into folders: no ZIP, no conversion."
  - **The user may leave those images out** instead: the dialog names the sites and offers both (R364).
  - **If denied → fallback:** individual downloads via the downloads API (no ZIP/conversion), for the
    images on the sites refused; the others go on as asked (R363).
    They need no site access; Chrome's downloader sends the user's `SameSite=None` and `Lax`
    cookies for each site, not `Strict` ones (spike 3, R185), and the dialog says so. The same
    route serves F10's "Save the way right-click 'Save image as' does" for images that refuse our
    request.
- **Where downloads start:** from the panel (blob URL created in the panel) — except full-width
  screenshots (F12): an offscreen document makes their blob URL and the service worker hands it to
  the downloader, because offscreen documents can't call `chrome.downloads` (R195). Filenames: relative paths only, no `..`, our own
  sanitizer (Chrome doesn't document illegal characters), `conflictAction: "uniquify"`.
- **Downloads API rules:**
  - **At most 3 downloads at once**, each tracked to the end with `downloads.onChanged`.
  - The manifest records the **name Chrome actually used** (`uniquify` may make it
    `name (1).jpg`), and Chrome's failure reason in plain words (no disk space, network failed,
    server refused, blocked by Safe Browsing, …). A **"Retry failed"** button: a new job with only
    what is missing, into the same folder, its files named `…_retry` (R367).
  - **A blob URL stays alive until Chrome reports the download complete or interrupted**, then is
    released. Only **one ZIP part** is held in memory at a time. A 1 GB part saves in about 9 s
    (spike 4).
  - **If the panel closes mid-download, Chrome still finishes it** (spike 4, R189): Chrome reads
    the blob when the download starts. On resume, a part Chrome reports complete is kept; an
    interrupted one restarts (F9 rule).
  - **A part that ends `interrupted` is retried once at once** with a fresh blob URL, then
    reported with Chrome's reason (R189). One test run saw every blob download fail at the start
    for no known reason, and later runs didn't repeat it.
- **Only images are saved:** the file's first bytes must be an image format (JPEG, PNG, GIF, WebP,
  AVIF, SVG, BMP, ICO, TIFF, HEIC), and the server's declared type must be an image type or a
  generic binary type — never HTML, JSON or text. SVG must be declared as SVG and read as valid SVG
  (R180). Anything else — e.g. an HTML error page behind a `.jpg` URL — is **not saved** and listed "not an image (server sent text/html)". In the
  downloads-API fallback we can't look before Chrome saves: afterwards Chrome reports the type,
  non-image files are flagged in the report, and the user may choose to delete them. An SVG saved this
  way counts as one: it was never cleaned (R363).
- **Insecure `http://` images:** Chrome doesn't block them from the panel — reading, showing and
  downloading all work (spike 6, R187). They are saved like any other image, and the manifest
  marks each one "fetched over plain http".
- **Disk space:** free space can't be checked in advance (no API for it), so the size estimate says
  so. A full disk **pauses** the job — "Free some space, then Resume" — keeping finished parts.
- **Manifest and report (F9 and F10):** every image job ends with the same report (P2): saved /
  failed / skipped counts with reasons, where the files went, warnings shown. F9's manifest is
  defined in F9. **F10's manifest:** page URL, where on the page the image came from (source type,
  hidden on page), original URL, rewritten URL + rule, local file name, status + reason, type,
  bytes, width × height, SHA-256.
- **Edge cases:** "Ask where to save each file" Chrome setting may still show a dialog per file
  (reported) → detect many-file jobs and prefer one ZIP or the chosen-folder route.

### F12 — Screenshots
- **Modes:** visible part, full page, area, element.
- **Method (no `debugger`):** scroll-and-capture with `captureVisibleTab` (max 2 calls per second,
  works under activeTab), wait for lazy images, stitch in a Worker, PNG or JPG.
- **Capture width (the side panel narrows the page):** the page is laid out at the width left
  beside our panel, so a "desktop" page may show its tablet layout. Every capture states its width
  — "Captured at 1,180 px wide; the side panel narrows the page" — and below **1,280 px** the
  dialog warns and suggests a narrower panel or a wider window.
- **"Capture at full width"** (an option for full page and visible part): the panel closes for
  the capture, so the page is laid out at the window's full width (spike 18, R188). The click's
  access survives the panel closing, in branded Chrome too (a refused frame follows the rule
  under "Speed and interruptions"). **Each part is saved to Downloads as soon as it's complete,**
  without the panel (R195), so this mode can't save to a chosen folder or copy to the clipboard.
  The panel can't reopen itself — Chrome needs a click — so the dialog says first: "The panel
  will close. The screenshot is saved to Downloads; click the Store Scan icon to see it." The
  icon's badge shows progress and then "done", or "!" if there is no picture; the next click opens the
  panel with the result, once (R419). The page is restored as in every mode.
  - **A click on the icon before that ends the picture there** (R415): it opens the panel, and the page
    gets narrower. What there is by then is saved, as for any picture that is ended early.
  - **One at a time,** in all windows together, since there is one icon to show it on. A running job in
    the panel that closes pauses (P7), and the option says so while there is one (R416).
  - **A page that isn't shown any more** is waited for as in every mode, but five minutes at most, and
    then the picture ends with what there is (R417).
- **Scale:** the real pixel scale is **measured from each capture** (image width ÷ page width),
  never assumed — on a 150 % Windows display images come out 1.5× larger. It is recorded with the
  file: in the panel, and in the file itself as its pixels per inch (R394). Option **"1× size"** scales the result down to page pixels. Parts are split by real pixel
  height.
- **Page restore, even if the panel closes:** every change we make to the page (scroll position,
  hidden elements, paused animations, smooth scrolling turned off) goes on an **undo list kept in
  the page itself**. The page-side helper holds a connection to the panel; **if the panel
  disconnects** (closed, crashed, navigated), it restores the page by itself at once. The same
  happens on finish, cancel and error. **Our own overlay is hidden before every frame**, so it
  never appears in a screenshot.
- **Stitching without seams:**
  - Smooth scrolling (`scroll-behavior`) is turned off during the capture; after each scroll we
    read the **actual** position and crop overlaps from it.
  - Inner scroll container: detected and scrolled (same detection as F10 auto-scroll).
  - If the page won't scroll where told (scroll-snap, scrolling scripts), the picture ends with the
    last screen that fits, with a message: for a page that won't scroll at all, its one screen (R400).
  - If the page height changes **above** the part already captured (content loaded in), restart
    once; if it happens again, or a file is saved already, go on where that content is now, finish and
    warn "The page changed while it was taken: there may be seams." (R401)
- **Fixed and sticky elements:** re-checked **every frame** (catches headers that become sticky on
  scroll) and hidden after the first frame by default. Option **"Hide fixed elements in every
  frame"**, including the first, and in the visible part (R403) — removes cookie banners and chat
  bubbles. We never click consent banners (F4 rule).
- **Speed and interruptions:** Chrome allows 2 captures per second, so a time estimate is shown
  ("about 40 s for this page") with progress. A "too many captures" error waits and retries. The
  capture **stops at once on any user scroll, click or key** (page restored). Switching tabs or
  minimising the window pauses it.
- **A frame Chrome refuses for missing access** (the tab went to another site; once in testing,
  for no known reason) is retried once after half a second. A second refusal stops the capture:
  "Chrome ended Store Scan's access to this page. Click the Store Scan icon and capture again."
  Like any stopped capture, it keeps the parts already saved and saves the rest as an incomplete
  last part (R194).
- **Animations:** CSS animations without an end are paused during capture and restored after; those
  that end, and transitions, are waited for (R404).
  The dialog says: "Animations run by scripts and videos can't be paused; parallax effects may
  look different."
- **Element mode:** picked with the F10 picker, which here takes whatever is on top at the pointer
  (R408). An element taller than the screen is scroll-captured and cropped to its box; one that is all
  on the screen is taken as it is, without scrolling. What stays in place and only lies over it is
  hidden from the first screen on (R409). What the page itself hides of it, or what is beside the
  window, isn't in the picture, and the panel says so (R410). **Area mode:** drawn on the visible
  screen; for anything bigger, capture the full page, then crop. What was scrolled out of the window
  while drawing isn't in it, and the panel says so (R410). Both are saved as a file (R411). Top frame
  only (F1).
- **Memory and length:** frames are stitched into parts in a Worker **as they arrive**, and each
  part is saved as soon as it is complete — all frames are never held at once. Length cap **100
  screens** by default (a setting, F14). Part height **16,384 px**, confirmed by spike 19: parts up
  to 32,768 px (126 MP) stitched reliably, headless and in branded Chrome 157 (R193).
- **Privacy:** a screenshot shows whatever is on screen, including the user's own data on signed-in
  pages. It is **saved straight to a file**, not kept in history unless the user chooses, and
  never leaves the browser (P3).
- **Output:** names follow F11's rules — `<site>_<page title>_<date-time>[_partN].png`, all of a
  site's in `StoreScan/<site>/screenshots/` (R393). PNG by
  default; above 20 MB the dialog suggests JPG (at 90 %, whatever the setting for images says, R396).
  Optional **caption strip** above the picture with the page URL and
  capture time (off by default, R395). **Copy to clipboard** for a visible-part capture, always as a PNG.
- **Acceptance:** the page looks exactly as before after finish, cancel, error and panel close;
  every capture states its width and scale; no seam or repeated strip on the matrix sites; our
  overlay never appears in an image; a capture stops on user input.
- **No `debugger` mode, ever, in this extension:** `debugger` cannot be an optional permission, it
  adds "Read and change all your data on all websites" at install, shows a warning bar in every
  window, and lengthens Web Store review. If we later need pixel-perfect captures, that becomes a
  separate companion extension.

### F13 — Local history, snapshots and change tracking
- **History:** saved stores list (local). A setting **"Keep a history of stores I open"** (on by
  default, local only). The user can delete one store with all its data, or all history. History
  can be **exported and imported** as a backup; Settings warns that **uninstalling the extension
  deletes all history**. **Deleting all history** deletes what existed when the user confirmed: a
  running scan or export finishes first, and the panel says it is waiting; paused or queued jobs
  on the deleted data are cancelled (R253). **Deleting one store** works the same way. With a store
  go its jobs that are over, and the diagnostics entries that name it (R422); files already saved to
  the computer stay. The list shows each store's visits and loads, and **one load can be deleted by
  itself** (R423).
- **Backup** (R443–R449): "Save a backup" and "Import a backup" stand in the History section, each with
  its progress and Cancel. No request is made for either.
  - **The file** is one ZIP with every saved store: its visits, with their apps, and its loads, with their
    products and collections, pins included. It never holds settings, jobs, site access, the chosen
    folder or the diagnostics log, nor data that is only kept for a day because history is off (R444). A
    load that is being saved at that moment is left out, and the panel says so. The file has no password:
    the panel says that anyone who has it can read it.
  - **Importing adds and never replaces.** A visit or load that is here already stays as it is, and is
    counted as "here already"; a store known in both keeps its first visit and the newer facts (R445).
    It works with the history setting off too, and what it brings is kept until the user deletes it.
  - **All or nothing** (R446): until the whole file is read nothing of it shows, and Cancel, a full disk,
    a closed panel or a damaged file leaves the history as it was.
  - **The file isn't trusted** (R447): it can have been changed or cut on its way. Every value is checked
    as one from a store is. A product whose data isn't what the backup says it was is left out, and its
    load is marked as incomplete, so that no comparison calls it "no longer public". A visit or load that
    can't be read is left out whole, and so is a collection list with any part missing. The panel counts
    each of these. A file that is no backup, or can't be read to its end, imports nothing.
  - A backup made by a **newer** Store Scan with another file format is refused with that reason (R448).
- **History off:** nothing is added to the stores list and no profile or catalog snapshots are
  kept. Loaded catalog data is **no longer used 24 h after its last use**, and is deleted the next
  time Store Scan opens — long enough to finish, export and resume a job (F5's resume window).
  (There is no background timer, B9, so deletion waits for the panel; from the 24 h mark the data
  is never shown, exported or resumed — R177.)
  - **A use** is (R483): having the products or collections on the screen, a job on them starting or
    ending (an export, images, barcodes), and comparing them. The run that says which collections products are
    in is used together with the products it is shown or exported with.
- **Two kinds of snapshot:**
  - **Profile snapshot** — theme, apps (High/Medium), store-reported counts, currency, locale, the
    **raw app signals** (capped, F4) and the app-list version used. Small; saved **automatically on
    each visit** (if history is on). A **visit** is a fresh store check: an icon click, "Try
    again", or the first check of a store in this panel; moving around a store whose check is
    kept (F1 step 2c) is not a new visit. A visit that finds the same profile as the store's
    newest one adds no snapshot: that snapshot's `lastSeenAt` moves instead, and "as of" shows it
    (R236). **Its apps count too** (R343): when a page shows other High or Medium apps than it did
    on an earlier visit, that snapshot ends where it was last seen before, and this visit starts a
    new one with the same profile. Only the same page is compared, read the same way, with the list
    in use and for the names both were asked for; an app counts as gone
    only if the newer reading was whole, and as added only if the earlier one was: past its second
    look (F4) and not cut short. One snapshot holds at most 10 pages.
    Theme and app changes come from these; before comparing, both visits are re-matched with the
    same app list, so an app-list update never shows as a store change (F15).
  - **What changed between visits** (R435, R436): the theme (another one, another version or another
    name), the apps, the store's own product and collection counts, its name, domain, myshopify.com
    address, country and base currency. What is the visitor's own is left out: market, viewing currency
    and language. So is a theme that was only being previewed. A value a visit didn't get is no change:
    the next visit that has it is held against the last one that had it, and the panel says when that
    was. An app is **newly seen** only if no earlier visit saw it on any page, or one said it was gone;
    it is **no longer seen** only if it is missing from a page that showed it and from every other page
    of that visit.
  - **Catalog snapshot** — saved when a catalog load (F5) finishes, never automatically started
    (it costs requests). A single-collection load (F6) is a **collection snapshot**, compared only
    with the same collection.
  - Each is labelled with scan start and finish, completeness state, market, currency (confirmed or
    not), language, data source and extension version.
- **When two catalog snapshots can be compared:**
  - Different currency → not compared (R8). Different market, language, data source or extension
    version → compared on **the fields both have only**, and the comparison lists what differs.
    Either currency unconfirmed → price changes labelled "currency not confirmed".
  - **Values a source never gives aren't changes** (R270): a field one source leaves blank by
    rule — a variant's position in both fallbacks, a link to the first image in (a) — is not
    compared between snapshots of different sources. Dates are compared as moments in time, not
    as text (the Storefront API writes them in UTC, `products.json` in the store's time zone).
  - **Values enrichment filled aren't changes** (R290): a barcode, weight or stock tracker taken
    from a product's `.js` (F5) is compared only when both snapshots have that product enriched;
    otherwise it is left out, like a value a source never gives.
  - **"No longer public" needs two complete scans.** If either scan finished with gaps, a product
    missing from the newer one shows as **"not seen (scan had gaps)"**, never as gone. The same for
    one missing from the older one, and never "newly public". Between two markets or two sources it
    is **"only in the earlier load"** or "only in the later load": the store can offer another choice
    there (R428).
  - **The market stands for the language** (R432): a prefix decides both, and a load keeps no other
    record of its language.
- **Matching:** products and variants by **id**. A changed handle → **"handle renamed"**, not
  removed + added. A product re-created with the same handle (new id) → shown as no longer public
  + newly public, with the note "same handle".
- **What counts as a change (per variant where it applies):**
  | Change | Rule |
  |---|---|
  | Newly public / No longer public | Product id appears / disappears (complete scans only). Shows created and published dates where known. Wording never says "new" or "removed": we only see the public store, and a product may have been unpublished, archived or restricted to wholesale buyers. |
  | Price / compare-at price | Compared as exact decimal amounts, digit by digit — never floating point; zeros a source adds after the point don't count (`"1500"` = `"1500.00"`, R270). A compare-at price of `"0.00"` is none, as in F7 (R429). |
  | Sale starts / ends | F7 definition of "on sale", per variant. |
  | Not available to buy ↔ available again | F7 definition, per variant. |
  | Images, title, description, tags | Shown as "changed" (no text comparison in v1); a title with its old and new text, tags with those added and gone. Images matched by image id, then by file name, since a store's addresses for one file differ: added, no longer there, replaced (the same id, another file) or in another order (R430). Descriptions only between loads from the same source: each source writes them in its own way (R430). |
  | Variants | Newly listed / no longer listed, by id. Not told for a product whose variants past 250 weren't read; the comparison counts those (R429). |
  | Vendor, type, options, published date, a variant's name, SKU, barcode, weight, stock tracker, picture, "needs shipping" and "taxed", the variants' order | "Other details", each with its old and new value (R429). |
  | Collections | Two collection lists: newly / no longer public, as for products; handle, title, description, image, published date, and the store's own product count (R437). Which products came in or went out, only if both snapshots built membership (F6), and only for a collection read in full in both; the comparison counts the others and says so (R438). |
  | Theme, apps | From profile snapshots; apps High and Medium matches only (F4). |
  | `updated_at` alone | **Never reported** — it can move for reasons that aren't public (reportedly including stock updates). |
- **Time:** the comparison states the window — "Changes between <scan A finish> and <scan B
  start>"; we see what changed, not when it happened.
- **Comparison output:** summary counts first, then a virtualized list. Runs in a **Web Worker**
  with progress (two 25,000-product snapshots). Each count is a button that narrows the list; a
  product opens to its changes, its own first and then each variant's (R433).
- **Where:** under the store's latest load, under its collections, and in History for any saved store.
  What changed since the last visit stands under the store's profile, and in History under each visit
  (R439). The user picks the
  later load and then an earlier one of the same thing; the two newest are chosen already. It reads
  only what is saved: no request is made, and the result isn't saved (R433). For a collection's loads
  a product is **"now in this collection"** or "no longer in this collection": it may have been
  public all along (R431).
- **Comparison export (CSV and JSON):** type of change, product id, variant id, handle, title,
  variant options, field, old value, new value, currency, scan A and scan B times. Same rules as
  the analysis CSV (UTF-8 BOM, formula-injection-safe).
  - All changes, or only the kind the list shows, in the list's order. One row per change; tags and
    images take a row for what came and one for what went. The currency stands beside prices only, or
    "not confirmed" (R440).
  - Collection lists have collection id, handle, title, field, old and new value, and one row for each
    product that came in or went out, with its id, handle and title. A membership run keeps ids only, so
    the names come from the store's saved product lists, the newest that has the product; without one
    the row has the id alone (R441).
  - A report is saved beside it, as with every export (F8): both loads, how each ended, every count,
    and why some of the changes may mean nothing.
- **Storage:**
  - **Unchanged product records are stored once** and shared between snapshots (a snapshot lists
    which records it holds), so most later snapshots cost little.
  - Size shown before saving a catalog snapshot; "storage used" meter per store and in total. Both
    are **"about"**: counted from what is saved, not from Chrome's own figure (R424).
  - Retention: last 5 catalog snapshots per store by default (setting). **Pin** a snapshot to keep
    it out of clean-up. Clean-up never deletes without asking (B7): older ones are listed with their
    dates, under the store's latest load and in History, with one button that asks first (R425).
- **Acceptance:** a scan with gaps never produces "no longer public"; a handle change never shows
  as removed + added; `updated_at` alone never shows as a change; price comparisons never use
  floating point; deleting a store removes all its records.

### F14 — Settings
- **This table is the single list of settings.** A flow that adds a setting adds a row here; the
  flow column says where its behaviour is defined.
- **Hard limits:** settings can only make the extension **gentler**. Request limits can be lowered,
  never raised above the values below. Confirmation thresholds can be lowered (ask more often);
  the confirmation dialogs themselves can't be switched off.

  | Setting | Default | Allowed | Flow |
  |---|---|---|---|
  | **Requests** | | | |
  | Politeness | Normal (2–4 at once to a store) | Gentle (max 2) / Normal | F5 |
  | Parallel requests to a store | 4 | 1–4 (hard limit) | F5 |
  | Parallel requests to Shopify's image CDN | 6 | 1–6 (hard limit) | F9 |
  | Parallel requests to any other site | 4 | 1–4 (hard limit) | F10 |
  | Ask before a job of more than N requests | 50 | 0–50 | F5 |
  | Ask before barcode enrichment of more than N products | 1,000 | 0–1,000 | F5 |
  | Ask before an image job of more than N images | 500 | 0–500 | F9 |
  | Ask before a file larger than | 100 MB | 1–100 MB | F10 |
  | **Product browser** | | | |
  | Product description view | Plain text | Plain text / Formatted | F7 |
  | **Export** | | | |
  | Shopify CSV headers | Legacy (R304) | Current / Legacy | F8 |
  | Status column in Shopify CSV | Draft | Draft / Active | F8 |
  | "Collection" column rule | None | None / First found / Most specific | F6 |
  | Analysis CSV separator | Comma | Comma / Semicolon, with decimal commas (Excel in some regions; R179) | F8 |
  | Target store currency | Empty (no check) | Any currency code | F8 |
  | **Images** | | | |
  | Delivery | ZIP for more than 1 file | ZIP / Individual files | F11 |
  | Save location | Downloads/StoreScan | Downloads / A folder you choose | F11 |
  | File names | Original names | Original / Template | F11 |
  | Name template | `{position}` | Up to 200 characters (F11's variables) | F11 |
  | Name template for a page's images | `{page}-{index}` | Up to 200 characters (F11's variables) | F11 |
  | Folders in the ZIP | One for each product | One for each product / None | F9 |
  | Duplicate images | Written into every product folder | Every folder / Store once | F9 |
  | Manifest | On | On / Off | F9 |
  | File type | As the store sends them | As sent / JPG / PNG / WebP | F11 |
  | Longest side | Full size | Full size / 1–16,383 px | F11 |
  | JPG/WebP quality | 90 % | 50–100 % | F11 |
  | Background for transparent → JPG | White | Any colour | F11 |
  | URL rules | None active (presets off) | Max 5 active per page | F10 |
  | CSS selector history | Kept | Kept / Cleared | F10 |
  | **Screenshots** | | | |
  | Length cap | 100 screens | 10–100 screens | F12 |
  | Hide fixed elements in every frame | Off | On / Off | F12 |
  | 1× size | Off | On / Off | F12 |
  | Caption strip (URL + time) | Off | On / Off | F12 |
  | Format | PNG | PNG / JPG | F12 |
  | **Site access** | | | |
  | Remove access after each job | Yes | Yes / No | F11 |
  | **History** | | | |
  | Keep a history of stores I open | On | On / Off | F13 |
  | Catalog snapshots kept per store | 5 | 1–20 (pinned ones exempt) | F13 |
  | **General** | | | |
  | App-list (fingerprint) updates | **Off** until the user opts in on the welcome page | On / Off; "Check now" | F15 |
  | Appearance | Follow system | System / Light / Dark | F14 |
  | Diagnostics log | On | On / Off | F14 |

- **Settings is a view of the panel** (R458): a "Settings" button at the top opens it, and "Back to the
  page" returns. The page's own view waits behind it as it was: an open dialog, a search and running
  jobs go on. Each control says what it is, with a line of explanation where the name isn't enough.
- **What two of the limits mean** (R460):
  - "Ask before a job of more than N requests" covers the fallbacks and the collections of every
    product, where the number of requests can be counted ahead. The few requests that find that number
    go out first. The normal catalog load still never asks (R258).
  - "Ask before a file larger than": an image over it isn't saved. It is listed with the reason, and the
    finished job offers to let Chrome save it (R353, F11).
- **Panels in Settings that are not settings:**
  - **Site access:** every site the extension has access to, each with **Revoke** (F11); with none, it
    says that Store Scan can read only the page you click its icon on (R459).
  - **History:** the setting, how many loads are kept, and a button to the panel's History section, which
    holds the rest: storage used, delete one store / all history, export/import history — with the
    warning that uninstalling deletes all history (F13, R459).
  - **URL rules and used CSS selectors:** the saved rules, each with its switch and Remove, and
    "Clear" for the selectors (F10).
  - **Keyboard shortcut:** an extension can't change its own shortcut, and a suggested one may be
    left unassigned if another extension uses it. So Settings **shows the current shortcut (or
    "none assigned")** and a button that opens Chrome's shortcut page.
  - **Diagnostics:** a local log the user can **view, export or clear**. Capped at **1 MB** and
    **7 days**. It never contains page content, product data, cookies or request headers; it does
    contain store domains and error messages, and says so. Nothing is sent anywhere — sharing an
    exported log with us is always the user's choice (P3). The newest 100 entries are shown; the
    saved file has them all (R465).
  - **About:** version; a plain privacy statement ("Everything stays in your browser. The only
    request outside the sites you use is the optional fingerprint update."); the host the update asks
    and what it sees (F15); the app list's version and last check; the licences of the software inside
    Store Scan (R464: no app list was seeded from, so none is credited); a link to reopen the first-run
    notice (F0).
- **Where settings live:** `chrome.storage.local` on this computer only — **never
  `chrome.storage.sync`** (sync would send them through Google's servers, P3). To move them,
  export and import a file.
  The file holds the settings and the URL rules (R461).
- **Import is untrusted input:** schema version check (older versions migrated; a newer one is
  refused), size cap (3 MB, R462), unknown keys and unusable values ignored, every value **held to the
  allowed range and hard limits above**; imported URL
  rules get F10's safety checks. **Never imported:** site access, a chosen folder and with it the save
  location (both need a click in Chrome), the used CSS selectors, and history (its own export).
  - **It never applies unseen:** first a list of what the file changes, with the new and the present
    value, the riskier changes first and what each one means. "Cancel" has the focus.
  - **URL rules are added** (R463): a rule that is here already takes the file's form, the others stay.
    Rules that can't be used, or that there is no room for, are counted.
- **Reset:** "Reset to defaults" for everything or one section, with a confirmation that lists the
  changes the same way. It leaves URL rules, site access, the used selectors and the history alone
  (R466).
- **Changed safety choices are always visible where they matter**, e.g. the export dialog shows
  "Status: Active — products go live when imported"; a lowered threshold isn't a warning, a
  raised risk is.
- **Jobs keep their settings:** a job uses the settings it started with, also when resumed; its
  report lists them. Changes apply to the next job, with one exception: a **lowered** request
  limit applies to running jobs at once, because it only makes them gentler; a raised one waits
  for the next job (R254).
- **Acceptance:** no setting or imported file can raise a request limit above the hard limit; an
  imported file with out-of-range values ends up within range; a running job's settings never
  change mid-job, except that a lowered request limit takes effect at once; settings never appear
  in `chrome.storage.sync`.

### F15 — Fingerprint DB update
- Bundled JSON (versioned) with two lists: **apps** (F4) and **themes** (F3: Theme Store id →
  official name, developer, Theme Store URL, latest version, `checkedAt`). Never executes content.
- **Updates are off until the user opts in.** The welcome page (F0) asks: "Allow app-list updates?
  One small file at most once a week, from <host>, with no identifiers." No answer = off. This
  keeps F0's rule that a fresh install makes zero network requests. Changeable in Settings (F14).
- **Where the file comes from:** a static HTTPS host — **GitHub Pages** (DESIGN.md D8), at
  `https://aansamubeen456.github.io/Store-scan-chrome-extension/` (R333, R334). The URL is **fixed in the
  extension package** — the file can't change it — and **redirects to another host are not
  followed**. The privacy statement (F14 About) names the host and says it sees the user's IP
  address, the time of each check, and that Store Scan asked: Chrome adds the extension's own
  address to the request, the same for every user (R329). The question says so too.
- **When it checks:** only when the panel opens **and** the last check was more than 7 days ago,
  plus a **"Check now"** button, shown while updates are on — so no `alarms` permission is needed
  (B9). The 7 days count from the start of a check that sent a request, however it ended; while
  offline nothing is sent or counted (R330). Requests carry no
  cookies, no referrer, no query string, and no stored cache tags (`cache: "no-store"`), so nothing
  can tell two checks from the same user apart. A tiny version file is fetched first; the full
  file only if it is newer.
- **Authenticity:** the file must carry a **digital signature** made with our private key, which is
  kept offline. The extension package contains the matching public key and verifies with
  WebCrypto **Ed25519** (DESIGN.md D7). Unsigned or wrongly
  signed → rejected. A checksum alone is not enough: whoever controls the host could serve a
  matching one.
- **Version rules:** a file **older than the copy we already have is rejected** (stops an attacker
  re-serving an old, genuinely signed file); the file states the extension versions it works
  with, and an incompatible file is ignored. In every rejection the last good copy stays in use.
  An accepted list is used **from the next time a panel opens** (R331).
- **Content limits (checked after the signature):** schema check; caps on number of entries, text
  lengths and pattern sizes; an entry with nothing to look for rejects the file. **Links may only point to
  `apps.shopify.com` and `themes.shopify.com`**; any other link is dropped. All text is shown as
  plain text (F2 rule).
- **Web Store rule:** a remote config file is allowed when all logic is in the package; building an
  interpreter for remote commands is not, "even if fetched as data". So the file may only hold
  names, URLs and literal strings read by fixed code — **no regexes (R323), no expression language,
  no scripts, no selectors that trigger actions**.
- **An update must not look like a store change:** profile snapshots keep the raw signals they
  found (F13). Before two visits are compared, both are re-matched with the **same** app list, so
  only real store changes show.
- **Status shown** in Settings and About: list version and date, bundled or updated, result of the
  last check (e.g. "rejected: signature invalid").
- **Our publishing process (outside the extension):** every new or changed entry is tested against
  the recorded matrix-store fixtures; the file is signed offline and published with a changelog;
  Apache-2.0 attribution for seeded data is kept; GPL data is never added (B14, question 1).
- **Edge cases:** offline → keep bundled/last good; malformed, unsigned, older or incompatible →
  reject, recorded in the diagnostics log (F14).
- **Acceptance:** a fresh install makes no request to the update host until the user opts in; a
  file with a bad signature, an older version or a link outside the two Shopify hosts never takes
  effect; a list update alone never produces an app change in F13.

---

## B7. Cross-cutting edge cases (catalogue)

| Area | Case | Fallback / rule |
|---|---|---|
| Network | Offline / flaky | Pause job, retry with backoff, resume button; partial data kept. |
| Network | Slow store (>10 s per page) | Timeout: 30 s without progress (no answer, or no new data while downloading), then retry; show slow-store note (R176). The row of a running load of products or collections says so when an answer takes more than 10 s, until one comes in time; also that the store asked us to wait, and until when, and that it didn't answer and is asked again (R491). |
| Network | Redirects to another domain (store moved, or a domain per country) | Never follow silently: say that the store sends our requests to another address, and ask the user to open the store at the address they want and click the icon there (same rule as F2, R173). |
| Shopify | Password page / B2B login wall | S5: stop, no bypass. |
| Shopify | Bot challenge; repeated 429 | Challenge: S6, stop politely, keep partial data. Repeated 429 inside a job: pause, keep partial data, resume once by itself when the store's wait is over (F5, R255). |
| Shopify | Markets/currency changes mid-session | Pin market + currency at job start; never mix in one dataset. |
| Shopify | Store returns HTML with 200 OK instead of JSON | Classified per F5 step 3 (password → S5, challenge → S6, else failed page); never read as an empty result. |
| Shopify | Endpoint behaviour changes in future | Each endpoint behind an adapter with contract tests on recorded fixtures; a failing adapter disables only its feature. |
| Browser | Panel closed mid-job | Job paused, resumable from IndexedDB (catalog scans within 24 h, F5). |
| Browser | Service worker restarted | Holds no state; panel re-registers. A full-width screenshot in progress stops: parts already saved stay, the page restores itself, and the next panel says so (F12, R419). |
| Browser | Memory pressure on 25k+ products | Stream from IndexedDB, virtualized UI, chunked CSV generation. |
| Browser | Storage quota exceeded | Warn at 80 %, or with less than 1 GB free on the disk (R426), prune old snapshots with consent, never silently drop. |
| Browser | Disk full while saving files | Job pauses: "Free some space, then Resume"; finished parts kept (F11). |
| Security | Server sends a non-image behind an image URL | Not saved; in the downloads-API fallback flagged afterwards, deletion is the user's choice (F11). |
| Data | Unicode, RTL, emoji in titles | UTF-8 everywhere; tested in fixtures. |
| Data | Huge `body_html` (100 KB+) | Kept intact in exports; truncated only in UI previews. |
| Data | Prices as strings, zero-decimal currencies (JPY) | Never parse to float for export; format per currency only in UI. |
| Security | Store HTML in descriptions | Sanitize before rendering; never inject into the page. |
| Security | CSV formula injection | Analysis CSV: escape leading `= + - @`; Shopify import CSV: unchanged (would corrupt) but warn if found. |
| Security | Malicious fingerprint file | Signature verified against the bundled public key; older versions rejected; schema validation, size and entry caps, regex length/time caps, links only to Shopify's App and Theme Stores, data-only (F15). |
| Security | Our update host taken over or the domain lost | Without our offline private key nothing takes effect; last good copy stays (F15). |
| Security | SVG with scripts saved from a page | Cleaned before saving (F10); previews render SVG only as an image. |
| Security | User-written regex or CSS selector | Regex in a Worker with time and length limits; invalid selector → message (F10). |
| Security | Our overlay on a hostile or fragile page | Closed shadow root, DOM APIs only, swallows clicks, always removed (F10). |
| Browser | Panel closes while we've changed the page (screenshot, auto-scroll) | Undo list kept in the page; restores itself when the panel disconnects (F12; same helper for F10 auto-scroll). |
| UX | User clicks twice / starts two jobs | One heavy job per store at a time; second request queues. |
| UX | Tab closed during job | Fetch jobs continue; tab-bound jobs (F10 scan, auto-scroll, `blob:` saves; F12) cancel with message. |

## B8. Non-functional requirements

- **Performance goals (to measure in M2, not promises):** profile visible ≤ 2 s after connect;
  UI interactions ≤ 100 ms with 25,000 products; panel memory ≤ 300 MB on a 25k store.
- **Privacy:** no outbound requests except to the connected store, the store's Shopify image CDN
  (thumbnails, product images, formatted descriptions), image hosts the user approved, previews
  of image URLs the page itself already loaded (F10, visible rows only), and the optional
  fingerprint GET (only after opt-in, F15). The F10 scan itself makes none. Verified by a
  network-log test.
- **Reliability:** every job ends in one of the defined final states with a report.
- **Accessibility:** full keyboard use, visible focus, WCAG AA contrast in light and dark, for the edges
  of controls too (R479), `aria-live` progress.
- **Ease of use (R474–R478):** one thing at a time, in plain words; one main button per card, and it is
  the coloured one. What the user must know shows by itself: warnings, gaps, costs before they are caused,
  and each value's source. What only explains is folded.
- **Maintainability:** endpoint adapters, column catalog shared with upload tool, ≥ 80 % unit-test
  coverage on parsers/exporters, recorded fixtures for 10+ real store types.
- **Language:** English UI in v1; all strings in one catalog so translation is possible later.

## B9. Permissions (planned) and justification

| Permission | Why | When |
|---|---|---|
| `activeTab` | Temporary access to the store the user clicked on | Install |
| `scripting` | Read-only probes; picker and area overlay; temporary, undoable page changes for auto-scroll and screenshots (F10, F12) | Install |
| `sidePanel` | Main UI | Install |
| `contextMenus` | "Scan with Store Scan" right-click item (also grants activeTab) | Install |
| `storage`, `unlimitedStorage` | Settings; large catalogs and snapshots in IndexedDB | Install |
| `downloads` | Save exports, images, screenshots | Install |
| `offscreen` | "Capture at full width" (F12): stitch the screenshot and make its file while the panel is closed (R195); no install warning | Install |
| optional host permissions (`https://*/*`, `http://*/*` declared so exact sites can be asked for) | Only the exact sites a job needs, asked per job, **removed after the job** unless the user chose to remember them (F11); never requested as a wildcard | Runtime |

**Deliberately not requested:** `tabs` (would show "Read your browsing history"), `<all_urls>`
content scripts, `debugger`, `webRequest`, `alarms` (F15 checks for updates when the panel opens
instead).
Manifest: `minimum_chrome_version: "142"` (R170), `incognito: "not_allowed"`.

## B10. Data model (summary)

Store(domain, myshopifyDomain, name, country, baseCurrency, profileSources, firstSeen, lastScan) ·
Snapshot(id, store, kind: profile|catalog|collection, collectionHandle?, market, currency,
currencyConfirmed, locale, source, extensionVersion, startedAt, finishedAt, lastSeenAt (profile
snapshots, R236), status, report, pinned,
recordIds[] → shared product records stored once by content hash) · Product(id, handle,
title, bodyHtml, vendor, type, tags, createdAt, publishedAt, updatedAt (never from `products.json`,
F5), options[], images[],
collections[]) · Variant(id, productId, title, options[], sku, barcode?, price, compareAtPrice,
available, grams, requiresShipping, taxable, imageId) · Image(id, src, width, height, alt, position,
variantIds[], origin: catalog|page) · SavedFile(imageId, localPath (name actually used), status, reason, contentType,
bytes, width, height, sha256, sourceUrl, rewrittenUrl?, ruleId?, jobId, part) ·
HostGrant(origin, grantedAt, remember) · Collection(id, handle, title, description, image (src, alt), publishedAt, productsCountReported, foundVia: list — menu and sitemap only if D75 is reopened) — its language is its list's (P8), and the products loaded are its collection snapshot's (R272) ·
Job(id, type, scope, state, progress, cursor, errors[]) · AppMatch(appId, confidence, evidence[]) ·
Fingerprint(version, publishedAt, compatibleExtensionVersions, signature, source: bundled|updated,
lastCheck {time, result}, apps[], themes[]) · ProfileSnapshot adds (apps: AppMatch[] and,
per page, its kind, path?, how and when it was read, what it was asked for and its raw signals
(R342); fingerprintVersion) ·
Settings(schemaVersion, values — F14 table) ·
JobSettings (copy pinned at job start, F14) · DiagnosticEntry(time, area, message, storeDomain?) —
max 1 MB, 7 days.

## B11. Test strategy and acceptance

- **Store matrix** (to collect before coding; real public stores + our dev store): Dawn-based small
  store, large store (> 25k products), multi-market store, **multi-language store (language
  prefix)**, store with a product of **250+ variants** (truncation), password-protected store,
  headless (Hydrogen) store, store behind a bot challenge, store that **redirects to a per-country
  domain**, store in a **zero-decimal currency (e.g. JPY)**, **site with a Shopify Buy Button**,
  non-Shopify WordPress/WooCommerce site, RTL/Unicode store, store with zero products.
  Collected in `docs/MATRIX.md` (2026-12-11, R202). The password-protected store is our
  development store (row 6, 2026-12-14, R247); the 250+ variants and zero-product stores are still
  to come (from a development store we own); the bot-challenge store is only a lead.
  **Image checks on matrix stores (R190):** whether images on the store's own domain
  (`/cdn/shop/…`) can be read without access; and which request to Shopify's image CDN returns
  the file exactly as uploaded (format and bytes), since the CDN converts by what the request
  accepts.
  **Store JSON check on matrix stores (R196):** whether stores send
  `Access-Control-Allow-Origin: *` on `/meta.json`, `/products.json` and `/collections.json` (the
  Dawn demo store does, but not on `/cart.js`). If most do, catalog scans can read them without
  any access, and needn't pause when the click's access ends (DESIGN §12.3).
  → **Yes on all 25 online stores in the store matrix**; DESIGN §12.3 applies it (R202).
- **Fixtures:** recorded JSON/HTML responses per store type → offline contract tests per adapter.
  Recorded fixtures are **scrubbed** before they are written (R250): titles, descriptions and
  other text, vendors, tags and image links are replaced with made-up values, keeping the JSON
  shape, the field types and the formats of ids and prices. Raw answers are never written to
  disk: they are other businesses' content.
- **Export check:** every Shopify CSV fixture passes `shopify-upload-tool` `validate` (and the
  in-extension validator); headers and value formats match the locked aansa-dev sample
  export byte for byte; one full re-import into a development store we own per milestone that
  touches export (R248). The analysis CSV and JSON can't be imported into Shopify: automated
  read-back tests check them.
- **Privacy check:** automated test that the extension makes no request outside the allowed set.
- **Manual QA script** per flow, run in a clean Chrome profile — including our ZIPs opened in
  7-Zip and with Windows' "Extract all" (R201).

## B12. Revision log (changes later flows forced on earlier ones)

| # | Found while writing | Change made |
|---|---|---|
| R1 | F5: store-reported product count can be wrong | F2 labels counts "store-reported"; F5 stop rule ignores them. |
| R2 | F8 needs product → collection membership | F6 builds membership lazily, only when a feature asks. |
| R3 | F10 page images and F9 catalog images overlap | One Image entity with `origin`; dedupe by normalized URL. |
| R4 | F4: apps often load only on product pages | F4 also scans static HTML of a product page → needs one handle from F5 page 1, so F4 finishes after F5 starts. **Superseded by R34.** |
| R5 | F11: host-permission prompt needs a user click | Ask before the job starts (pre-flight host list), never mid-job. |
| R6 | F1: activeTab lost on cross-origin navigation | Global "Disconnected — click icon to reconnect" state used by all flows. |
| R7 | F12 needs the tab visible | Jobs declare `needsVisibleTab`; scheduler pauses them on tab switch. |
| R8 | F2: user can change market mid-session | F5 pins market + currency at job start; F13 never compares mixed-currency snapshots. |
| R9 | Research: auto-open panel on icon click skips activeTab | F1 opens the panel from `action.onClicked`; added shortcut + right-click entry points. |
| R10 | Research: `debugger` can't be optional | F12 high-fidelity mode removed; B9 lists it as never requested. |
| R11 | Research: offscreen docs can't download; panel can do everything | Offscreen removed from v1; P7 "pause when panel closes" is now the only lifecycle rule. |
| R12 | Research: `permissions.request` must run before any `await` in a click | F11 pre-flight host check runs synchronously inside the Start button handler. |
| R13 | Research: products.json and `.js` both cut variants at 250, silently | F5 truncation check + Storefront GraphQL fallback; F8 report lists truncated products. |
| R14 | Research: Shopify's 2026 bot rules (429 Retry-After 60, 430) | F5 concurrency lowered to 2–4; 430 added to S6; spike to measure browser-side behaviour. |
| R15 | Research: atom feed may expose B2B-restricted products | Atom excluded from F5-FB on purpose. |
| R16 | Research: image alt mostly absent from products.json | F8/F9 alt only where exposed; never generated. |
| R17 | Research: Hydrogen proxies `/api/{v}/graphql.json` | S4 headless stores get a real catalog path instead of "not supported". **Superseded by R209.** |
| R18 | Research: CSV header names disagree across Shopify's own sources | F8 locks headers to a real aansa-dev export in M0. |
| R19 | Research: sitemap has `lastmod` per product | F13 can refresh only changed products (cheap re-scan) — added to backlog. |
| R20 | Review of F1: `/meta.json` was called on every connected site | F1 probes the page first; non-Shopify sites get no request at all (B5 S2). |
| R21 | Review of F1: S0 relied on reading URLs we can't read without `tabs` | S0/S1 detected from Chrome's injection refusal; unknown errors default to S1. |
| R22 | Review of F2: the page controls `window.Shopify` | Probe treats it as untrusted: listed fields only, type/length checks, try/catch, time budget, plain data. |
| R23 | Review of F2: Buy Button sites look like headless stores | Buy Button SDK alone is not a store signal; new S2 label; no `/meta.json` call. |
| R24 | Review of F2: admin and theme editor showed "not Shopify" | Special-case messages pointing to the storefront. |
| R25 | Review of F2: redirects to another domain fall outside our access | Show domain, one-click access or stop. **Also changed B7**, which said "follow once". |
| R26 | Review of F2: store-written text could carry HTML | Always displayed as plain text. |
| R27 | Review of F2: "store age hint" implied a founding date | Renamed "oldest product date". |
| R28 | Review of F2: revisits started from nothing | Saved profile shown at once with "as of", then refreshed; differences go to F13. |
| R29 | Review of F3: customised themes keep their base name | Label "Reports itself as …", never "is …". |
| R30 | Review of F3: no public Theme Store id list exists | We maintain the theme list (now named in F15); no link until an id is in it; "update available" only if checked ≤ 60 days ago. |
| R31 | Review of F3: preview and development themes aren't live | Any role other than `main` → "Not the live theme (role: X)". |
| R32 | Review of F3: theme A/B tests vary by visitor | Footnote "Theme served to this browser". |
| R33 | Review of F3: themes outside the Theme Store could look suspicious | Neutral label "Installed outside the Theme Store". |
| R34 | Review of F4: app detection waited for F5 for a product page | Product/collection URLs come from page links or the sitemap; F4 runs without a catalog load. Supersedes R4. Page count corrected to "up to 3". |
| R35 | Review of F4: back-office apps are invisible | "Only apps that add code to the storefront can be detected" always shown with results. |
| R36 | Review of F4: scripts loaded then removed were missed | Resource Timing added as signal 1b. |
| R37 | Review of F4: some apps load late | Automatic second pass after 10 s + "Scan again" button. |
| R38 | Review of F4: cookie banners hold back apps | Never accept a banner for the user; show a notice and rescan after they accept. |
| R39 | Review of F4: pixels moving into Shopify's sandboxed frames | Signal 6 lists pixel iframe addresses as "App pixel" evidence. |
| R40 | Review of F4: Shopify's own apps looked third-party | "by Shopify" label; DB entries gain a `maker` field. |
| R41 | Review of F4: global checks read page-controlled values | Existence check only (`name in window`), per R22. |
| R42 | Review of F4: "grow the DB" had no defined path | User-initiated export of unrecognised signals; nothing sent automatically. |
| R43 | Review of F4: sites it runs on were undefined | Shopify stores only; headless results labelled "Limited". |
| R44 | Review of F4: weak matches would cause false change alerts | F13 app changes use High/Medium only. **Also changed F13.** |
| R45 | Review of F5: products.json prices carry no currency | Step 0 currency check via `/cart.js` in the same request mode; otherwise "Currency not confirmed". **Also changed F2** (three currencies shown separately) **and F8** (file names, warning). |
| R46 | Review of F5: cookie use was undecided | New principle **P9**: no cookies on any store request — public view only. |
| R47 | Review of F5: page shifts can silently skip products | Optional "Verify completeness" against the product sitemap. |
| R48 | Review of F5: parallel paging needed a page count we don't trust | Store-reported count is a planning hint only; keep paging past it. |
| R49 | Review of F5: 200 OK HTML pages looked like an empty store | Response check; password → S5, challenge → S6. **Also changed B5 and B7.** |
| R50 | Review of F5: jobs could add up past the request limit | One limiter per host shared by all jobs. |
| R51 | Review of F5: fallbacks could cost thousands of requests unannounced | Estimate shown and consent needed above 50 requests. |
| R52 | Review of F5: barcode enrichment costs one request per product | Time estimate; ask above 1,000 products; suggest enriching a subset. |
| R53 | Review of F5: late resumes mix old and new pages | Resume only within 24 h; report shows scan start/finish. |
| R54 | Review of F5: four sources, four data shapes | One converter per source; `source` recorded per product; money as exact decimal strings. |
| R55 | Review of F5: sorting by id lost the store's order | "Store order" kept. **Also changed F7** (new sort). |
| R56 | Found while applying R54: `.js` minor units for zero-decimal currencies are unknown | Prices from `.js` marked "price unconfirmed" until a new M0.5 spike settles it. **Superseded by R213.** |
| R57 | Review of F6: collections didn't follow F5's request rules | Same rules: no cookies, shared limiter, response check, resume window, consent above 50 requests. |
| R58 | Review of F6: the membership map can cost hundreds of requests | Cost estimate and consent before building it. |
| R59 | Review of F6: collection loads discarded full product data | Merged into the catalog; one collection loads without a full catalog. **Also changed F5** (report lists products found only via collections). |
| R60 | Review of F6: `products_count` is store-reported | Hint only; report shows it beside what was loaded. |
| R61 | Review of F6: automated collections can't be migrated | Export-dialog warning that Shopify's import creates manual collections. |
| R62 | Review of F6: "Collection" column default and "most specific" undefined | Default none; "most specific" = smallest by product count, ties alphabetical. |
| R63 | Review of F6: no way to export the collection list | Collections export (CSV/JSON). **Also changed F8** (format 4, export-dialog contents) **and B10.** |
| R64 | Review of F6: translated stores may change titles and handles | Language labelled on every dataset; migrations recommend the root; new M0.5 spike. |
| R65 | Review of F6: the merchant's collection order was lost | "Collection order" sort. **Also changed F7.** |
| R66 | Review of F6: collections found via menu/sitemap may be unpublished | Labelled by how found; 404 = "not published", not an error. |
| R67 | Review of F7: filtering a half-loaded catalog misleads | Partial-results banner; "Load catalog" button with estimate. |
| R68 | Review of F7: `available` ≠ in stock | Label "Available to buy", never "In stock". **Also changed F13** (change wording) **and B13b** (variant matrix). |
| R69 | Review of F7: product price undefined for multi-price products | Lowest variant price + range; filter matches any variant. |
| R70 | Review of F7: "on sale" and discount undefined; messy compare-at data | compare-at > price > 0 per variant; product discount = highest variant discount. |
| R71 | Review of F7: prices shown without currency | Currency (or "not confirmed") on every price, filter and stat; floats never in exports. |
| R72 | Review of F7: descriptions can carry tracking images | Plain text default; formatted view sandboxed, images only from Shopify CDN and the store. |
| R73 | Review of F7: full-size thumbnails; Shopify CDN not allowed by B8 | Small thumbnail sizes, visible rows only. **Also changed B8** (store's image CDN allowed). |
| R74 | Review of F7: bestseller fetch ignored request rules; scope undefined | F5 request rules; first page by default; more on request. |
| R75 | Review of F7: exact-match search fails on accents and non-Latin titles | Case/accent-insensitive, Unicode-normalised search. |
| R76 | Review of F7: "new products per month" implied launches | Renamed "Products created per month (store's records)"; median definition stated. |
| R77 | Review of F7: selection after rescan undefined | Kept by product id; removed products drop out with a notice. |
| R78 | Review of F8: "target store currency" was unknowable | Always state data currency; optional "Target store currency" field for a real check. |
| R79 | Review of F8: import can overwrite the target store's products | Matching-handles warning; recommend upload-tool dry run first. |
| R80 | Review of F8: descriptions link back to the source store | Links and images pointing at the source domain counted and listed in `report.txt`; no rewriting. |
| R81 | Review of F8: images hosted by the source; > 5000 px rejected by Shopify | Oversized images flagged; report suggests F9 first. **Also changed F9** (scope "products in this export"). |
| R82 | Review of F8: only headers were locked, not value formats | Lock both from the aansa-dev sample. **Also changed M0 and B11.** |
| R83 | Review of F8: no gate on exporting incomplete data | "Export anyway" required; affected products listed. |
| R84 | Review of F8: `report.txt` undefined | Contents defined. |
| R85 | Review of F8: Shopify breaks if a product's rows are separated | Fixed row order; never re-sorted. |
| R86 | Review of F8: analysis CSV columns undefined | Columns follow F7 definitions. |
| R87 | Review of F8: very large exports | Built in a Worker, streamed from IndexedDB. |
| R88 | Review of F8: validation only in tests | Reuse upload-tool validator in the extension if it has no Node-only deps. **Also changed B4, M0.** |
| R89 | Review of F9: "original size" can't be promised; URL extension unreliable | "Largest size the store's CDN serves"; file type from `Content-Type` + first bytes. |
| R90 | Review of F9: image downloads had no request rules | No cookies; Shopify image CDN limiter max 6; store-domain images share the store limiter. **Also changed F5** (shared limiter note). |
| R91 | Review of F9: big jobs started unannounced | Count, size and time estimate; ask above 500 images; copyright reminder. |
| R92 | Review of F9: "stored once" left product folders incomplete | Default: download once, write into every folder; "store once" optional. |
| R93 | Review of F9: names that break on Windows | Windows-safe sanitizer, 150-char paths, Unicode kept. **Written into F11** (shared with F10). |
| R94 | Review of F9: conversion loses transparency and animation | Background colour (default white); animated saved unconverted; never enlarge; metadata loss stated. **Written into F11.** |
| R95 | Review of F9: resume can't continue a half-written ZIP | Finished parts kept; only the part in progress restarts. |
| R96 | Review of F9: ZIP limits of 65,535 files / 4 GB | Library must write Zip64. **Written into F11; also changed B4** and a new M0.5 spike. Partly replaced by R199: parts now stop at 10,000 files, so Zip64 is a safety net. |
| R97 | Review of F9: videos and 3D models silently absent | "Images only" stated in dialog and manifest. |
| R98 | Review of F9: manifest too thin | Local path, status + reason, type, bytes, SHA-256, variant options. **Also changed B10** (SavedFile). |
| R99 | Review of F9: what refusing access means was unstated | Message shown before asking. **Also changed F11.** |
| R100 | Found while applying R90/R99: unknown whether Shopify's image CDN lets the panel read images without host access | New M0.5 spike; decides whether image jobs prompt at all. |
| R101 | Review of F10: sizes "measured in offscreen" contradicted R11 (no offscreen in v1) | Sizes from loaded images; unknown measured on request in a Worker; "size unknown" never hidden by filters. |
| R102 | Review of F10: scan network behaviour undefined | Scan makes zero requests; saving uses per-host limiters, 30 s timeout, ask above 100 MB, no cookies. |
| R103 | Review of F10: sign-in and hotlink-protected images had no fallback | Reason listed; no header faking; "Save the way 'Save image as' does" via Chrome's downloader. **Also changed P9** (the one user-chosen exception) **and F11** (spike now covers cookies). |
| R104 | Review of F10: `srcset`/`<picture>` sizes listed as separate images | One entry per image, largest candidate, alternates kept; content compared only at save time. |
| R105 | Review of F10: auto-scroll had only a stop button | Never clicks; stops on user input, 60 s, 200 screens or no growth; restores position; pauses on tab switch. |
| R106 | Review of F10: picker and area overlay could break the page | Click-swallowing layer, closed shadow root, DOM APIs only, always removed. **Also changed B7.** |
| R107 | Review of F10: user regex and selectors could freeze or misfire | Regex in a Worker with limits; http(s) results only; hosts pre-flighted; one-sample test; invalid selector message. **Also changed B7.** |
| R108 | Review of F10: saved SVGs can run scripts | SVGs cleaned; sprites resolved; previews as images only. **Also changed B7.** |
| R109 | Review of F10: page data not treated as untrusted | Accepted schemes and length caps; `data:`/`blob:` 20 MB caps; 3 s budget with coverage report; pseudo-elements and `image-set()` covered. **Also changed B7** (`blob:` saves are tab-bound). |
| R110 | Review of F10: previews broke the privacy rule | Previews only for URLs the page loaded, visible rows only. **Also changed B8** and a new M0.5 spike (cookie-less previews). |
| R111 | Review of F10: list meaning after page changes; hidden images | Page URL and scan time shown; "Page changed — rescan"; selection kept; hidden images labelled; "visible" defined. |
| R112 | Review of F11: granted site access stays forever | Exact sites only, never wildcards; removed after the job unless remembered. **Also changed F14** (Site access list with Revoke), **B9 and B10** (HostGrant). |
| R113 | Review of F11: Downloads folder only; 2 GB split | "Save to a folder you choose", written straight to disk, if the new M0.5 spike passes; downloads API otherwise. |
| R114 | Review of F11: one-by-one mode untracked; Chrome renames clashes | Max 3 at once, tracked to the end; manifest records the name Chrome used and failure reasons; "Retry failed". **Also changed B10.** |
| R115 | Review of F11: blob URL released too early breaks downloads | Released only after Chrome reports the end; one ZIP part in memory; part restarts on resume. |
| R116 | Review of F11: a `.jpg` URL can return any file | Type and first bytes must be an image; otherwise not saved. **Also changed B7.** |
| R117 | Review of F11: naming templates undefined | Variables per source, empty-field fallback, decoded original names, extension from actual type. |
| R118 | Review of F11: conversion edge cases | No re-encode for same format; undecodable or oversized images saved unconverted; default quality 90 %; SVG default width. **Also changed F14.** |
| R119 | Review of F11: jobs mixed in one folder | One folder per job. |
| R120 | Review of F11: no manifest for page-image jobs; reports not shared | F10 manifest defined; one shared job report. **Also changed B10.** |
| R121 | Review of F11: insecure `http://` images | New M0.5 spike; one `https://` retry if blocked. |
| R122 | Review of F11: free disk space can't be checked | Estimate says so; full disk pauses the job. **Also changed B7.** |
| R123 | Found while applying R116: the downloads-API fallback can't inspect a file before Chrome saves it | Non-image files flagged afterwards; deleting them is the user's choice. |
| R124 | Review of F12: the side panel narrows the page being captured | Capture width stated; warning below 1,280 px; new M0.5 spike (capture with panel closed). |
| R125 | Review of F12: panel closing mid-capture left the page changed | In-page undo list restores on disconnect; overlay hidden before every frame. **Also changed F10** (auto-scroll uses it) **and B7.** |
| R126 | Review of F12: screen scaling unhandled | Scale measured per capture and recorded; "1× size" option; parts split by real pixels. |
| R127 | Review of F12: stitching seams | Smooth scroll off; actual position used; scroll-hijack fallback; restart once if the page shifts above. |
| R128 | Review of F12: sticky-on-scroll headers and first-frame banners | Re-checked every frame; "hide fixed elements in every frame" option; never click consent banners. |
| R129 | Review of F12: slow captures without estimate | Time estimate and progress; retry on Chrome's limit; stop on user input; pause when minimised. |
| R130 | Review of F12: "pause animations" overpromised | CSS paused and restored; script animations, videos and parallax limits stated. |
| R131 | Review of F12: element and area modes undefined | Tall elements scroll-captured and cropped; big areas via full page then crop. |
| R132 | Review of F12: memory on long pages | Stitched into parts as frames arrive; 100-screen cap; 16,384 px parts until the spike. **Also changed F14.** |
| R133 | Review of F12: screenshots can show personal data | Saved straight to file; not in history unless chosen; never leaves the browser. |
| R134 | Review of F12: output undefined | F11 naming; PNG default, JPG suggested above 20 MB; optional caption strip; copy to clipboard. **Also changed F14.** |
| R135 | Review of F13: a scan with gaps made products look removed | "No longer public" only between two complete scans; otherwise "not seen (scan had gaps)". |
| R136 | Review of F13: comparability checked currency only | Also market, language, source, extension version; common fields only; unconfirmed currency labelled. **Also changed B10.** |
| R137 | Review of F13: matching undefined | By id; "handle renamed"; same-handle re-creation noted. |
| R138 | Review of F13: "changed" undefined; `updated_at` misleading | Change table per variant; exact text price comparison; `updated_at` alone never reported. |
| R139 | Review of F13: snapshots fill storage | Unchanged records stored once; size shown; meter; pinning; no deletion without asking. **Also changed B10.** |
| R140 | Review of F13: theme/app changes need per-visit records | Automatic profile snapshots; catalog snapshots never automatic. **Settles open question 4 (B14).** |
| R141 | Review of F13: "removed" overstated what we know | "No longer public" / "Newly public" wording; time window stated. **Also changed B13b** (change badge follows the same rules). |
| R142 | Review of F13: comparison CSV undefined | Columns defined; analysis-CSV safety rules; JSON too. |
| R143 | Review of F13: history is a browsing record; lost on uninstall | History on/off setting, delete one/all, export/import backup, uninstall warning. **Also changed F14.** |
| R144 | Review of F13: large comparisons could freeze the panel | Runs in a Worker with progress; summary first. |
| R145 | Review of F14: settings could undo safety limits | Hard limits (store 4, CDN 6, other sites 4); settings only gentler; confirmation dialogs can't be turned off. **Also changed F5.** |
| R146 | Review of F14: storage location unstated | `chrome.storage.local` only, never sync; move via export/import. **Also changed B4.** |
| R147 | Review of F14: imported settings are untrusted | Schema, size cap, values clamped, URL-rule checks; site access, folders and history never imported. |
| R148 | Review of F14: settings scattered across flows | F14 is the single table: default, allowed range, owning flow. |
| R149 | Review of F14: no reset; safety changes silent | Reset all or per section; changed safety choices shown where they matter. |
| R150 | Review of F14: settings changing mid-job | Jobs pin their settings; report lists them. **Also changed B10** (JobSettings). |
| R151 | Review of F14: extensions can't set their own shortcut | Show current shortcut or "none assigned"; button opens Chrome's shortcut page. |
| R152 | Review of F14: "log locally" undefined | Local diagnostics log (1 MB, 7 days, no page/product data or cookies), view/export/clear. **Also changed F15 and B10.** |
| R153 | Review of F14: no version, privacy statement or licence credits | About section incl. Apache-2.0 attribution and first-run notice link. **Also changed M6.** |
| R154 | Review of F15: a checksum can't stop a malicious file | Signed file; public key bundled, private key offline. **Also changed B7.** |
| R155 | Review of F15: update host undecided; it sees IPs | Static HTTPS host chosen in DESIGN.md; URL fixed in the package; no cross-host redirects; host named in the privacy statement. |
| R156 | Review of F15: default undecided; "on" broke F0's zero-request rule | Off until opt-in on the welcome page. **Also changed F0, F14, P3 and B8.** |
| R157 | Review of F15: schedule needed the `alarms` permission | Check on panel open after 7 days + "Check now"; no cookies, referrer or cache tags; version file first. **Also changed B9** (`alarms` not requested). |
| R158 | Review of F15: replayed old files; incompatible formats | Older versions rejected; compatibility declared; last good copy kept. |
| R159 | Review of F15: a tampered file could inject phishing links | Entry, length and pattern caps; links only to `apps.shopify.com` / `themes.shopify.com`; plain text. **Also changed B7.** |
| R160 | Review of F15: list updates looked like store changes | Raw signals kept per visit; both visits re-matched with the same list. **Also changed F4, F13 and B10.** |
| R161 | Review of F15: no publishing process | Test against matrix fixtures, sign offline, changelog, attribution kept, no GPL data. |
| R162 | Review of F15: list version and update result invisible | Shown in Settings and About. **Also changed B10.** |
| R163 | Consistency pass: stale wording left by later decisions | B0 (opt-in), B1 (collections export, element screenshots), P4 (parallel-request caps), P5 (access removed after job), B3 ("largest size available", "availability", "recently added"), B4 (diagram labels, ZIP split), F2 (revisit needs history; currency only from F5 step 0), F5 (`report.txt`, full limiter list), F8 (Status "Active" setting), B7, B9 (`scripting` justification). |
| R164 | Consistency pass: F11 bullets broken by earlier edits | Windows-name rules and host-permission rules re-nested; no content change. |
| R165 | Consistency pass: F6 recommends scanning the root, but nothing let the user choose | F5 Load dialog: "As you're viewing" (default) or "Store default (root)"; pinned per job. **Also changed F2.** |
| R166 | Consistency pass: "history off" left loaded data undefined | No snapshots; catalog data deleted 24 h after last use (F13). |
| R167 | Consistency pass: spikes labelled M0.5, M1 and M5; "1–2 days" for 19 spikes | One numbered M0.5 list grouped by area, each spike half a day at most; matrix checks listed separately. **Also changed F10, F11, F12.** |
| R168 | Consistency pass: store matrix lacked stores the spikes need; F15 signing had no milestone | Matrix adds multi-language, 250+ variants, per-country redirect, JPY, Buy Button sites (B11); M3 adds signing and publishing. |
| R169 | Sign-off by the user (2026-12-10) | Version 1.0. Later changes are logged here from R170. |
| R170 | DESIGN.md D1: Ed25519 (Chrome 137) and side panel open/close events (141–142) | Minimum Chrome raised from 116 to 142 (F1, B4, B9). |
| R171 | DESIGN.md D2–D11: stack chosen; the upload tool's validator checked and found browser-safe | B4 stack and reuse lines; F8 validation runs in the extension; F15 names Ed25519 and GitHub Pages; B11 export check. |
| R172 | DESIGN.md D5 and research on Chrome's canvas limits narrowed two spikes | M0.5 spikes 16 (zip.js memory and Zip64 compatibility) and 19 (part height), and 5 adds Worker writes. |
| R173 | DESIGN.md D20, §5.5: with `redirect: "manual"` Chrome hides a redirect's target; following it would contact a site the user never approved (B8) | F2 and B7: never follow silently; say the store sends our requests elsewhere and ask the user to open the store at the address they want and click the icon there. |
| R174 | DESIGN.md D30: defaults apply when read; app list and database upgrade at the first panel start | F0 Steps reworded; same result for the user, and zero requests on install still holds. |
| R175 | DESIGN.md D32: in the page's own world the page can replace `fetch` | F10: `blob:` images read by our page helper, the page's world only as a fallback. |
| R176 | DESIGN.md §5.4: a literal 30 s limit would always fail large images on slow connections | B7: timeout means 30 s without progress; F11 keeps "30 s timeout (B7)". |
| R177 | DESIGN.md D44: no background timer (B9), so deletion can only run while the panel is open | F13: history-off data no longer used after 24 h and deleted at the next opening. |
| R178 | DESIGN.md §8.6: a fixed `report.txt` name loses its link to its CSV | F8: time in the file name, `_partN` only with several parts, report named after the CSV. |
| R179 | DESIGN.md D48: Excel in semicolon regions may misread `64.80` | F14 separator option and F8 analysis CSV: decimal commas with semicolons, text only. |
| R180 | DESIGN.md D51: storage services often send images as `application/octet-stream` | F11: the first bytes decide; the declared type must be an image or generic binary type, never HTML, JSON or text. |
| R181 | DESIGN.md D49: parts are what let a resume keep finished work | F11: ZIPs split into parts on every route, including a chosen folder. **Also changed B4.** |
| R182 | DESIGN.md D56: Chrome ends the click's access when the tab leaves the store or closes | F1: new edge case — the job pauses; resume by clicking the icon again or giving lasting access to that store. |
| R183 | DESIGN.md D62: going back to an older release after a database upgrade fails with `VersionError` | F0: new edge case — message, no jobs, nothing deleted. |
| R184 | M0.5 spike 17: a plain `<img>` in the panel sends the user's `SameSite=None` cookies, and all cookies once we have access to the site | P9 and F10: previews load only with `crossorigin="anonymous"` or through our own cookie-less request; otherwise "preview not available". |
| R185 | M0.5 spike 3: the downloads API needs no site access, and Chrome's downloader sends `SameSite=None` and `Lax` cookies, not `Strict` | P9 exception, F10's "Save the way 'Save image as' does" offer and F11's no-access fallback say which cookies go; the spike tags are gone. |
| R186 | M0.5 spike 7: Chrome doesn't refuse the probe in a PDF tab | B5 S0: a PDF is recognised by the document type the probe reports. |
| R187 | M0.5 spike 6: Chrome doesn't block `http://` images from the panel | F11: the "try `https://` once" fallback is gone; the manifest marks images fetched over plain http. |
| R188 | M0.5 spike 18: the service worker can close the panel and capture at full width; the click's access survives | F12: new "Capture at full width" option for full page and visible part; how the result is saved without the panel is left to DESIGN §10.5. |
| R189 | M0.5 spike 4: a 1 GB blob saves in about 9 s and finishes even if the panel closes; one unexplained run where every blob download failed at the start | F11 downloads API rules: the "panel closes → download fails" rule corrected; an interrupted part is retried once with a fresh blob URL. |
| R190 | M0.5 spike 15: `cdn.shopify.com` lets any page read its images, and converts the format by what the request accepts | F9: no access prompt for the CDN; "original quality" explained; B11 adds two image checks on matrix stores. |
| R191 | First spike run recorded (`docs/spikes.md`) | B13 spike list: answers marked for spikes 1–7, 15, 17–19; F12's part height cites spike 19. |
| R192 | M0.5 checks by hand in branded Chrome 157 (`docs/spikes.md`, runs 2–5) | B13 spike list: 1 (also after a short wait), 5 (pickers from the real panel, 1 GB in about 13 s), 6, 7 and 18 answered in branded Chrome; the manual-check pointers are gone. |
| R193 | Spike 19 run in branded Chrome: every size up to 126 MP worked | F12: part height 16,384 px confirmed; "graphics-card check pending" removed. |
| R194 | Spike 18, run 2: two frames refused for missing access, cause unknown; access also ends when the tab goes to another site | F12: a refused frame is retried once, a second refusal stops the capture with a message and keeps what it has. |
| R195 | DESIGN V126 kept full-width screenshots in IndexedDB, against F12's "saved straight to a file"; a service worker can't make a file address | F12, B4, B7, F11, B9, B14-7: full-width parts are stitched in an offscreen document and saved to Downloads at once; `offscreen` joins B9 (no install warning); new spike 20. Reason corrected by R197. |
| R196 | Spike 2 in branded Chrome: the Dawn demo store lets any page read `/meta.json` and `/products.json` | B11: store-matrix check of that header on the store JSON endpoints. |
| R197 | Spike 20: the service worker saved `blob:` addresses from the offscreen document up to 256 MB. It also saved `data:` addresses up to 89 MB on its own, so R195's reason ("a service worker can't make a file address") was wrong | B13: spike 20 answered. R195's decision kept by the user (2026-12-11): the offscreen route is about 3 times faster per part, reuses the panel's image worker, and has room for the largest parts; the service-worker-only route stays a known fallback (DESIGN D65). |
| R198 | Spike 16: zip.js loaded from its minimal entry (`lib/zip-core.js`) with `useWebWorkers: false` and `level: 0` started no Worker and compiled no WebAssembly under the extension's page rules; its main entry and prebuilt bundles carry both | B4 stack line; B13: spike 16 answered. DESIGN §9.3 names the entry and the release build checks it (§14.4). |
| R199 | Spike 16: zip.js keeps 2.4–2.7 KB per file until the part closes (8–14 KB passing through); 70,000 small files took the extension's process to about 1 GB | F11 ZIP rules, F9, B4: a part also closes at **10,000 files** (agreed by the user 2026-12-11). Parts therefore never need Zip64; it stays as a safety net. A job of many small images makes more parts. |
| R200 | Spike 16: writing a ZIP to a file is 2–5 times slower than building it in memory, because zip.js makes many small writes (70,000 files: 263 s against 52 s) | No SRS text changes; DESIGN §9.4 collects writes into 4 MB (tested: 52 s; 1 GB of images 31 → 65 MB/s). |
| R201 | Spike 16 could not try 7-Zip (not installed on the test PC) and reached Explorer through its programming interface, not "Extract all" | B11: manual QA opens our ZIPs in 7-Zip and with "Extract all" (DESIGN §13.10). |
| R202 | Store matrix (`docs/MATRIX.md`, 2026-12-11): all 25 Shopify online stores checked send `Access-Control-Allow-Origin: *` on `/meta.json`, `/products.json` and `/collections.json` | B11: R196's check answered; where the matrix lives and its open slots. DESIGN §12.3: catalog requests to those addresses go on when the click's access ends (V141). |
| R203 | Store matrix: four large stores all reported exactly 25,001 products in `/meta.json` | F2: a count of 25,001 is shown as "more than 25,000"; F5 planning: the panel says at the start that the page cap will be reached. F2's `/meta.json` note: 16 keys on all 25 stores. |
| R204 | Store matrix: a store reporting 324 products returned an empty `products.json` twice, which F5 would have called "publishes no products" | F5-FB: "no products" only when the reported count is 0 or missing; otherwise "reports N products, but its product list came back empty", and the fallbacks are offered. |
| R205 | Store matrix: 8 stores set `Shopify.country` to the requester's country (`PK`), not their own | F2: shown as "Country the store detected for you". **Corrected by R215.** |
| R206 | Store matrix: currency, address and `Shopify.country` changed with the requester's country | B13: spikes 10 and 11 record the requester's country and whether cookies were sent. |
| R207 | Store matrix: JPY prices in `products.json` have no decimal part (`"1500"`) | F5 facts table gains the example; no rule changes (B7 already keeps prices exactly as received). |
| R208 | Spike 8: 100 pages from the panel at 2–4 parallel requests, all 200, with and without cookies (one store) | F5 facts row answered; the limiter stays as designed. B13 answered. |
| R209 | Spike 9: tokenless GraphQL worked from the panel on 2 of 2 online stores (tags too, without a token) and on 0 of 2 Hydrogen stores | F5-FB (a): one try on a headless store, then (b); tags kept when returned, blank when refused; S4 updated. Supersedes R17. B13 answered. |
| R210 | Spike 10: a market prefix and `?currency=` both change `products.json` prices | F2 market row answered; catalog loads use the prefix, never `?currency=`. B13 answered. |
| R211 | Spike 11: cookie-less `/cart.js` matched the prices' currency in 6 of 6 checkable cases; the store with an empty list answered in the requester's currency | F5 step 0's method confirmed; the F5-FB empty-list message adds "It may not sell to your country." B13 answered. |
| R212 | Spike 12: `products.json` is newest published first, ties by id; its `updated_at` is the time of the response | F5 step 4 defines Store order; F5 output and B10 never take `updated_at` from `products.json`. B13 answered. |
| R213 | Spike 13: `.js` integer prices are 100 × the `products.json` price, JPY included | F5 converter divides by 100; "price unconfirmed", its F8 gate and its `report.txt` line removed; a mismatch found in enrichment is reported. Supersedes R56. B13 answered. |
| R214 | Spike 14: a language prefix translates titles, never handles; translated Arabic titles came wrapped in invisible characters | F6 translated stores answered; F7 search ignores invisible format characters; F8 writes titles as received and counts those with the characters. B13 answered. |
| R215 | Spikes 8–14: 7 stores set `Shopify.country` to their own country (`JP`, `CA`, `AE`, `AU`, `GB`), so R205 was too strong | F2: "Market country for this visit". Corrects R205. |
| R216 | Spikes 8–14: no JSON request from the panel was redirected; 6 of 12 product pages were, to the visitor's own market | F4 step 7 and F7b request HTML pages under the viewing prefix; a page that still redirects is reported, never followed. |
| R217 | M1 planning: no public password-protected store was found, and no store challenges us on demand | B13 M1 "done when": S5 on a development store we own (matrix row 6); S6 on hand-made test pages. |
| R218 | M1 planning: Shopify's theme roles include `locked` (an unlicensed theme) and `archived` | F3 names the role only for `unpublished`, `development` and `demo`. |
| R219 | M1 planning: the theme list had no rule for adding an entry | F3: an entry needs its id seen on a store with its `schema_name` and its Theme Store page read, dated; M1 ships themes only. |
| R220 | M1 planning: F2's revisit needs saved profiles; F0–F3 need no jobs | B13: M1 adds F0, the v1 database, the history setting and saved profiles; the job engine, and resuming a job paused under an older version, move to M2. |
| R221 | M1 slice A: F0's opt-in question must name the update host, which is chosen in M3 | F0 and B13: the welcome page ships in M1 without the question; it arrives with F15 in M3, and until then the setting stays off. |
| R222 | M1 slice B: B5 named Shopify signals loosely ("CDN, checkout links"), and the probe can't see a response header | B5 S4: the signals and their strength, from the store matrix and pages checked in a browser on 2026-12-11; Shopify's marketing files excluded; the `Powered-By` header confirms only once a request is made. |
| R223 | M1 slice B: matrix row 11 (`shopify.github.io/buy-button-js/`) is Shopify's documentation page — it names the script in example code but loads no Buy Button | F2 Buy Button row and B13: the documented address `sdks.shopifycdn.com/buy-button/` is used; a real site that embeds a Buy Button is still needed (store matrix v1.2, row 11 now a gap). |
| R224 | M1 slice B: "a `/admin` page" would label any site's admin pages as Shopify's | F2 admin row: `admin.shopify.com`, or `/admin` with a Shopify signal. |
| R225 | M1 slice B: Chrome refuses a blank tab in the same words as a page without access, even after a click | B5 S0: a page still refused right after a click on it, once loaded, is S0. |
| R226 | M1 slice B: Shopify's consent API on `window.Shopify` holds visitor tokens | F2 step 1: its presence is a signal; the probe never reads inside it. |
| R227 | M1 slice B: `Shopify.currency.rate` is a string on a live store | F2 step 1 records it. |
| R228 | M1 slice B: measured how activeTab behaves while a page loads | F1: a once-a-second status check while waiting; a click in the first moments of a page load loses its access, and the panel says to click again. |
| R229 | M1 slice C: moving around a store would ask `/meta.json` again on every page | F1 step 2c: the answer is kept per site while the panel is open (up to 20 sites); a click, "Scan anyway" or "Try again" asks afresh; a check that couldn't be made is never kept. |
| R230 | M1 slice C: a store page whose `/meta.json` is missing, refused or changed had no state | B5 S3: still S3, with the reason shown; the profile comes from the page (F2 edge case). |
| R231 | M1 slice C: `redirect: "manual"` hides a redirect's target, so "a redirect to `/password`" can't be seen | B5 S5: a redirect while the tab itself shows `/password`; any other redirect gets DESIGN §5.5's message, or S4 on a headless page. To confirm on the development store. |
| R232 | M1 slice C: "offer retry later" and being offline had no defined behaviour for the store check | B5 S6: a "Try again" button that waits out a running 429 wait; F1 step 2c: offline → checked again by itself when Chrome is back online. |
| R233 | M1 slice D: the home-page fallback was tied to headless stores, which never carry Shopify's object in their home page (store matrix) | F2 edge cases: the home page is read only when `/meta.json` shows an online store and the page gave no `Shopify.shop`; JSON values only, under the viewing prefix (DESIGN D67); never for S4. |
| R234 | M1 slice D: the profile's sources were named "probe / meta / HTML", with no rule for which one wins | F2 step 3: sources page / meta / home; store facts from `/meta.json`, visit facts from the page, else the home page. |
| R235 | M1 slice D: "source on hover" can't be reached by keyboard or touch (B8) | F2 acceptance: each value names its source next to it and on hover. |
| R236 | M1 slice D: "saved on each visit" didn't say what a visit is, and identical revisits would pile up | F13: a visit is a fresh store check; an unchanged profile only moves the newest snapshot's `lastSeenAt` (added to B10's Snapshot), which "as of" shows. |
| R237 | M1 slice D: a revisit whose check gives no profile (S5, S6, offline) had nothing to show | F2 step 4: the saved profile stays on screen, labelled "as of". |
| R238 | M1 slice D: history on by default needs a way to turn it off and to delete it before M6 | B13 M1: a History section in the panel — the setting, the number of saved stores, "Delete all history" with a confirm step; one-store delete, the list, export and import stay in M6. |
| R239 | M1 slice E: F3's labels left four cases open — a null or a missing Theme Store id, both "no id" rows at once, an id not in our list, a theme with only the merchant's name | F3 labels: "no Theme Store id" means null and a missing field claims nothing; "Custom theme" replaces "Installed outside the Theme Store"; wording for an unlisted id and for a name-only theme. |
| R240 | M1 slice E: "vX → vY" didn't say how versions compare or when the 60 days start | F3 Update available: dotted numbers only, the store's older; 60 days from the start of `checkedAt` (UTC). |
| R241 | M1 slice E: a label from our list had no source to name (F2 acceptance, R235) | F3 labels: our list is named as the source, with its check day; the link "Theme Store page" opens a new tab with no referrer. |
| R242 | M1 slice E: a real headless store has no `window.Shopify`, so no profile card carries the S4 label | F3 labels: the view shows "Headless — no Online Store theme" itself; cards on that view show no theme lines. |
| R243 | M1 slice E: the first theme list's contents weren't recorded | F3 Our theme list: Dawn 887, Modular 849, Horizon 2481, read on 2026-12-14 (`docs/MATRIX.md`). |
| R244 | M1 live acceptance check (2026-12-14): our password-protected development store showed Shopify's generic password page — no `window.Shopify`, no store scripts — so the panel said "Not a Shopify store" | B5 S5: the store's password page is recognised by the probe: the path, a POST form to `/password` with a password field, and Shopify's `storefront_password` form type or its `shopify-s` / `shopify-y` meta tags. |
| R245 | M1 live acceptance check: "Renamed copy" showed on all 5 of the 9 online stores whose `schema_name` our list doesn't hold, among them themes named for the store itself (Francfranc's, Princess Polly's) | F3 labels: "Renamed copy" only when our list holds that `schema_name`. A copy of a theme sold outside the Theme Store (Turbo on Original's) is no longer named one either. |
| R246 | M1 live acceptance check: the closed development store answered `/meta.json` with 200 JSON and its details, not the 401 B5 assumed, so a theme's password page would have shown S3 | B5 S5 and F1 step 2b: the password page decides S5 before any request; nothing is kept for the next page; no catalog load starts on S5. DESIGN D69. |
| R247 | M1 live acceptance check: matrix row 6 was a gap | B11: the password-protected store is our development store (`docs/MATRIX.md` row 6). |
| R248 | M2 planning: our development store is password-protected, so Store Scan rightly won't scan it (S5); and only the Shopify CSV can be imported into Shopify | B13 M2 "done when", B11 and F8 acceptance: the Shopify CSV passes the upload tool's validator and re-imports on a development store we own; the analysis CSV and JSON pass read-back tests. The round trip's source store is chosen before M2's sign-off. |
| R249 | M2 planning: F7's stats panel and F7b aren't in F7's acceptance, and M6 already lists "stats"; M6 listed XLSX, which F8 puts in v1.1; a folder you choose is F11 (M4) | B13: the stats panel and F7b bestsellers move to M6; XLSX leaves M6 (v1.1, F8); M2's exports go to Downloads; F5's barcode and weight enrichment stays in M2. |
| R250 | M2 planning: recorded fixtures would put other businesses' text and image links in our repository | B11: recorded fixtures are scrubbed before they are written; raw answers never reach the disk (DESIGN §13.3). |
| R251 | M2 planning: the sample CSV from aansa-dev (M0) was never made | B13 M0 and F8: it is made at the start of M2's export work, before the CSV writer. |
| R252 | M2 slice A: resuming a job paused under an older version had no rule (R220) | F5 step 6: a scan whose saved place is in an older format ends with gaps, "Start fresh" only, its pages kept and labelled; one saved by a newer version is left untouched (DESIGN D70). |
| R253 | M2 slice A: "Delete all history" said nothing about jobs | F13: it deletes what existed when the user confirmed; a running scan or export finishes first and the panel says so; paused or queued jobs on that data are cancelled (DESIGN §7.2). |
| R254 | M2 slice A: a lowered request limit waited for the next job, though lowering only makes a job gentler | F14: a lowered request limit applies to running jobs at once; a raised one waits for the next job. Its acceptance says so (DESIGN §5.4). |
| R255 | M2 slice B: a 429 that doesn't clear was both S6 — stop (B5, B7) — and a pause (F5 "Repeated 429") | B5 S6 and B7: S6 for the connect check's one request, with "Try again"; inside a job it pauses, and the job resumes once by itself when the wait is over (DESIGN §5.4). |
| R256 | M2 slice B: F1 said a job pauses as soon as the tab leaves the store, though the store matrix showed catalog lists outlive the click's access (R202) | F1 edge case: the access ends once no tab is on the store and it has no lasting access; `products.json` and `collections.json` go on; `/cart.js`, page HTML and any request that fails then pause the job (DESIGN §12.3, D56). |
| R257 | M2 slice B: F5 said nothing of a password page met partway through a load | F5 step 3: loads are offered only on S3; a password page mid-load stops the load like a challenge — gaps, or failed if nothing was saved — with no automatic retry. |
| R258 | M2 slice B: the fallback cost rule (ask above 50 requests) could be read as covering a normal 100-page load | F5: the primary path (`/cart.js` and at most 100 pages) never asks; only fallbacks do. |
| R259 | M2 slice B: F5 had no rule for a page that fails after its retries | F5 step 2: it is reported and the next page tried; two failed pages in a row stop the load; a failed first page ends it with nothing saved (DESIGN D71). |
| R260 | M2 slice B live check: Denim Tears read to its last page gave 229 of the 331 products it reports; the panel showed "Complete" beside "229 of 331" with no word on why | F5-FB: a complete load whose count differs from the store's own says the store may count products it doesn't list to the user's country (`docs/qa/m2-catalog-live.md`). |
| R261 | M2 slice C: F5-FB said fallbacks are "tried in order", but not who starts them or what they produce | F5-FB "Running a fallback": the panel offers (a) and (b), (a) first; the user picks; each is its own load and snapshot, labelled with its source (DESIGN §5.1). |
| R262 | M2 slice C: the Storefront API's prices carry their currency, so step 0's `/cart.js` adds nothing there; its cursor paging can't follow the store's own order | F5-FB (a): its currency is its first priced answer's; another currency is left out and counted; id order, said in the panel (DESIGN §6.3). |
| R263 | M2 slice C: the fallback cost rule didn't say how the question is asked, nor what an OK covers when (b)'s count is known only after its files are read | F5 cost rule: a pause with the estimate and Continue; (a) errs high and always asks without a count; (b) asks again with the exact count (DESIGN §5.3). |
| R264 | M2 slice C: the report had no place for products the fallbacks couldn't read, left out, or read only in part | F5 acceptance: those three counts, the sitemap's own count, and "complete" only when the three are zero; a product too large for the API stops (a) (DESIGN §6.4). |
| R265 | M2 slice C: step 2's failed-page rule doesn't fit a cursor, which can't skip a page, nor `.js`, where a 404 only means one product is gone | F5-FB "Failures": (a) stops at its first failing page; (b) counts 404s without stopping, and two other failures in a row stop it (DESIGN D72). |
| R266 | M2 slice C: headless stores (S4), the main reason for (a), have no fallback offer yet | B13 M2: S4's fallbacks follow the online-store ones. |
| R267 | M2 slice C live check: (a) linked 52 of 510 variants on one store to the product's first image, which `products.json` gives them no link to; Storefront's variant image falls back to the first image, and the API has no other variant image field | F5-FB (a): every link to the first image is left blank (P1, DESIGN D73). Measured cost: 65 of 265 and 41 of 451 real links lost, no wrong one kept (`docs/qa/m2-fallback-live.md`). |
| R268 | M2 slice C live check: (a)'s prices came as `"120.0"` and `"1500.0"`, shorter than `products.json` writes them | F5-FB (a): two decimals, only adding zeros, said in the panel — as (b) does (DESIGN §6.2). |
| R269 | M2 slice C live check: 450 of 510 weights on one store came in part grams and were left blank without a word | F5-FB (a): weights that can't be converted exactly are counted on their own report line. |
| R270 | M2 slice C live check: snapshots from different sources write the same price and date differently, and leave different fields blank by rule | F13: prices compared as amounts, dates as moments; fields a source leaves blank by rule aren't compared across sources. |
| R271 | M2 slice D: F6 step 3's "merge into the catalog" contradicted F13's collection snapshot, and would add a partial set to a full catalog and make its "complete" untrue | F6 step 3: a collection load is a snapshot of its own, as F13 says (DESIGN D74); the missing-from-catalog line stays with F5 step 7. |
| R272 | M2 slice D: B10's Collection lacked what `collections.json` gives, and held the products loaded and the language, which belong elsewhere | B10: description, image and publish date added; products loaded live on the collection's snapshot, the language on its list. |
| R273 | M2 slice D: F6's request rules named the 50-request consent rule without saying what it covers | F6 request rules: it covers work across many collections (step 4); one collection's load is read like F5's own product list, which doesn't ask. |
| R274 | M2 slice D: "`all` is virtual" didn't say what happens when a store lists a collection with that handle | F6 edge cases: a listed `all` is labelled as every product, with the product list named as the complete way; it can still be loaded. |
| R275 | M2 slice D live check: on both stores the collections sitemap named exactly the collections of the list (14 and 7), so menu and sitemap discovery found nothing to add | F6 edge cases: v1 reads `collections.json` alone (DESIGN D75), reopened if a store shows a collection only in its menu or sitemap; the 404 rule kept for any collection load; B10's `foundVia` is `list` in v1. |
| R276 | M2 slice D live check: each collection load asks `/cart.js` to confirm its currency, so a run over every collection would ask once per collection | F6 step 4: the run confirms the currency once, at its start, and pins it for every collection; one collection's load still confirms its own. |
| R277 | M2 slice E1: F7 didn't say where the selection is kept or for how long; and switching to another tab and back rebuilt the store's view, which wiped the list's search, filters and sort (found by the accessibility check, which opens a tab) | F7 Selection: kept in memory per store while the panel is open, with the list's search, filters, sort and open product; closing the panel clears them (DESIGN D76). |
| R278 | M2 slice E1: F7's search didn't say how several words combine, or which marks "accent-insensitive" may drop — dropping every mark merges different Japanese and Hindi words | F7 Search: every word must match, in any field; fields never join; marks dropped only after Latin, Greek, Cyrillic, Arabic and Hebrew letters. |
| R279 | M2 slice E1: F7's date filters didn't say whose day counts; a product created at 00:30 in Pakistan is the previous day in UTC | F7 Filters: the day written in the store's own timestamp. |
| R280 | M2 slice E1: F7's sorts didn't say where products without the value go, how ties are ordered, or how titles with numbers sort | F7 Sort: missing values last in both directions; ties in store order; titles in the browser's language order with numbers in order. |
| R281 | M2 slice E1: "has variants", "image count" and "discount %" weren't choices a filter can offer | F7 Filters: variants one / more than one; images none / at least one / more than one; discount at least N %. |
| R282 | M2 slice E2: F6 step 4's run would have loaded every collection's products, with one `/cart.js` for its currency (R276), though the features that need it — the collection filter, "Collection order", export by collection — need only which products each collection holds | F6 step 4: the run saves only which products each collection holds, in collection order (DESIGN D77); no product data, so no `/cart.js` (R276's single request is dropped) and no pause when the tab leaves. What it feeds works over the loaded catalog; a product a collection lists that isn't loaded is counted and reported. |
| R283 | M2 slice E2: F7's collection filter and "Collection order" didn't say where their data comes from, or when the order can be chosen | F7 Filters and Sort: the newest finished run of F6 step 4, with each collection's count of loaded products, the time it was read and the products not loaded; "Collection order" only while a collection is chosen. |
| R284 | M2 slice E2: with the click's access to the store, Chrome sent the store's cookies with an `<img crossorigin="anonymous">` for the store's own address (end-to-end test, 2026-12-21; DESIGN V280) | F7 Thumbnails: only Shopify's CDN loads as an image; the store's own pictures are read by Store Scan without cookies, while it has access, and shown from what it read; any other host, or access ended, shows a placeholder. |
| R285 | M2 slice E2: "Formatted" was to load the store's own images in its frame, but a frame with no permissions can't show what the panel read as a `blob:` address (DESIGN V279), and an image loaded there could carry cookies as in R284 | F7 Detail view: the store's own images are read by Store Scan and put into the frame; the frame loads only from Shopify's CDN; links don't open; a style naming an address is dropped. |
| R286 | M2 slice F: F5's enrichment didn't say where what it reads is kept, or whether an enriched load is still the load it was | F5 Enrichment: it fills that load's own products, blanks only, each recording which values came from its `.js` and when; no new snapshot; the load's place, status and report in History stay; its enrichment report shows under it (DESIGN D78, user's choice 2026-12-21). |
| R287 | M2 slice F: "an estimated time at the current pace" has no pace before the first request, the question comes before any request, and "filtered or selected" didn't say which wins | F5 Enrichment: the request count before starting; above the setting the job asks before any request, with no time guessed; it acts on the selection when there is one, else on the products shown. |
| R288 | M2 slice F: F5 listed `inventory_management` among what `.js` adds, then said only barcode and weight are taken | F5 Enrichment: barcode, weight and stock tracking, each only where the list's is blank; prices compared only (R213). |
| R289 | M2 slice F: "per-product failures listed" didn't say which failures stop the run, or what happens when a handle now names another product | F5 Enrichment: a 404 is counted and the run goes on; another product behind the handle gives nothing; other variants are counted with "load it again"; two failures in a row stop it, what it filled kept; S6 stops it at once. |
| R290 | M2 slice F: an enriched load holds values the next load of the same store won't have until it is enriched too, so every enriched product would look changed (DESIGN D78) | F13: values enrichment filled are compared only when both snapshots have the product enriched. |
| R291 | M2 slice G: the CSVs in `docs/` came from another tool, not from aansa-dev's admin, so there is still nothing to lock the Shopify CSV to (R251) | F8 is built in two parts (user's choice 2026-12-22): **G1** the export job, the CSV writer, the analysis CSV, JSON, names, report and download; **G2**, once a real admin export is in `docs/`: the Shopify import CSV, its parts, the validator's result in the dialog, the migration warnings, and the report's links to the source store and oversized images. The collections list (F6) comes after them. |
| R292 | M2 slice G1: F8's gate named only the Shopify CSV, its acceptance any export | F8 Gate: every format needs "Export anyway" when the load isn't complete or the currency isn't confirmed. |
| R293 | M2 slice G1: the analysis CSV had no column for the barcodes and weights F5 fills, and nothing said what an unknown value looks like | F8 format 2: barcode and weight columns; blank when unknown; discount in whole percent and dates as the store's own day, as on screen (R279); both sources when enrichment filled something; one row for a product listed without variants. |
| R294 | M2 slice G1: "filtered / selected" didn't say in which order | F8 Scopes: filtered in the list's order, all and selected in the store's. |
| R295 | M2 slice G1: nothing said what a cancelled single-file export leaves, or what happens when a chosen product is gone | F8: nothing is saved before the whole file is built; a missing product is counted in the report and the export ends with gaps. |
| R296 | M2 slice G1: `report.txt` lists the products concerned, which could be all 25,000 | F8 report: at most 1,000 handles are named for each reason, then "… and N more"; the count is always whole. |
| R297 | M2 slice G2: the aansa-dev export still isn't here; the user chose to use the CSVs in `docs/` "for now" (2026-12-22) | F8 format 1: the format is locked to those CSVs and marked provisional, in the dialog and the report too. They use the older header names, so F14's default is Legacy for now. Their two "/ International" price columns are left out: they are one market's own prices. A real export replaces the sample. |
| R298 | M2 slice G2: "inventory columns blank" would leave the inventory policy and the fulfilment service blank, which Shopify's help lists as import errors | F8: `deny` and `manual`, Shopify's own defaults, on every variant row; tracker and quantity stay blank. |
| R299 | M2 slice G2: the sample repeats the product's description, vendor, tags and status on every variant row and puts picture rows between variants; Shopify's template does neither | F8: Shopify's template wins — product fields on the first row only, then variants, then further pictures. |
| R300 | M2 slice G2: Shopify's help says a blank cell overwrites a matching product's value with nothing | F8 Matching handles: the dialog and the report say which values an import would empty. |
| R301 | M2 slice G2: F8 said the user "sees the same errors", not what happens then | F8 Validation: nothing is saved until "Save anyway"; the report lists the problems and that choice. |
| R302 | M2 slice G2: "points at the source store's domain" missed relative links and pictures on cdn.shopify.com, where most stores' description pictures are | F8 Links back: both count, in `srcset` too. |
| R303 | M2 slice G2: "the dialog always shows" the migration warnings, but only one format can be imported | F8 dialog: they are shown with the Shopify CSV; the other formats say Shopify can't import them. |
| R304 | 2026-12-22: the user added the admin's own export of all products (100 products, 237 rows, 63 columns) | F8 format 1, F14: the format is locked to it and no longer provisional; it replaces R297's sample. It writes the older column names, so Legacy stays the default; `true` / `false` in lower case; one `Variant Barcodes` column; no quantity column. |
| R305 | The real export puts image n on variant n's row; F8 said image rows come after all variant rows | F8 Row order follows the export. |
| R306 | The real export writes an apostrophe before SKUs and barcodes of digits only, and weights with decimals. In the 103 variants with a SKU that are also in the store's public data, the SKU is the same without the apostrophe; Shopify's help asks for grams without decimals | F8: SKUs and barcodes exactly as the store has them, no apostrophe (P1); whole grams. |
| R307 | `Variant Barcodes` holds several barcodes, split by `;`, with an optional `type:` before each | F8: ours is always one, so those signs in a barcode are escaped with a backslash, as Shopify's help describes. |
| R308 | Columns Store Scan can never fill (cost, SEO, category, tax code, stock tracker) empty a matching product's values on an overwriting import; leaving the columns out should keep them. The warning didn't name tax codes, or barcodes, weights and alt text that weren't loaded | F8: the columns stay, blank (user's choice 2026-12-22, DESIGN D79); the dialog and the report name what such an import would empty. Gift card is blank too, but whether an import changes it isn't known (DESIGN V314). |
| R309 | M2 slice G3: F6 didn't say what "products loaded" counts: a collection's own load, the product → collections run, or both, nor what a collection never loaded shows | F6 Collections export: both, under the list's market prefix; a full reading first, then the latest; with "all products loaded" and when. Never loaded is blank. |
| R310 | M2 slice G3: F6's acceptance wants the store's count beside the loaded one "with any gap explained"; in a list that is one per collection | F6 Collections export: the report names the collections whose store count differs, and those not read in full. |
| R311 | M2 slice G3: F8's file names and gate rest on a currency, and the collections list has no prices | F8 format 4: no currency in the name; the gate asks only when something of the list is missing. |
| R312 | M2 slice G3: the list is "needed for migrations", but public data doesn't say which collections are automated, and Shopify doesn't import collections from a file | F6 Collections export: the dialog and the report say both. |
| R313 | M2 slice G4: Shopify's help page says more about the "Collection" column than F6 did: on an overwriting import a name there takes the product out of its other hand-picked collections, a blank changes nothing, and some collections refuse products | F6 Migration warnings: the dialog and the report say so. Read on the page, not yet tried in a store. |
| R314 | M2 slice G4: "smallest by product count" (R62) didn't say whose count; the store's own is often wrong (R48) | F6: the count found by the product → collections run; for a collection not read to its end, the larger of the two. |
| R315 | M2 slice G4: the column can't be filled before F6 step 4 has run, and a partial run can pick another collection | F6, F8 gate: no export with a rule and no finished run of the same market; "Export anyway" for a partial one. |
| R316 | M2 slice G4: where the column goes, and what it holds for products in no collection, nameless collections and shared names | F6, F8 format 1: last, on the first row; blank; never chosen; named in the report. |
| R317 | M2 acceptance check: R248 left the round trip's source store open | Shopify's own Dawn demo store (matrix row 1): public, small, and used by M2's earlier live checks. Three of its products go into our development store and are deleted afterwards (`docs/qa/m2-acceptance.md`). |
| R318 | The tests for the coverage limit: F5 didn't say what a sitemap product file that can't be read means for the report, and such a load was shown as complete | F5 acceptance: counted, named and never "complete" — how many products the file listed can't be known. |
| R319 | M3 slice A, looking up how Shopify addresses extension files: F4 matched on the uuid, but Shopify staff say every uploaded version gets a new one (community.shopify.dev, 2025-08-26; confirmed in Shopify/cli issue 4567) | F4 signal 2: the handle without its number, or a file name. A uuid in the list is refused. |
| R320 | M3 slice A: "≥2 signal types" would have made an app High from one script seen twice — on the page and in Shopify's own list of app scripts | F4 matching: they count once; which signals are strong and which weak is written down. |
| R321 | M3 slice A: "loaded" can be untrue — a consent tool keeps a script on the page without loading it | F4 matching: the evidence says "Script or file". |
| R322 | M3 slice A: what an entry in the app list may rest on wasn't said (F3's themes had a rule) | F4: facts read at their source, with the day. 17 entries so far; TikTok's pixel, Shopify Inbox, Privy and PageFly wait for a source or a store that shows them. The "top 50" of M3 is still to come. |
| R323 | M3 slice A: F4 and F15 allowed bounded regexes in the app list, which need a worker and a watchdog | F4, F15: plain text only (DESIGN D80). Regexes stay for the user's own URL rules (F10). |
| R324 | M3 slice A builds signals 1–5 and the two looks | Still to come in M3: pixel frames (signal 6, once a store shows their address), other pages (signal 7), exporting "Unrecognised", saving the raw signals, and F15's updates. The panel says its result is from this page only. |
| R325 | Live check of M3 slice A (2026-12-23): the pixel frames' address pattern was open | F4 signal 6: the pattern, seen on five stores. |
| R326 | The same check: TikTok's pixel, left out by R322 for want of a source, is loaded by several stores | It is in the list; so are second addresses of six apps, seen beside the first. 18 entries, 10 of them confirmed on a live store. |
| R327 | The same check: on two of six stores a reviews app loaded only on the product page | Nothing changes: it confirms that signal 7 (other pages) is needed. Until it is built the panel says its result is from this page only. |
| R328 | M3 slice B: which GitHub account hosts the list isn't decided | F0, F15: a version without an address or a key asks no question, offers no check and makes no request; the panel says updates aren't set up. |
| R329 | The same slice: Chrome adds `Origin: chrome-extension://<id>` to the request | F15, F0: the host also sees that Store Scan asked. The id is the same for everyone, so it names no user; the question says it. |
| R330 | The same slice: "at most once a week" didn't say whether a failed check counts | F15: it does, from the start of the check, so an unreachable host isn't asked at every opening. Offline nothing is sent, so nothing counts. "Check now" doesn't wait. |
| R331 | The same slice: when an accepted list takes effect | F15: from the next opening, so a page's result never changes halfway. The panel says which version is in use until then. |
| R332 | The same slice: F15's last acceptance item needs F13's comparisons | It is checked in M6, when they exist. The other two are checked now. |
| R333 | The user chose the account that hosts the app list (2026-12-23) | F15: `Aansamubeen456`; the host the question names is `aansamubeen456.github.io`. Updates stay off until the user has made the signing key (R328). |
| R334 | The user chose this project's own repository for the list, not a separate one (2026-12-23) | F15: its public site holds the list only, from a branch of its own. The repository, and so the code, has to stay public while any copy uses updates; the user was told so before choosing. |
| R335 | App list version 3: many makers show their snippet only after signing in, so R322's rule kept real apps out | F4: an address may also rest on the maker's own script file, or on a live store that loads it from the maker's own domain or an extension with the app's name. Names, makers and links still come only from their source. |
| R336 | The same list | 69 entries, 61 of them met on a live store; every source is in `docs/qa/app-list-v3.md`. They are the apps the check met, not the 50 most used: Shopify Inbox, Privy and PageFly still wait. Kinds without a category of their own (payments, shipping, wishlists) show as "Other". |
| R337 | M3 slice C builds signal 6 from the addresses seen live (R325) | F4: a pixel is listed once per id, as "App pixel" or "Custom pixel", with a line saying its number doesn't name the app. What follows the id in a frame's address is the page the user is on, so it isn't shown. |
| R338 | The same slice: F4 didn't say when signal 7 runs. The user decided it on 2026-12-23 | F4: only on a button, never by itself (D83). It costs a store three requests, or five when its sitemap is needed; what was read is kept while the panel is open. The panel says its result is from this page only until then, since some apps load only elsewhere (R327). |
| R339 | The same slice: a page can link to no collection, and D75 left the collections' sitemap unread | F4: `/collections/all`, which Shopify gives every online store. On a headless store the collection page is then listed as not read. |
| R340 | The same slice: evidence from another page looked like the open page's | F4: each line of evidence seen only on another page names it; the count says "on the pages read" once there is one. This replaces R324's "from this page only", which now shows only while no other page was read. |
| R341 | The same slice | Still to come in M3 for F4: exporting "Unrecognised" to a file and saving the raw signals with each result. Signals 6 and 7 haven't run on a live store. |
| R342 | M3 slice D saves the raw app signals: they are one page's, not a store's | F4 "Change tracking", B10: kept page by page, with how and when each was read and which names it was asked for. |
| R343 | The same slice: F13 adds no snapshot for a visit whose profile is unchanged, so an app added or removed would have overwritten the only record of the earlier state | F13: another set of High or Medium apps on the same page starts a new snapshot; what is compared, and when, is stated there. |
| R344 | The same slice: a page's address can be the visitor's own (an order, an account), and a pixel's address holds the address of the page it is on | F4: only home, product and collection pages keep theirs; a pixel's is cut after its version (R337). The store's own files are left out: no app list can name them. |
| R345 | The same slice builds the "Unrecognised" export; F4 didn't say what the file holds | F4 "Unknown": what is in it and what isn't. It is meant to be sent to us, so it doesn't name the store (agreed by the user, D84). |
| R346 | The same slice: the panel says "send it to us", and there is no address to send it to yet | Open: a support address or page is needed before release. |
| R347 | The same slice | F4 is complete in M3. Its comparison of two visits, and history's export, come with F13 (M6). Apps that load only after a cookie choice can read as added or removed between two visits; the comparison has to say so. Signals 6 and 7 still haven't run on a live store. |
| R348 | M4 planning: F9–F11 are too much for one step | M4 is built in slices: **A** the catalog's images as ZIP files; **B** conversion and resizing; **C** single files, a folder you choose, access to other sites, "Retry failed"; **D** the page image scan (F10); **E** its picker, area, selector, auto-scroll and URL rules. |
| R349 | M4 slice A: F9 wanted a sentence in the manifest, which is a CSV | F9: the dialog and the report say it. |
| R350 | The same slice: F9's example names (`01.jpg`) and F14's default ("Original names") disagreed | F9, F14: the store's own names are the default; the template `{position}` gives F9's. F14 gets the rows "Name template" and "Folders in the ZIP". |
| R351 | The same slice: a ZIP's paths grow when it is unpacked | F11: at most 100 characters inside a ZIP, so a path unpacked in the job's folder normally stays within Windows' 260. |
| R352 | The same slice: F9 didn't say what Pause, a lost connection, a store that stops us, or Cancel does to a half-built ZIP | F9 "When images fail" and "Resume". |
| R353 | The same slice: what isn't saved yet | Images on another site than the store's or Shopify's CDN (they need F11's access question, slice C) and SVG drawings (they need F10's cleaning, slice D) are skipped and listed with the reason. An image over 100 MB is listed as failed, not asked about. An image that redirects is listed "this image moves to another address". |
| R354 | The same slice: F8's Shopify CSV export | It offers "Save these products' images…" for the products it exports, as F9 asks. |
| R355 | The same slice: still open | No live store was asked for images yet. F9's acceptance (a 2,000-image job resumed after the panel is closed) holds in tests with made-up answers; by hand on a store it belongs to M4's manual check. |
| R356 | M4 slice B: F11 didn't say what "max dimension" does to a type Chrome can't write | F11: with the file type "as sent", a GIF, AVIF, BMP or ICO isn't made smaller, and says so. Turning it into a PNG would change a type the user asked to keep. |
| R357 | The same slice: a photo's rotation is one of the details a converted file loses | F11: the new file is turned instead. |
| R358 | The same slice: Chrome doesn't refuse a WebP over 16,383 px a side, it cuts it off without a word | F11: such an image is saved unconverted, with the reason. Every converted file's size is checked before it is saved. |
| R359 | The same slice: F14 had the quality and the background, but not the choices they belong to | F14: the rows "File type" and "Longest side". The dialog keeps what was chosen, as it does for names and folders. |
| R360 | The same slice: is a job "finished with gaps" when some images couldn't be converted? | No: every image was saved. The dialog says beforehand that animated ones stay as they are; the manifest and the report name each one, and count them. |
| R361 | The same slice: still open | SVG → PNG waits for SVG saving (slice D). No real HEIC file was tried: Chrome has no decoder for it, and it is kept as it came like a TIFF, which was tried. No live store was asked yet. |
| R362 | M4 slice C: F11's "ZIP (default for >1 file)" left one image open | F11: one image, used once, is saved as it is, whatever the setting. One image that several products use still goes in a ZIP, with a folder for each. |
| R363 | The same slice: "If denied" spoke of the whole job | F11: only the images on the refused sites are downloaded by Chrome, beside the ZIP with the rest. Each is saved once, however many products use it: every copy would be another request, with the user's cookies. An SVG saved so counts as not saved and can be deleted: it was never cleaned (F10 "SVG safety"). |
| R364 | The same slice: refusing Chrome's question was the only way to say no to other sites, and it still sends them a request with cookies | F11: the dialog names the sites, and "Leave them out" is a choice beside "Save those too". Images left out are listed as "on another site" and never offered again. |
| R365 | The same slice: in a folder the user chose, nothing keeps two jobs of one minute apart (Chrome does so in Downloads) | F11: the second gets `-2`, so nothing there is ever written over. A paused job keeps its own folder when another is chosen meanwhile. |
| R366 | The same slice: a long store address and collection name could use up the 150 letters | F11: at most 40 letters for the store and 32 for what is saved, which leaves at least 45 for the image's folder and name. |
| R367 | The same slice: F11 names "Retry failed" and says no more | F11: a new job with only the images that failed, into the first job's folder, its files named `…_retry`, `…_retry2`. It isn't offered for images left out on purpose, bad addresses or SVGs. Beside it, "Let Chrome save n of them" for those a second try can't help: refused, moved to another address, or over 100 MB. |
| R368 | The same slice: can a file Chrome downloads itself be stopped before it is saved, if it isn't an image? | No, F11 stays as it is. Chrome has an event for it, but listening to it makes Chrome drop the file names that this and other extensions ask for (measured). So the type is checked afterwards, and the job's row offers to delete what isn't an image. |
| R369 | The same slice: F11 and F14 promise a list of sites with Revoke, and Settings is M6 | F14: until then the list is in the panel, shown only while there is a site in it. |
| R370 | The same slice: still open | Tests can't click Chrome's own permission question or folder picker, so both are to be tried by hand with M4's manual check, as is "Ask where to save each file". "Give lasting access to this store" (DESIGN D56) isn't built: a paused job is shown only beside its store, where a click on the icon already gives access. No live store was asked yet. |
| R371 | M4 slice D: F10 matches the same image across the page by "tested URL-rule presets", which come with slice E | F10: until then only Shopify's size parameters and size names are ignored, on `cdn.shopify.com` and a store's `/cdn/shop/`. On any other site two addresses that differ are two entries; if their bytes are the same they are still saved once. |
| R372 | The same slice: "Measure sizes" would need access to other sites | F10: it measures what Store Scan can read by then (the page's own site, Shopify's CDN, sites with lasting access) and says how many it can't. Asking for access is for saving only. Nothing is decoded: a file's first bytes hold its size. |
| R373 | The same slice: how long a list lasts, and what counts as a change | F10 "What the list represents". The selection is kept with it, also across rescans. |
| R374 | The same slice: SVG product images were skipped (R353) | F9, F10, F11: they are cleaned and saved like a page's. This ends R353's second half; the first ended with slice C. |
| R375 | The same slice: DESIGN's cleaning took out every `<style>`, and many drawings get their colours from one | F10 "SVG safety": it stays when it names nothing outside the file. Limits added: 5 MB, and 200,000 drawn parts, because a tiny file whose icons point at each other can draw millions and freeze the panel. |
| R376 | The same slice: most icons are coloured by the page's CSS, and would all be black | F10: the page's `fill`, `stroke` and `color` of a drawing are written into the file. Rules deeper inside it are not, so the note stays. |
| R377 | The same slice: "images the page itself loaded" isn't always known | F10 "Previews". The page is never asked to remember more: that would change the page. |
| R378 | The same slice: DESIGN had a job wait "until the page is back" for `blob:` images | F10 "Edge cases": they end with their page for good, so there is nothing to wait for. |
| R379 | The same slice: F11's "at the chosen scale" had no choice behind it | F11: a drawing's own size. F14 gets "Name template for a page's images", since a page has other words to name with than a product. |
| R380 | The same slice: still open (its first point is done with slice E) | Slice E: picker, area, CSS selector, auto-scroll and URL rules, with the manifest's "rewritten URL + rule". No live site was scanned yet: the tests use a made-up page with every kind of image F10 names. Pages inside the page (iframes) are said, not read (F1). |
| R381 | M4 slice E: F10 has the user click "a gallery/section", but what lies under the mouse is often a link, or one picture of it | F10 "Pick element": what may show an image is found through what covers it, and the arrow keys widen or narrow the choice. |
| R382 | The same slice: which images an area has, and whose the page's icons are | F10: those at least partly in it, whatever the page is scrolled to; images that aren't shown are in no area. Icons and sharing pictures are in no part of the page, so only "Scan page" lists them. |
| R383 | The same slice: what happens to the list while the user is still choosing | F10: it stays until the page is read again. Leaving the page, or the page moving to another address of its own, ends the choosing. |
| R384 | The same slice: F10 says when scrolling stops, not what is listed then | F10 "Auto-scroll". Known limit, said beside the choice: a page that removes images again once they are scrolled past lists only those still there. |
| R385 | The same slice: F10 leaves open which of several rules is used, and what "pages of a site" are | F10 "URL rules". |
| R386 | The same slice: presets ship "only after each is tested on real samples" | None was, so none ships: that needs live sites, and the user's go-ahead. R371 stands until then: addresses of the same picture are matched on Shopify's CDN only. |
| R387 | The same slice: which is the "one sample image" | F10: the first image of the job the rule is for. The others wait for it. Once a rule failed there it isn't tried again in that job, also after a pause; "Retry failed" tries it anew. "Try it on one image: 1 request" in the rule's form is for the user to see it work, and needs access to the site it leads to. |
| R388 | The same slice: `photo-300x200.jpg` may now be the large original | F10: the page's names stay. A name is given before anything is fetched, and must also be right for an image whose rule fell back. The manifest has both addresses and the real size. |
| R389 | The same slice: a rule that leads to another site, when the user leaves that site out or refuses access | F10, F11: the page's own address is used, and the manifest says why. Chrome's own downloader isn't tried for an address nobody has seen work. |
| R390 | The same slice: a page may forbid scripts, styles and HTML made from text (Trusted Types) | F10 holds: choosing works there, tried with a page that forbids all three. A page can still notice that something was added to it, but not what or by whom. |
| R391 | M4's building is done: still open | M4 is reached when "matrix sites pass manual QA". No live site was scanned yet: that needs the user's go-ahead. By hand as well: R370's points. |
| R392 | M5 planning: F12 is too much for one step | M5 is built in slices: **A** the visible part, to a file or the clipboard, with the options every screenshot has; **B** the full page: scrolling, stitching, page changes and their undoing; **C** area and element; **D** "Capture at full width". |
| R393 | M5 slice A: F11 gives each job a folder of its own; a folder for each single screenshot would only be in the way | F12 "Output": one folder per site. The name has the time to the second, so two never mix; in a folder the user chose, a second one of the same second gets `-2`. Nothing is written over. |
| R394 | The same slice: "recorded with the file", but a job record may not say what page it was (F12 "Privacy") | F12 "Scale": the file carries it as its pixels per inch (96 for each time the page's own size), so a program that reads it shows the page at its real size. Where the page's own ratio agrees with the measured one it is used, because it is exact: at 150 % the measured one came out as 1.501. |
| R395 | The same slice: where the caption goes, and a long address | F12 "Output": a white strip above the picture, which stays whole. The address takes up to four lines, then ends with "…"; the time is the user's own, with its distance from UTC. |
| R396 | The same slice: which quality a JPG has | F12: 90 %, fixed. The setting for images may be far lower, and text suffers first. |
| R397 | The same slice: "not kept in history unless the user chooses" | F12 "Privacy": nothing is kept, and no such choice is offered. The file's name is shown until the panel closes or the tab does. |
| R398 | The same slice: a page may move on, or the user may go to another tab, in the moment the picture is taken | F12: it is thrown away and the panel says so. The page has to be the tab its window shows. While Store Scan scrolls the page for F10, no screenshot is offered. |
| R399 | The same slice: still open | "Hide fixed elements in every frame" comes with slice B, which has the means to change the page, and will hold for the visible part too. No live site was tried, and Chrome's own side panel beside the page is checked by hand: the tests have the panel in a tab. |
| R400 | M5 slice B: "fall back to a visible-only capture" for a page that won't scroll where told | F12 "Stitching": what fits together so far is kept instead, marked `_incomplete`, and the panel says why it ends there. A page that can't be scrolled at all gives its one screen, which is the same as before; one that stops half-way gives more. |
| R401 | The same slice: "restart once" when content comes in above, but the first file may be saved already | F12 "Stitching": no restart once a file is saved, or it would be there twice. The second time, the picture goes on where the content is now, so nothing is missing or there twice; the warning stays, since what came in above isn't in it. |
| R402 | The same slice: "stops on any scroll, click or key" also at the very moment of a picture | F12: after each picture the page is asked whether it is still where it was and still ours. If not, that picture is thrown away. |
| R403 | The same slice: what "fixed" covers | F12 "Fixed and sticky elements": what is fixed to the window goes, except what is fixed inside a part that moves with the page, lies behind everything (a background), or holds most of the page. What sticks isn't hidden but put back in its own place in the page, or it would be missing. "In every frame" holds for the visible part too, the clipboard included. |
| R404 | The same slice: "animations and transitions are paused", which leaves a part that fades in half-way for good | F12 "Animations": only those without an end stand still. The others are waited for, 1.5 s at most. |
| R405 | The same slice: the window gets another width while a page is taken (the panel is dragged wider) | F12 "Scale": the same as another scale: begun once more, then ended. Another height does no harm. |
| R406 | The same slice: the name of a picture that ends early, and one that is as long as allowed | F12 "Output": `_incomplete` where something ended it; not where the user's own length does (F14), which the panel says. A page in one file has no `_part1`. |
| R407 | The same slice: still open | No live site was tried: "no seam or repeated strip on the matrix sites" is checked by hand, like the page beside Chrome's own side panel. What is inside other pages' frames (F1) moves as it likes. |
| R408 | M5 slice C: the F10 picker prefers a picture under the pointer to the link laid over it | F12 "Element mode": for a screenshot the topmost part is meant, whatever it is. The arrow keys take more or less, as in F10. |
| R409 | The same slice: "hidden after the first frame" would leave a header lying over the element in the first one | F12 "Element mode": what stays in place and isn't part of the element, or around it, is hidden from the first screen on. What stays in place inside it follows the rule for the whole page. An element that itself stays in place is taken where it is, and the page isn't scrolled. |
| R410 | The same slice: an element may be larger than what can be seen of it (a slider's row, a box with its rest cut off, a page wider than the window) | F12: the part that can be seen, and the panel says that some is missing. Store Scan opens nothing and scrolls nothing sideways. A box that scrolls by itself, picked as the element, is taken as it stands there; what is in such a box is scrolled to. |
| R411 | The same slice: "Copy to clipboard" for an element or an area | Not offered, as F12 "Output" has it: Chrome allows it only within a click in the panel, and here the last click is on the page. |
| R412 | The same slice: the pointer rests on the page after choosing, so menus and buttons there would show their pointed-at look | F12 "Page restore": while a picture of an element, an area or the whole page is taken, the page doesn't feel the pointer. A click, a key or the wheel still ends it. |
| R413 | The same slice: still open | No live site was tried. An element that goes from the page meanwhile ends the picture with what there is of it, and the panel says so. |
| R414 | M5 slice D: "Capture at full width" beside the buttons that are there already | F12: one more option of the screenshots, "Take it at the window's full width", for what is shown and for the whole page. While it is ticked, a part, an area and a copy can't be chosen (they need the panel), and a folder the user chose isn't used. |
| R415 | The same slice: the user clicks the icon while the picture is taken | F12: that ends it there. The panel narrows the page, so the rest would no longer fit what there is. |
| R416 | The same slice: two windows, and jobs in the panel that closes | F12: one at a time; a second one is refused with a message. Jobs pause as at any other closing (P7), and that is said before. |
| R417 | The same slice: another tab is brought to the front and stays there. With the panel open the user sees that Store Scan waits; without it, the page would begin to scroll by itself hours later | F12: five minutes, then it ends with what there is. |
| R418 | The same slice: B4 said the capture keeps the service worker awake by calling Chrome "every half second" | B4: it doesn't while it waits for the page to be shown: Chrome ended the service worker after about half a minute then (measured). So Chrome is called every 20 seconds as well. |
| R419 | The same slice: how long the result is kept for the next panel | F12: until a panel has shown it, its tab is closed, or Chrome is; in Chrome's memory only, never on disk (P3). It holds the file names, sizes and why it ended, no picture. If Chrome ends the service worker meanwhile, the page puts itself back, files already saved stay, and the next panel says that it was interrupted. |
| R420 | The same slice: still open | M5's four slices are built. No live site was tried, and this option has been used in the test browser only, with its real side panel (spike 18 tried the closing in branded Chrome). M5's own check, "full-page on 5 matrix sites, page restored", is still to be done by hand. |
| R421 | M6 planning: comparisons, history, statistics, settings and the store listing are too much for one step | M6 is built in slices: **A** the saved stores: what is kept of each, the space it takes, pins, deleting; **B** what changed between two loads; **C** what changed between visits, and saving a comparison as a file; **D** history backup and import; **E** product statistics and bestsellers (F7, F7b); **F** Settings with About (F14); **G** Web Store readiness. |
| R422 | M6 slice A: "deleting a store removes all its records" (F13), but its jobs stayed for a day and the diagnostics log named it for a week | F13: both go with it, also with "Delete all history". Jobs of a site that isn't a saved store (its page's images) stay for their day, and so does a job still running. |
| R423 | The same slice: what can be deleted by itself, and what a pin is for | F13: every load (product list, collection, collection list, which products each collection holds) can be deleted by itself; a visit only with its store. Only product lists have a Pin button, because only those are ever offered for clean-up. With history off nothing can be pinned: it goes after a day (R177). |
| R424 | The same slice, measured: Chrome's figure for the space used **grew** from 32 to 60 MB when everything was deleted, and stayed there | F13: Store Scan counts what it has saved, in the background, and says "about". A product that two stores or two loads share counts for each store, and once in the total; a load's confirm step says what deleting it frees. Before a load: the store's own count × the average size of its products in the last load, or 5 KB. |
| R425 | The same slice: where the offer and the number of product lists kept are | F13, F14: both in History, the offer also under the store's latest load. Changing the number deletes nothing. Data kept for a day while history was off is listed too and can be deleted at once; the panel no longer says "Nothing is saved" while history is off, as a load is, for a day. |
| R426 | The same slice: 80 % of what Chrome allows is only reached when the disk is almost full (DESIGN V325) | B7, F13: a warning also with less than 1 GB free, in History and beside "Load all products", counting what the load would add. Agreed 2026-12-28, DESIGN D88. |
| R427 | The same slice: still open | Slices B–G. Tried in the test browser only; the largest history timed was 88 MB (two loads of 25,000 made-up products). |
| R428 | M6 slice B: F13 let two loads of different markets or sources be compared, but a store can offer other products in another market, and a sitemap leaves some out that the product list has | F13: between such loads a product in only one of them is "only in the earlier/later load". With gaps, one missing from the older load is "not seen" too, and never "newly public". |
| R429 | The same slice: the table of changes left out variants that come and go, vendor, type, SKU, barcode, weight and the rest, though R290 speaks of comparing some of them | F13's table: "Variants" and "Other details". Variants of a product whose list was cut at 250 don't come or go; those products are counted. A compare-at price of `"0.00"` is none. |
| R430 | The same slice: "matched by image id, then URL" would make every picture new between two sources, whose addresses for one file differ; and each source writes a description in its own way | F13: by id, then by file name. Descriptions are compared only within one source, and the panel says so. |
| R431 | The same slice: a product that leaves a collection isn't "no longer public" | F13: "now in this collection", "no longer in this collection". |
| R432 | The same slice: F13 labels a load with its language, but a load keeps none | F13: the market prefix stands for it. |
| R433 | The same slice: F13 didn't say where a comparison is opened or whether it is kept | F13 "Where": under the latest load and in History; made from saved data only, and not saved. |
| R434 | The same slice: still open | Saving a comparison as a file, new and gone collections, theme and app changes: slice C. The badge "14 prices changed since your last scan" stays in the backlog (B13b). Tried with made-up stores in the test browser only. |
| R435 | M6 slice C: F13 said theme and app changes come from the saved visits, not what else is compared, nor what a missing value means | F13 "What changed between visits": the list of facts; the visitor's own and a previewed theme are left out; a value a visit didn't get is no change. |
| R436 | The same slice: a visit sees only the pages the user opened, so an app on another page than last time would look new | F13: newly seen only if no earlier visit saw it on any page, or one said it was gone; no longer seen only if none of the visit's pages shows it. |
| R437 | The same slice: F13's row for collections spoke only of new and gone ones | F13's table: also handle, title, description, image, published date and the store's own count. |
| R438 | The same slice: "only if both snapshots built membership" says nothing of a run with gaps | F13: a collection not read in full in both isn't compared for its products; the panel counts those. |
| R439 | The same slice: F13 didn't say where changes between visits are shown | F13 "Where": under the profile, against the visit before, and under each visit in History. |
| R440 | The same slice: the comparison file's choices and rows | F13 "Comparison export": all or the kind shown; one row per change; the currency beside prices only. |
| R441 | The same slice: a product that moved between collections has only an id in a membership run (D77) | F13: its name comes from the newest saved product list that has it. |
| R442 | The same slice: still open | The badge "14 prices changed since your last scan" stays in the backlog (B13b). Tried with made-up stores in the test browser only. History's backup and import are slice D's. |
| R443 | M6 slice D: F13 said the history can be exported and imported, not where, what the file is or what it holds | F13 "Backup": in the History section; one ZIP with every saved store. Named "Save a backup" and "Import a backup", as "export" already means product files (F8). |
| R444 | The same slice: a load kept for a day while history is off would become permanent through a backup | F13: whatever has a day to go is left out, not only what is past it (DESIGN §7.5 said the second). |
| R445 | The same slice: what happens to what is here already | F13: importing never replaces or deletes. The same visit or load is known by its id; a store in both keeps the first visit and the newer facts. |
| R446 | The same slice: an import that ends in the middle | F13: all or nothing. |
| R447 | The same slice: a damaged product must not become "no longer public" | F13: left out, and its load says it has a gap; half a collection list is no list, so it is left out whole. |
| R448 | The same slice: a backup from a newer Store Scan | F13: refused with its own message, apart from "isn’t a backup". |
| R449 | The same slice: a backup is a browsing record in one readable file | F13: the panel says it has no password. Encrypting it isn’t in v1: a forgotten password would lose the history. |
| R450 | The same slice: still open | F0’s "export your history" after a failed data upgrade isn’t built: the database has had one layout so far, so no upgrade can fail. It is due with the first release that changes the layout. F13’s acceptance list is now tested. A backup was only made of made-up stores in the test browser. |
| R451 | M6 slice E: F7 didn’t say which products the statistics are of, nor which price is a product’s highest | F7: of the products the list shows, and it says so; each product counts once, at its lowest variant price, for all three prices. What the store doesn’t say (no price, no availability) is counted apart. |
| R452 | The same slice: a single wrong date, year 1 or 9999, would draw thousands of empty months | F7: months from the first with a product to the last, empty ones too; dates outside 2000–2099 count as none. A table gives the same numbers in words. |
| R453 | The same slice: Shopify’s default robots rules keep crawlers off `/collections/*sort_by*` (web search, 2026-12-28) | F7b: a sorted page is asked for only when the user presses the button, one page for each press; never several in a row, never by itself. |
| R454 | The same slice: F7b didn’t say what an order read for some products does to the list | F7, F7b: the sort is offered once there is an order; each product shows its place; the others come last. It is kept while the panel is open and never saved. |
| R455 | The same slice: "hide the feature" would also hide it after a passing fault, and a page has product links that aren’t its list | F7b: the button goes only when the store has no such page or it names no product; otherwise "Try again". Only links in the page’s main part count, and the panel says when the order came from links. |
| R456 | The same slice: `var meta` on collection pages isn’t documented anywhere (searched 2026-12-28) | F7b stays as it is, with its fallback. Shopify’s documented Storefront API can sort products by best-selling and is already used for headless stores (F5-FB): a sturdier way, if the page’s data goes away. Not built. |
| R457 | The same slice: still open | The sorted page was only read from a made-up store in the test browser: whether real stores’ pages still carry that data is a live check, which waits for the user’s OK. |
| R458 | M6 slice F: F14 doesn’t say where Settings is | F14: a view of the panel, not a page of its own. A page would be one more place to follow what is changed in the panel, and one more tab. The page’s view stays behind it, so an open dialog or a running job loses nothing. |
| R459 | The same slice: F14 lists "Site access", "History" and the app list in Settings, and the panel had them already | F14: site access and the app list moved into Settings, which ends R369’s stopgap. The history stays on the panel’s front, where the saved stores are used from; Settings has its two settings and a button that goes there. The two settings are in both places and always agree. |
| R460 | The same slice: four rows of the table had no effect yet | Both "Ask before" limits (requests and file size), the description view and the appearance now do what they say; F14 says what the two limits cover. A lower limit than the few requests needed to find the number can’t hold those back: they are what the question is asked with. |
| R461 | The same slice: what the settings file holds | F14: every setting except the save location, which means nothing without the folder chosen on that computer, and the URL rules. The used CSS selectors aren’t in it: they say which sites’ pages someone worked on. |
| R462 | The same slice: DESIGN’s cap of 256 KB is smaller than a file Store Scan itself can write | F14: 3 MB. A hundred URL rules with everything at its longest make about 2 MB. |
| R463 | The same slice: does a file’s list of URL rules replace the list here? | F14: no, it adds to it. Replacing would delete rules without a word. The same rule in another form is replaced, and the list says so. |
| R464 | The same slice: F14 and F15 promise attribution for an Apache-2.0 app list we seed from | F14: nothing was seeded. Every entry of our app list was found at a source of its own (R322, R335, `docs/qa/app-list-v3.md`), so there is nothing to credit. If that list is ever used, its notice comes with it. |
| R465 | The same slice: how much of the log is shown | F14: the newest 100 entries, the newest first. The saved file has all of them, up to F14’s 1 MB and 7 days. |
| R466 | The same slice: what a reset leaves alone | F14: URL rules, site access, used selectors and the history. They aren’t settings, and each has its own way to be removed. |
| R467 | The same slice: "Follow system" and the formatted description | F14, F7: a colour chosen in Settings holds in the panel, on the welcome page and inside the formatted description’s frame, which takes nothing from the page around it. |
| R468 | M6 slice G: the manifest had no description | The Web Store shows one of at most 132 characters, and so does Chrome's list of extensions: "Save a website’s content: Shopify product data, images and screenshots. What it reads stays on your computer." It is B14 item 6's single purpose. |
| R469 | The same slice: a privacy policy is needed although nothing leaves the computer | Chrome asks for one, and for the kinds of data on the store's form, also when data is only kept locally (its user-data FAQ, read 2026-12-28). `docs/store/privacy-policy.md` says what is read, who gets a request, what is kept and how to delete it, and that the use of it meets the Limited Use rules. The form's "website content" and "web history" are ticked: the second for the history (F13). |
| R470 | The same slice: pictures of a real store would show its owner's content | The store's pictures come from a made-up shop with drawings of our own, never from a real one (F0's notice). The listing says that Store Scan isn't made by or connected with Shopify. |
| R471 | The same slice: the store icon filled its square | Chrome wants 96 × 96 drawn, with 16 clear pixels on each side, in the 128 × 128 file. Only that size changed. |
| R472 | The same slice: a first upload with a `key` is refused | A release has two ZIPs: the team's, with the key, and the Web Store's, without. The store's item has an ID of its own. When the team moves to it, everyone's history and settings move by backup and settings file (F13, F14). |
| R473 | The same slice: nobody could install Store Scan from its own documents | `docs/install.md` for the team, and a README that says what Store Scan is today. Chrome switches off an extension from a folder when Developer mode is off, so the guide says to leave it on. |
| R474 | The user asked for a friendlier design, as easy as the ShopScan extension's (2026-12-28). The panel showed every flow of a store in one long page: to reach the screenshots meant to scroll past products, collections and apps | B5: the store's name and state on top, then six tabs, one section at a time. Learnt from ShopScan's public pictures: tabs, a tile per app with a short line and a label, one clear button. Not taken: its name, logo, texts, colours, pictures and advertisements. |
| R475 | The new look: a hidden section can hold a job that waits for an answer, and the user wouldn't see it | B5: the tab has a mark, "…" while a job of it runs and "!" while one waits, also in words for a screen reader and on hover. Jobs and what was typed or chosen in a section go on as they were. |
| R476 | The new look: the evidence took more room than the apps | F4: folded under each app, with its number. Every result still has it, and the file of unrecognised apps is unchanged. |
| R477 | The new look: facts about how something was read (addresses, times, the way a picture is put together) stood between the user and the next button | Folded under "About this load", "About this list", "About screenshots" and "What points to Shopify". What is missing, what failed and what a button will cost stay in view (P1, P2). |
| R478 | The new look: the text was smaller than meant. Chrome's own style for an extension's pages sets 75 %, and nothing undid it | B8: 14 px text, 12.6 px for notes. |
| R479 | The new look: axe checks the contrast of text only, and only of what a test shows | B8: a test works out the contrast of every pair of the panel's colours, in light and dark: 4.5 to 1 for text and 3 to 1 for the edges of controls. |
| R480 | The requirements check (2026-12-30): "discount at least 20 %" left out products that are exactly 20 % off, or shown as 20 % | F7: the filter goes by the whole per cent the list shows and the file holds. |
| R481 | The check: a second load that missed pages took products out of the selection as "no longer in the store's list" (P2) | F7 Selection: only a load with nothing missing can show that. |
| R482 | The check: with a password page, a block, no internet or another address, saved products and their running jobs couldn't be reached. B5 asks to keep partial data, and didn't say that it must stay in reach | B5: the two tabs stay for what is saved or unfinished; nothing there asks the store. |
| R483 | The check: with history off, a load went a day after loading, though F13 says after its last use, and never said what a use is | F13: what counts. |
| R484 | The check: the file of unrecognised apps left out the words of the store's address as one, so `acme-bundle` stayed in at `acme-tees` | F4 "Unknown": the name in every way it is written, its single words, and the name the store gives itself. |
| R485 | The check: the report gave the store's own count for a collection but not for all products, so an unfinished load didn't say out of how many (P2) | F8 report: the count for every scope; also in the JSON file's header. |
| R486 | The check: pages that couldn't be read were named without the reason, which was saved | F8 report: by reason, in words, in the panel too. |
| R487 | The check: too large images, more than 3 options and the upload tool's warnings showed only in the report, after saving, though F8 checks limits "before export" | F8: the first two need "Save anyway"; the warnings show in the export's row. |
| R488 | The check: the report said the store's cart confirmed the currency of loads that never ask the cart | F8 report: what confirmed it. |
| R489 | The check: a Storefront API load under a market prefix named no country when the page gave none, and saved the default market's prices under that prefix (P8) | F5-FB: such a load is one of the default market, and says so. |
| R490 | The check: the store's card never showed F2's "oldest product date", and F2 didn't say which date, or what it means after a load with gaps | F2 Output: the earliest creation day, how many products it comes from, and whether some are missing. |
| R491 | The check: while a load waited or tried again, its row said nothing. B7's "slow-store note" didn't say when it shows | B7: what a running load says, and until when. |
| R492 | The check: products that only a collection showed were counted beside the filter and listed nowhere (F5 step 7) | F5 step 7: which are listed, with what, and how those without product data show. |
| R493 | The check: after a plain refusal (403) the panel offered no other way, though the API and the sitemap are other addresses that may still answer | F5 step 3 and the fallback table: a refusal is a reason of its own, not asked again; what was saved stays, and the other ways are offered. The same for collections, membership and enrichment, which stop and say so. |
| R494 | The check: headless stores (S4), the main reason for F5-FB, still had no catalog. R266 had put it off | B5 S4, F5-FB "A headless store's load": one button, both ways in one load, and what ends it. R266 is done. |
| R495 | What Shopify's documentation and Hydrogen's source say by 2026-12-30 (read, no store asked): Hydrogen passes `/api/{version}/graphql.json` on to Shopify by default since December 2025, and always since its April 2026 release; its sitemap names products; it doesn't answer `/products/{handle}.js` | R209's one try stays: 0 of 2 stores answered in 2026-12, but newer ones should. The sitemap alone will mostly give names without data there, so the load stops after three. **Not tried on a real store.** Sources: DESIGN V566, V567. |
| R496 | The check: a product listed with 250 variants was marked, and the rest never read. F5-FB named the way, but not how to be sure that both answers speak of the same market | F5-FB "Variants past 250": taken only when the API repeats the list's own 250. |
| R497 | The check: a load stopped at 25,000 products. F5-FB said "collections, then the sitemap", but until the sitemap is read nobody knows what is missing, or whether the collections are the cheaper way | The page-cap row and F5-FB "Products past 25,000": the sitemap first, then whichever way takes fewer requests (DESIGN D91, proposed). |
| R498 | The same: the cost rule didn't say what an OK covers when a load goes on after its own list | F5 cost rule: each further step is counted and asked about by itself; Cancel keeps what is loaded. |
| R499 | The same: the panel wrote "25,000 of 25,001 products", as if one were missing | F5 step 1: 25,001 is written "more than 25,000" in the panel and the report (R203). |
| R500 | The same: a load paused under the version before can't go on, since what follows the list has changed its saved place | No change: F5 step 6 has it ("Start fresh", its products kept). It touches loads of products and of one collection. |
| R501 | The check: F5 step 7's comparison with the sitemap was never built. The step didn't say who starts it, or where the products it finds go | F5 step 7: two buttons, one to compare and one to read what is missing into the same load (DESIGN D92, proposed). |
| R502 | The same: how long after a load may products be added to it? | F5 step 7: 24 hours, the rule for resuming (R53), and the loads it isn't offered for. |
| R503 | The same: products read later could be priced in another currency than the load | F5 step 7: the currency is confirmed first; if it isn't the load's own, nothing is added (P8). |
| R504 | The same: "complete" meant that every page was read, which is just what a shifted page gets past | F5 step 7 and acceptance: once a load is checked, the check decides. Comparisons, the selection and the export warning follow it. |
| R505 | The same: the cost rule didn't name this step | F5 cost rule: the check and the reading are each counted and asked about by themselves. |

## B13. Milestones (after SRS sign-off)

| M | Deliverable | Done when |
|---|---|---|
| M0 | SRS signed off, DESIGN.md (incl. whether upload-tool `packages/core` can run in the extension), store matrix, recorded fixtures, **sample product CSV exported from aansa-dev** (locks F8 headers and value formats; not made in M0, so made at the start of M2's export work, R251) | User approves |
| M0.5 | Technical spikes — the 19 questions in the list below; throwaway code, each time-boxed to half a day (at most ~10 working days; many share one test harness) | Each spike answers yes/no and updates the SRS |
| M1 | Skeleton, side panel, F0 install (its opt-in question comes with F15 in M3, R221), F1 connect, F2 profile with saved profiles (the v1 database and the history setting; comparisons stay in M6), a History section in the panel with the setting, the number of saved stores and "Delete all history" (deleting one store, the stores list, export and import come with M6's History screen, R238), F3 theme with the first theme list (R220) | S0–S5 shown correctly on matrix stores, S5 on a development store we own (matrix row 6); S6 on hand-made test pages — a 430, a challenge page, a 429 that doesn't clear (R217) |
| M2 | Job engine, including resuming a job paused under an older version (R220); F5 catalog, with its barcode and weight enrichment (F5-FB on headless stores, S4, came after the online-store fallbacks: R266, R494); F6 collections; F7 browser (its stats panel and F7b bestsellers move to M6, R249); F8 CSV/JSON export to Downloads (a folder you choose comes with F11 in M4, R249) | The Shopify CSV passes the upload tool's validator (the copied `validateFile` and its own `validate` command) and re-imports on a development store we own; the analysis CSV and JSON pass read-back tests (R248) |
| M3 | F4 app engine + fingerprint DB v1 (top 50 apps); F15 signing key and publishing process, and F0's opt-in question (R221) | Evidence shown, no lookup server; a signed test update is accepted and a tampered one rejected |
| M4 | F9–F11 images (catalog + any page), ZIP, conversion | Matrix sites pass manual QA |
| M5 | F12 screenshots | Full-page on 5 matrix sites, page restored |
| M6 | In slices A–G (R421): F13 snapshots/diff, F7's stats panel and F7b bestsellers (R249), polish, Web Store readiness (About page with privacy statement and licence credits, F14; listing, privacy policy and pictures, B14 item 6) | Privacy test passes; listing draft |

**M0.5 spike list** (each `[spike]` in the flows points here; the flow in brackets is updated with
the answer). Answers so far, with their evidence: `docs/spikes.md` (runs 1–8, 2026-12-10 and 11;
runs 2, 4 and 5 by hand in branded Chrome).

- **Chrome platform**
  1. Does `permissions.request` work from the side panel? (F11)
     → **Yes**, also after a short wait or another call first; F11's "ask first" rule stays as a
     margin (R192).
  2. Does `fetch` from the panel to the store work under activeTab, without cookies? (F5, P9)
     → **Yes** (2026-12-10): after the click, any extension page can read the clicked site, and
     no cookies go with `credentials: "omit"`. How Shopify treats cookie-less requests: spike 8 saw no limits.
  3. Does `downloads.download` of a cross-origin URL work without host access, and does Chrome's
     downloader send the user's cookies? (F10, F11, P9)
     → **Yes, no access needed; it sends `SameSite=None` and `Lax` cookies, not `Strict`** (R185).
  4. Can the panel download a 1 GB ZIP from a blob URL? (F11)
     → **Yes**, about 9 s, and it finishes even if the panel closes (R189).
  5. Can the side panel use `showSaveFilePicker` / `showDirectoryPicker` and write large files
     straight to the chosen folder, and can a Worker write with `createWritable()`? (F11)
     → **Yes**: both pickers open from the real panel; 1 GB written in about 13 s from the panel
     or a Worker (R192).
  6. Does Chrome block `http://` image fetches or downloads from the panel? (F11)
     → **No** (R187), in branded Chrome too (R192).
  7. Is the PDF viewer refused like other restricted pages? (B5, S0)
     → **No**: the probe runs in the PDF tab's top document (R186), in branded Chrome too (R192).
- **Shopify data**
  8. Does a browser-side scan at 2–4 parallel requests trigger 429/430, and do requests without
     cookies get limited more often? (F5)
     → **No limits seen:** 100 pages of 250 from one large store in 24 s, every answer 200, with
     and without cookies; one store, one run (R208).
  9. Does tokenless Storefront GraphQL work from the panel, on a normal and a Hydrogen store? (F5-FB)
     → **Yes on online stores** (2 of 2; tags came back without a token), **no on Hydrogen** at the
     store's address (0 of 2) → the sitemap is the headless path (R209), after one try (R495: newer
     Hydrogen stores should answer).
  10. Does a market prefix or `?currency=` change `products.json` prices? (F2)
      → **Yes, both**; catalog loads use the prefix (R210).
  11. Does `/cart.js` (no cookies) report the same currency as the `products.json` prices? (F5 step 0)
      Spikes 10 and 11 record the requester's country and whether cookies were sent: the store
      matrix showed answers change with them (R206).
      → **Yes**, in all 6 cases a product page could confirm (R211).
  12. In what order does `products.json` return products? (F5 step 4)
      → Newest published first, ties by id, highest first; its `updated_at` is the time of the
      response (R212).
  13. How do `.js` integer prices map for zero-decimal currencies (JPY)? (F5 converters)
      → Always 100 × the `products.json` price, JPY included (R213).
  14. Does a language prefix (e.g. `/fr/`) translate `products.json` / `collections.json` titles and
      handles? (F6)
      → Titles yes, handles never; translated Arabic titles carry invisible characters (R214).
- **Images and files**
  15. Can the panel read images from Shopify's image CDN without host permission (CORS headers)?
      (F9)
      → **Yes** for `cdn.shopify.com` (R190); the store's own `/cdn/shop/…` address: matrix (B11).
  16. zip.js is chosen (DESIGN.md D5; it writes Zip64 from 65,535 entries): what memory does it use
      streaming 5,000 images; do its Zip64 files open in Windows Explorer and 7-Zip; and does it
      run in our Worker with no extra workers or WebAssembly under our page rules? (F11, B4)
      → **Answered** (headless, R198–R201): no extra workers or WebAssembly with zip.js's minimal
      entry; a 1 GB part of 5,000 images doesn't stay in memory, but each file costs about 2.5 KB
      until its part closes (R199); writes to a file must be batched (R200); Windows Explorer
      opens its Zip64 files; 7-Zip moves to the manual checks (R201).
  17. Can panel previews of any-site images load without cookies? (F10)
      → **Yes, but never with a plain `<img>`** (R184).
- **Screenshots**
  18. Can a capture keep running with the side panel closed, so the page isn't narrowed? (F12)
      → **Yes**: full width, and the click's access survives (R188), in branded Chrome too; one
      run had two frames refused for no known reason (R194).
  19. Chrome's canvas limits are known (area ≤ 268,435,456 px, each side ≤ 65,535 px): does a
      16,384 px part at 2× scale stitch reliably in a Worker's OffscreenCanvas on our machines, or
      must the part height be lower? (F12)
      → **Yes**, up to 32,768 px, headless and in branded Chrome (R193).
  20. Can the service worker hand Chrome's downloader a blob URL made by an offscreen document,
      for a screenshot part of 50 MB or more, and does the address stay valid until the download
      ends? (F12, R195)
      → **Yes** (headless): up to 256 MB, even when the address is revoked or the document closed
      right after the download starts (R197).

**Checked in the store matrix, not spikes:** Buy Button script address (F2; the documented address
is recorded, a real site that embeds it is still to be found, R223), theme role names (F3),
pixel-frame address pattern (F4), thumbnail size option (F7), Shopify CDN size suffixes (F9, F10).

## B13b. Idea backlog (beyond both extensions), prioritised

**Should (v1.1, after the core is solid)**
| Idea | Value | Note |
|---|---|---|
| Change badge on revisit ("14 prices changed since your last scan") | Competitor monitoring with zero effort | Uses F13 snapshots and F13's comparability rules (no badge from a scan with gaps); local only |
| Compare two stores side by side | Pricing, catalog size, apps, theme at a glance | Same currency required |
| Variant matrix (e.g. size × colour grid of "available to buy") | See which variants can't be bought | From `available` per variant (F7 definition) |
| Price histogram, discount distribution, vendor/type/tag clouds | Fast catalog insight | F7 stats panel |
| XLSX export; WooCommerce CSV | Analysts; migrations away from Shopify | Library choice in DESIGN.md; WooCommerce confirmed for v1.1, not v1 (B14 Q3) |
| "Send to upload tool" export (CSV + manifest in its library format) | One-step migration into our own pipeline | Shares columns.ts |
| Image SEO audit (missing alt %, oversized images) | Competitor/own-store audit | From catalog + page scan |
| Homepage section inventory (which theme sections a store uses) | Theme cloning research | Section ids in HTML — check on matrix stores first |
| Cheap re-scan using sitemap `lastmod` | Refresh only changed products | Sitemap seen live with `lastmod` |
| Third-party script weight (count, bytes, domains) | Speed audit next to app list | Resource Timing via MAIN probe |

**Later (v2)**
| Idea | Note |
|---|---|
| Batch scan a list of store URLs | Needs a host permission per domain (user-approved list) and strict rate limits |
| Scheduled re-scans | `chrome.alarms` + persistent host permission; still local |
| Translations of the UI | Strings already in one catalog |

**Won't do (protects users and us)**
| Idea seen in other tools | Why not |
|---|---|
| "Estimated revenue / sales" numbers | Invented figures — breaks P1 |
| Stock discovery via add-to-cart quantity tricks | Abuses the store's cart; manipulative |
| Email / phone harvesting from stores | Spam enabler, privacy law risk |
| Review scraping | Third-party content, app terms |
| Password, login, CAPTCHA or bot-wall bypass | Unauthorised access |
| Sending visited stores to any server | Breaks local-first decision |

## B14. Open questions (to settle during review)

1. ~~Fingerprint DB: seed from the Apache-2.0 `shopify_app_detector` list?~~ **Settled during
   review (F4, F15, R161):** seed from the Apache-2.0 list (~300 apps) with attribution, verify the
   top 50 by hand on matrix stores, never copy GPL data.
2. ~~Shopify CSV default?~~ **Settled during review (F8, R18, R82):** current headers and value
   formats locked from a real aansa-dev export; legacy headers as an option. That export writes the
   legacy names, so they are the default and the current ones the option (R304).
3. ~~Should exports also support WooCommerce CSV?~~ **Decided 2026-12-10 (user):** later, in v1.1
   (stays in the B13b backlog); v1 exports only for Shopify and analysis.
4. ~~Snapshot retention default (5?) and whether to auto-snapshot on every visit.~~ **Settled in
   F13 (R140):** retention 5 catalog snapshots per store (setting, pinning exempt); profile
   snapshots automatic on each visit, catalog snapshots never automatic.
5. ~~Do we ever want a team-shared library?~~ **Decided 2026-12-10 (user):** no — stay fully
   local; teammates share exports and history backups as files (F8, F13).
6. ~~Web Store single-purpose risk~~ **Decided 2026-12-10 (user):** one extension, framed as "Save
   a website's content: Shopify product data, images and screenshots". Split the image and
   screenshot tools into a second extension sharing the same code only if Web Store review rejects
   it. (Not a v1 blocker — team-first.)
7. ~~Should big image jobs keep running when the panel is closed?~~ **Decided 2026-12-10 (user):**
   no — v1 pauses and resumes (P7); no offscreen document for image jobs. "Save to a folder you
   choose" (F11) reduces the need (spike 5 passed). The one offscreen document, for full-width
   screenshots only, is R195.

**No open questions remain.** Everything still unknown is a numbered M0.5 spike or a store-matrix
check (B13).

## B15. Sources (checked 2026-12-10)

- Chrome: activeTab — developer.chrome.com/docs/extensions/develop/concepts/activeTab · side panel
  — …/reference/api/sidePanel · service worker lifecycle — …/concepts/service-workers/lifecycle ·
  offscreen — …/reference/api/offscreen · downloads — …/reference/api/downloads · permissions —
  …/reference/api/permissions · tabs.captureVisibleTab — …/reference/api/tabs · debugger —
  …/reference/api/debugger · Chromium `extension_action_runner.cc` (panel click skips activeTab).
- Web Store: MV3 remote-code rules — developer.chrome.com/docs/webstore/program-policies/mv3-requirements
  · quality/single purpose — …/program-policies/quality-guidelines · Limited Use —
  …/program-policies/limited-use · user-data FAQ — …/program-policies/user-data-faq.
- Shopify: Ajax API (250-variant cap, no hard rate limit) — shopify.dev/docs/api/ajax · product
  `.js` fields — shopify.dev/docs/api/ajax/reference/product · pagination depth (25,000) —
  shopify.dev/docs/storefronts/themes/best-practices/performance/limit-pagination-depth · bot
  rules / 430 — shopify.dev/changelog/posts/bots-and-agents-should-identify-themselves-via-web-bot-auth
  · Hydrogen routes — shopify.dev/docs/storefronts/hydrogen/request-handlers · tokenless Storefront
  API — shopify.dev/docs/storefronts/headless/building-with-the-storefront-api · CSV columns and
  15 MB limit — help.shopify.com/en/manual/products/import-export/using-csv and …/import-products ·
  common import issues — …/import-export/common-import-issues · sitemap —
  help.shopify.com/en/manual/promoting-marketing/seo/find-site-map.
- App fingerprints: github.com/feracommerce/shopify_app_detector (Apache-2.0);
  github.com/enthec/webappanalyzer (GPL-3.0, reference only).
- Observed live (not documented): `/meta.json` keys, products.json field list, sitemap structure,
  429 with Retry-After 60 on server-side requests.
