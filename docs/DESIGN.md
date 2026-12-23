# Store Scan — Technical Design

**Version:** 1.47 · **Date:** 2026-12-23 · **Implements:** SRS v1.41
(`docs/SRS.md`)

**Review:** reviewed section by section and agreed by the user on 2026-12-10 — §1–§14 (V1–V112),
then a consistency check of §15–§17 (V113–V117). All decisions D1–D79 are agreed (D19 replaced by
D36; D65, D66 and D67 added 2026-12-11, D68 and D69 on 2026-12-14, D70–D75 on 2026-12-15, D76 on 2026-12-16, D77 and D78 on 2026-12-21, D79 on 2026-12-22), and D83 and D84 (2026-12-23); D80 and D81 are proposed, from M3 slice A, and D82 from slice B. The SRS changes the review found are applied in SRS v1.2 (R173–R183,
§16). Later changes are logged in §18 from V118; the first M0.5 spike answers are applied in
V122–V131, the checks by hand in branded Chrome in V132–V135, spike 20 in V136, and spike 16 in
V137–V140 (`docs/spikes.md`), the store matrix in V141–V143 (`docs/MATRIX.md`), spikes 8–14 in V144–V148, M1's planning in V149–V152, M1 slice A in V153–V158, M1 slice B in V159–V165, M1 slice C in V166–V174, M1 slice D in V175–V183, M1 slice E in V184–V192, M1's live acceptance check in
V193–V198 (`docs/qa/m1-acceptance.md`), the trace-check fixes before M1's side-panel check in
V199–V201, M1 reached in V202 (`docs/qa/m1-side-panel.md`), M2's planning in V203–V207, M2 slice A in V208–V221, M2 slice B in V222–V230, slice B's live check in V231–V233
(`docs/qa/m2-catalog-live.md`), M2 slice C's readers in V234–V241, its fallback load in V242–V251, and the fallbacks' live
check in V252–V258 (`docs/qa/m2-fallback-live.md`), M2 slice D's collections in V259–V265, its live check in V266–V269
(`docs/qa/m2-collections-live.md`), M2 slice E1's product list in V270–V277, M2 slice E2's
thumbnails, "Formatted" and collection filter in V278–V285, M2 slice F's barcode and weight
enrichment in V286–V292, M2 slice G1's analysis CSV and JSON exports in V293–V301, and M2 slice
G2's Shopify import CSV in V302–V310, and its lock to a real admin export in V311–V313, with its blank columns in V314, and M2 slice G3's collections list export in V315–V319, slice G4's "Collection" column in V320–V323, M2's acceptance check in V324, four of its open checks in V325–V328 (`docs/perf.md`), the coverage limit with the faults its tests found in V329–V332, the focus ring in V333, the icon in V334, and M3 slice A's app detection in V335–V343, with its live check in V344–V346 (`docs/qa/m3-apps-live.md`), and M3 slice B's app-list updates in V347–V352, with the list's address in V353–V354 and its first publication in V355, and version 3 of the list in V356, published in V357, and M3 slice C's pixel frames and other pages in V358–V363, and slice D's apps in history and "Unrecognised" file in V364–V372.

---

## 1. How to read this document

- The SRS says **what** Store Scan does and the rules it must keep. This document says **how** it
  is built. Where the two disagree, the SRS wins.
- A design finding that needs the SRS to change is listed in §16 and applied only after the user
  agrees; it is then logged in the SRS Revision Log (B12).
- Every decision has a number (D1, D2, …), a reason and what was rejected (§15). D1–D11 were agreed
  before the review; D12–D26 were proposed in the first draft and agreed in the consistency check;
  D27 onwards came out of the review — all on 2026-12-10.
- **An agreed decision is never edited in place.** A change gets a new number whose row says
  "Replaces Dn", and the old row's status becomes "Replaced by Dm". Every change made during or
  after review is logged in §18 (V1, V2, …), like the SRS Revision Log.
- `[confirm: …]` marks a detail that an M0.5 spike or a milestone must prove before we rely on it.
  §17 lists the ones that are not SRS spikes.
- Flow numbers (F0–F15), principles (P1–P9) and page states (S0–S6) refer to the SRS.

## 2. Stack

Versions were checked on npm on 2026-12-10. Exact versions (no `^` ranges) are pinned in
`package.json` at M1, and updated only on purpose (§11.6).

| Role | Choice | Version checked | Licence | Decision |
|---|---|---|---|---|
| Language | TypeScript, strict — the upload tool's strictness options, browser settings otherwise (§3.1) | 5.9.3 | Apache-2.0 | D2, D29 |
| Build | Vite, plain, with a hand-written manifest | 8.4.2 | MIT | D2 |
| Panel UI | React + React DOM | 19.3.1 | MIT | D3 |
| Long lists | `@tanstack/react-virtual` (bundles `@tanstack/virtual-core` 3.21.0, MIT) | 3.15.0 (checked 2026-12-15, V273) | MIT | D3 |
| IndexedDB | `idb` | 8.0.4 | ISC | D4 |
| ZIP | `@zip.js/zip.js` | 2.25.1 | BSD-3-Clause | D5 |
| HTML and SVG cleaning | DOMPurify | 3.5.1 | MPL-2.0 or Apache-2.0 (we use it under Apache-2.0) | D6 |
| CSV parsing (validator only) | `csv-parse`, its browser build | 7.0.3 (same as the upload tool) | MIT | D11 |
| Signatures | WebCrypto Ed25519, built into Chrome 137+ | — | — | D7 |
| Unit and browser tests | Vitest, incl. browser mode | 5.1.0 (same as the upload tool) | MIT | D10, D23 |
| End-to-end tests | Playwright with its bundled Chromium | 1.65.2 | Apache-2.0 | D10 |
| Lint and format | ESLint with `@eslint/js` (its recommended rules, a separate package since ESLint 9), Prettier | 10.15.0 + 10.0.1 / 3.10.1 (same as the upload tool) | MIT | — |
| Lint rules | `typescript-eslint`; `eslint-plugin-react-hooks` | 8.73.0 (same as the upload tool); 7.1.1 | MIT | — |
| React in Vite | `@vitejs/plugin-react` (JSX; fast refresh only in `dev:ui`, §14.2) | 6.3.1 | MIT | D2 |
| Test coverage | `@vitest/coverage-v8`, for the limit of §13.1 (development only, nothing ships) | 5.1.0 (same as Vitest) | MIT | V329 |
| Browser tests | `@vitest/browser-playwright`, Vitest's Playwright provider (tests only, nothing ships) | 5.1.0 (same as Vitest) | MIT | D23 |
| Chrome API types | `@types/chrome` (types only, nothing ships) | 0.3.10 | MIT | — |
| React and Node types | `@types/react`, `@types/react-dom`, `@types/node` (types only, nothing ships) | 19.3.3, 19.3.0, 22.20.5 (Node types same as the upload tool) | MIT | — |
| Accessibility checks | `@axe-core/playwright` (tests only, nothing ships, §13.9) | 4.14.1, with axe-core 4.14.1 (checked on npm 2026-12-14) | MPL-2.0 | D60 |
| Build machine | Node.js | ≥ 22 (same as the upload tool) | — | — |

The development tools above are the complete list. Every one is pinned exactly (D26); adding one
means adding a row here.

- **Minimum Chrome 142** (D1, SRS R170): WebCrypto Ed25519 (Chrome 137); `sidePanel.close()` and
  `onOpened` (141); `onClosed` (142). Chrome 142 shipped on 2025-10-28, and Chrome updates itself.
- **No GPL code or data anywhere** (SRS B14, question 1). Every licence above is permissive; the
  About panel (F14) credits them.
- **Licence notices ship with the code** (D31). MIT, ISC, BSD and Apache-2.0 all require their
  notice to travel with copies. The build writes `THIRD_PARTY_NOTICES.txt` from each runtime
  library's own licence file, plus the Apache-2.0 attribution for the seeded app list (F4), and
  About shows it. **The build fails** if a runtime library's licence isn't on the allowed list:
  MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, or MPL-2.0 offered together with Apache-2.0
  (DOMPurify). That enforces "no GPL" without relying on anyone remembering.
- **Nothing else runs in the extension** without a new decision in §15. Each runtime library sits
  in the path of store data and user files, so the bar is high.

## 3. Folder layout

```
Shopify Store Scan/
├── manifest.json            hand-written; version filled in from package.json at build (§14.1)
├── src/
│   ├── sw/                  service worker: opens the panel, menu item, welcome page (§4.2)
│   ├── panel/               side panel React app: one view per flow, components, styles
│   │   └── dom/             the only code that needs a document: HTML/XML parsing, DOMPurify,
│   │                        SVG rasterising (§6, §9.5, §11.3)
│   ├── welcome/             first-run page (F0)
│   ├── offscreen/           offscreen document for full-width screenshots: runs the image
│   │                        worker and makes blob addresses (§10.5, D65)
│   ├── app/                 job runner, queue, locks, checkpoints, start-up tasks; joins
│   │                        core to db and platform (§4.6, §5)
│   ├── inject/              page scripts, each built as one self-contained file (§4.4)
│   ├── workers/             csv, zip, image, regex and diff workers (§4.5)
│   ├── core/                product logic: net, shopify, model, export, images, history,
│   │                        fingerprints, settings, text — no chrome.*, no DOM, so it also
│   │                        runs in workers (§3.1)
│   ├── platform/            the only code that calls chrome.* or the File System Access API —
│   │                        apart from sw/ and inject/, which are Chrome glue by nature; every
│   │                        module has a fake used by tests and by `dev:ui` (§14.2)
│   ├── db/                  IndexedDB schema, upgrades and data access (§7)
│   └── shared/              message types, hard limits, UI strings (English, one catalogue — B8)
├── public/icons/            extension icons, copied into the build as they are; made from the
│                            drawings in scripts/icon/ (§14.1)
├── vendor/upload-tool-core/ copied validator files + SOURCE.json (§8.5)
├── data/                    bundled app and theme list (F15)
├── fixtures/                recorded store responses, trimmed (§13.3)
├── scripts/                 sync/check the validator copy, sign the app list, package,
│                            generate the synthetic store, check traceability (§13.8, §13.11)
├── tests/                   unit/, browser/, e2e/, perf/, live/ (§13)
└── docs/                    SRS.md, DESIGN.md, MATRIX.md; later qa/, perf.md, trace-exempt.md
```

**Import rules** — enforced by ESLint `no-restricted-imports`, so the layers can't drift:

| Code in | May import | Never imports |
|---|---|---|
| `core` | `core`, `shared`, `vendor` | `app`, `db`, `platform`, `panel`, `chrome.*`, DOM-only APIs (the compiler refuses them, §3.1) |
| `db` | `core` (model types), `shared` | `app`, `platform`, `panel` |
| `app` | `core`, `db`, `platform`, `shared`, `vendor`; from `inject` only the app reader, which it hands to Chrome (§4.4, D81) | `panel` — the UI calls `app`, never the reverse |
| `workers` | `core`, `db`, `shared`, `vendor` | `app`, `platform`, `panel` |
| `inject` | `shared/limits` and its own files in `src/inject` (inlined at build, V160) | everything else — each page script must be one small file |
| `sw` | `shared`, `platform` | `core`, `app`, `db`, `panel` |
| `panel`, `welcome` | everything except `inject` source | — |
| `offscreen` | `shared`, `platform`; starts the image worker by address | `core`, `app`, `db`, `panel` |

`data/` (the bundled app and theme list) is imported only by `app` and the tests, and always read
through the checks in `core/fingerprints` (§11.5, V190).

### 3.1 TypeScript projects (D29)

DOM and Web Worker type libraries can't be combined in one TypeScript project, and the upload
tool's settings target Node. So there are four projects, checked together by `tsc -b`:

| Project | Covers | Type libraries | Why |
|---|---|---|---|
| `tsconfig.base.json` | Shared settings only | — | The upload tool's strictness: `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `isolatedModules`, `exactOptionalPropertyTypes: false`. Browser settings: target ES2023, `module: ESNext`, `moduleResolution: Bundler`. |
| `tsconfig.page.json` | `panel`, `welcome`, `offscreen`, `app`, `inject`, plus `platform` and `shared` | ES2023, DOM, DOM.Iterable | Code that runs in a document |
| `tsconfig.worker.json` | `core`, `db`, `workers`, `sw`, `vendor`, plus `platform` and `shared` | ES2023, WebWorker | Code that runs without a document. Checking `core` here makes the compiler refuse DOM-only APIs such as `DOMParser` (D28). |
| `tsconfig.node.json` | `scripts`, Vite and test configs, unit and end-to-end tests | ES2023, DOM, DOM.Iterable, Node and Chrome types | The build machine. DOM types because end-to-end tests write code that runs in the page (`page.evaluate`) and unit tests import page-side modules such as `app` (V156) |

`platform` and `shared` are used from both sides, so both projects check them: code there must
compile with and without a document.

The copied validator files compile unchanged: the strictness matches, and `Bundler` resolution
accepts their extensionless imports (confirmed at M2, V293).

## 4. Runtime architecture

### 4.1 Where code runs

```
 Toolbar click / shortcut / right-click item        (each grants activeTab)
        │
        ▼
 Service worker ── sidePanel.open ──┐   (no state; install tasks; never fetches store data)
        │ runtime message +         │
        │ storage.session           ▼
        └──────────────────► Side panel, one per window
                              UI · job runner · all fetches · downloads · permission prompts
                              DOMPurify · SVG rasterising · HTML/XML parsing
             ┌────────────────┼──────────────────────┬───────────────────────┐
   executeScript        tabs.connect port       postMessage              fetch, no cookies
             ▼                ▼                      ▼                       ▼
   probe (MAIN world,    helper (ISOLATED,     Workers: csv · zip ·     store · Shopify CDN ·
   one shot)             until disconnect)     image · regex · diff     approved image hosts
                                                     │
        IndexedDB "storescan" (panel + workers)      chrome.storage.local (settings only)
```

| Context | Does | Never |
|---|---|---|
| Service worker | Toolbar click, shortcut and right-click item → open the panel; on install: create the menu item and open the welcome page (D30). One exception, "Capture at full width": close the panel, run the capture loop with the helper, save the parts (§10.5, D65) | Hold job state beyond that one capture; fetch store data; touch IndexedDB; listen for page connections |
| Offscreen document | Only during a full-width capture: runs the image worker, makes a `blob:` address for each finished part (§10.5, D65) | Call any `chrome.*` API but `runtime`; outlive the capture |
| Side panel | Everything the user sees; start-up tasks (§4.6); runs jobs (`app`); every network request; downloads; permission prompts; DOMPurify, SVG rasterising, HTML and XML parsing (`panel/dom`) | Run work longer than ~50 ms on its main thread — that goes to a worker |
| Probe (MAIN world) | Reads `window.Shopify` and related objects, F4 page signals; the `blob:` fallback (§4.4) | Change the page; call page functions or getters |
| Helper (ISOLATED world) | F10 scan, picker and area overlay, auto-scroll, F12 page changes, the undo list, `blob:` image reads | Make network requests; stay active after the panel disconnects |
| Workers | CSV/JSON building, ZIP writing, image check/convert/hash, screenshot stitching, regex with time limits, snapshot comparison | Touch the page or `chrome.*` |

### 4.2 Connect sequence (F1)

1. The user clicks the icon, presses the shortcut (`_execute_action` fires `action.onClicked`) or
   picks "Scan with Store Scan" (`contextMenus.onClicked`). Chrome grants activeTab for that tab.
2. The service worker calls `chrome.sidePanel.open({tabId})` **synchronously** inside the handler —
   the user gesture is lost after an `await`. The manifest's `side_panel.default_path` gives one
   panel per window (D12).
3. Then it writes `{tabId, windowId, at}` to `chrome.storage.session` under `connect:<windowId>`
   and sends a runtime message. A panel that was already open gets the message; a panel that is
   just opening reads the value on start. (`storage.session` lives in memory only and holds no
   settings.) A hand-off older than the panel itself is the click that opened it: the panel binds
   its window's active tab, which is that tab. A later hand-off binds its tab; the stored value and
   the message can arrive in either order, and twice, so only a newer one counts (V161).
4. The panel injects the probe into frame 0 of that tab. Refused → **S0** when Chrome's message
   names a page it never opens to extensions (`chrome://`, `chrome-extension://`,
   `chrome-untrusted://`, `chrome-error://`, `devtools://`, the Web Store, a `file://` or
   `about:` address, an error page), **or** when the tab had loaded and its icon was just clicked —
   Chrome refuses a blank tab in the same words as a page without access (SRS R225); a missing
   tab or frame → follow the window's active tab; any other refusal → **S1** (B5, V161). The probe
   reports `document.contentType` `application/pdf` → S0, because Chrome doesn't refuse PDF tabs
   (spike 7, V124); no Shopify signal → S2, no request; **the store's password page → S5, no
   request** (§4.4, D69): nothing is kept for its origin, so the next page is read afresh and,
   once the store is unlocked, checked; any other Shopify signal → one `/meta.json` request →
   S3–S6 (`core/shopify/store-check.ts`):
   - JSON with the store's details → **S3**. On a page with `Shopify.shop`, a missing, refused
     (403 without challenge markers), changed (§6.7) or unexpected answer is **still S3**: the
     panel names the problem and the profile comes from the page (V167, SRS R230). On a page with
     weaker signals the same answers mean **S4**: "confirmed" when the signal is Shopify's own
     files, analytics or consent API, or when the answer's `powered-by` header names Shopify;
     otherwise "possibly". Under the click's access the panel reads that header even on a 404
     that sends no CORS header (measured in the end-to-end tests, 2026-12-11; V170).
   - 401 or a password page → S5; 430, a challenge, or a 429 that pauses (§5.4) → S6; an opaque
     redirect → §5.5.
   - **Kept checks** (V166, SRS R229): the panel keeps up to 20 finished checks per origin
     (`STORE_CHECKS_KEPT`) while it is open, so a reload or another page of the same store shows
     the kept answer without a request (P4). A click on the icon, "Scan anyway" and "Try again"
     always ask afresh. A check that couldn't be made (offline, failed, too large, cancelled) is
     never kept. Every new reading cancels the check in flight.
   - **Waiting and retrying** (V171, SRS R232): while the limiter waits (a 429 or a retry), the
     view says until when. Offline → "not checked", and checked again by itself on Chrome's
     `online` event if the page is still shown. S6 and the other "not checked" results offer "Try
     again"; while a 429 wait shared through §5.2 still runs, it shows that wait and asks only
     when it ends.
5. The panel follows `tabs.onActivated` and `tabs.onUpdated` for its own window. Without the `tabs`
   permission these give tab ids and load status, not URLs. On each completed load the probe runs
   again: it reports the origin if we still have access, and is refused if the user went to
   another site (→ S1). While a page loads, the panel shows "Waiting for page…" and also checks
   the status every second (`PAGE_STATUS_RECHECK_MS`), in case Chrome's event was missed; after
   20 s it offers "Scan anyway", which reads the page as it is. A click in the first moments of a
   load loses its access — Chrome clears it as the page commits (SRS R228) — so the panel ends on
   S1 and the user clicks again (V163).

- **Clicking the icon while the panel is open always means "connect to this tab"** — it never
  closes the panel (D35). The click is the only thing that grants access, so it can't mean anything
  else; the panel is closed with Chrome's own close button. The service worker's message to a
  window with no panel listening fails; that failure is expected and ignored.
- **A panel opened without our click** — from Chrome's own side-panel menu, or restored by Chrome
  after a restart — has no hand-off and maybe no access. It binds to its window's active tab and
  tries the probe anyway (an earlier click may still give access). If the probe is refused, it
  shows S1: "Click the Store Scan icon to connect this page." The click that opened a panel is not
  counted for step 4's after-click rule either, so a blank tab shows S1 until its icon is clicked
  again (V161).

### 4.3 Messages

- **One file, `shared/protocol.ts`,** defines every message as a TypeScript union with a protocol
  version `v` and a `type`.
- **Everything received is checked at run time before use** — including results from our own page
  scripts, because they run inside a page that may have replaced JavaScript built-ins before we
  arrived. Unknown or malformed messages are dropped and noted in the diagnostics log (F14).
- **Every handler checks the sender** (our own extension; for page messages, the bound tab's top
  frame) before reading the message (§11.8).

| From → to | How | Used for |
|---|---|---|
| Service worker → panel | `runtime.sendMessage` + `storage.session` | "Connect to tab N" |
| Panel → page | `scripting.executeScript` (files, world, args) | Probe; injecting the helper; the MAIN-world `blob:` fallback (§4.4) |
| Panel ↔ helper | A port opened by the panel with `chrome.tabs.connect(tabId, {frameId: 0})` | Scan, picker, scrolling, screenshot steps. **When the panel closes, crashes or reloads, the port closes and the helper restores the page** (D13). |
| Panel ↔ worker | `postMessage({id, type, payload})` with transferred buffers; progress events; a cancel message, then `terminate()` if the worker hasn't stopped within 2 s | All heavy work |

- **Several windows:** each panel talks only to tabs in its own window, and every port name carries
  that panel's session id.
- **When the helper's port drops on the panel's side** (the tab navigated, closed, or went into the
  back/forward cache; the helper was replaced):
  - an F10 image list shows "Page changed — rescan" (F10) and is never silently replaced;
  - jobs that need the tab pause or cancel as B7 says (scan and auto-scroll cancel; `blob:` saves
    pause until the page is back; screenshots cancel), each with a message;
  - a tab dragged to another window (`tabs.onDetached`) counts as gone for its tab-bound job.
- **Size and format limits:**
  - Messages to and from the page (ports, runtime messages, script results) carry **JSON only**,
    and Chrome caps one message at 64 MiB `[confirm]`. `shared/protocol.ts` fixes the batch sizes
    (e.g. 500 scanned images per message), so no message comes near the cap.
  - Binary data crosses this boundary only as base64, and only for `blob:` images (≤ 20 MB, about
    27 MB as text).
  - Workers use normal structured cloning with transferred buffers — no copies, no base64.

### 4.4 Page scripts

Each page script is built as **one self-contained file** (an IIFE, §14.1): `executeScript({files})`
can't load modules, and a small file injects fast.

- **`probe.main.js`** — MAIN world, runs once, returns plain data (D14):
  - Reads only **own data properties through property descriptors**
    (`Object.getOwnPropertyDescriptor`). A getter is **skipped, never called**, and the probe never
    calls a page function. Every read is wrapped in try/catch.
  - **What this can't prevent:** a page can make `window.Shopify` (or anything under it) a
    `Proxy`, whose traps run page code even when we only ask for a property's descriptor — and
    JavaScript can't reliably tell a Proxy apart. The page also owns this JavaScript world and can
    replace built-ins before we run. Those are bounded, not prevented:
    - the panel gives the probe **2 s**; a probe that takes longer is treated as failed ("the page
      didn't answer");
    - the panel **checks the result again** (types, lengths) and treats it as untrusted (F2);
    - a page that loops forever freezes only its own tab — the probe runs in the page's process,
      not ours.
  - Copies only strings (≤ 500 characters; a longer one is skipped, not cut), finite numbers,
    booleans and null; walks at most the listed fields (F2) and the F4 signal lists: at most 2,000
    resources (origin + path only, no query), and the `*.myshopify.com` names in the page's links
    and inline scripts (at most 10 names; at most 50 inline scripts, 50,000 characters each). It
    stops at its own **1 s** budget and says the reading was cut short, well inside the panel's
    2 s. Limits in `shared/limits.ts` (V164).
  - Shopify's consent API (`customerPrivacy`, `trackingConsent`) is checked for **presence only**:
    it holds visitor tokens, so nothing inside it is read (D14, V162, SRS R226).
  - **The store's password form** (SRS B5 S5, V193): the probe looks through at most 50 forms
    (`PROBE_FORMS_MAX`; more → "cut short") for one whose `method` attribute is `post`, whose
    `action` resolves to this site's `/password` (also `/<prefix>/password`) and which holds an
    `input[type="password"]`; it reports only whether one exists and whether it holds Shopify's
    hidden `form_type` input `storefront_password`. It also reports whether a `shopify-s` or
    `shopify-y` meta tag is on the page. Attributes are read with `getAttribute`, never as the
    form's properties, which a field named `action` or `method` replaces.
  - **Built as a file whose result is its last value:** `vite.inject.config.ts` turns the IIFE's
    `var name = (…)()` into the bare expression, so Chrome hands back the reading and the page
    gets no global (V160).
  - **What the panel makes of a reading** (`core/page/classify.ts`; SRS B5, F2; V159), from the
    store matrix and pages checked in a browser on 2026-12-11, in this order:
    - `document.contentType` `application/pdf` → S0;
    - host `admin.shopify.com`, or a path at or under `/admin` with any Shopify signal → "Shopify
      admin";
    - `Shopify.designMode === true` → "theme editor";
    - **store:** `Shopify.shop` is a `*.myshopify.com` name (every online store in the matrix);
    - **password page** (also "store"; V193, D69): the path is `/password` or
      `/<prefix>/password`, the password form above is there, and it carries a Shopify mark —
      the `storefront_password` form type (a theme's page) or the `shopify-s` / `shopify-y` meta
      tag (Shopify's generic page, which has no `window.Shopify` and no store scripts: our
      development store, store matrix row 6). The panel shows S5 with no request. Each part alone
      proves nothing: any site can have a `/password` page with a password form;
    - **Buy Button:** a script from `sdks.shopifycdn.com/buy-button/` and no store signal → S2
      label, with the first `*.myshopify.com` name found; no request;
    - **headless:** Oxygen files (`cdn.shopify.com/oxygen-v2/`), Shopify's storefront scripts
      (`cdn.shopify.com/shopifycloud/`), its analytics (`monorail-edge.shopifysvc.com`) or the
      consent API;
    - **possible:** store files on Shopify's CDN (`cdn.shopify.com/s/files/`, or the site's own
      `/cdn/shop/`) or a `*.myshopify.com` name in a link or inline script — any site can have
      these;
    - not a signal: Shopify's marketing files (`cdn.shopify.com/shopify-marketing_assets/`);
    - nothing found → S2, listing the signals checked.
- **`blob:` images** (F10), at save time only, max 20 MB each (D32):
  - read by the **helper** in the ISOLATED world, where the page can't replace `fetch` or feed us
    other bytes, and sent over the port as base64 (§4.3) `[confirm in M4: the ISOLATED world can
    read a `blob:` URL the page created]`;
  - **fallback**, only if that fails: `blob-reader.main.js` in the MAIN world, whose result is
    treated like any other page data — and like every saved file, its bytes must pass the image
    check (§9.1 step 4).
- **`helper.isolated.js`** — ISOLATED world, lives until the port closes:
  - F10 scan (§9.7), picker and area overlay (closed shadow root on a host element with a random
    name, §11.8; DOM APIs only — F10),
    auto-scroll, F12 page changes (§10).
  - Keeps an **undo list** of every change it makes to the page, and undoes all of it on finish,
    cancel, error, `pagehide` and **port disconnect**.
  - Injected once per page: a second injection finds the running instance (a global in the
    isolated world, which the page can't see) and reuses it **only if it is current** (D33):
    - every helper carries the extension's build id;
    - after an extension update or reload, an old helper can linger in the page, cut off from the
      extension (`chrome.runtime.id` is gone). An instance from another build, or a cut-off one,
      restores the page, removes its listeners and overlay, and stands down; the new helper takes
      its place `[confirm in M4]`;
    - a cut-off helper also notices on its own: its port closes, so it restores the page then.

- **The app reader** (`inject/apps.ts`, F4 signals 1–6; D81, V335) — MAIN world, a function of its
  own rather than part of the probe: the names and markers to look for come from the app list in
  use, which can be newer than the package, and `executeScript({files})` takes no arguments. So
  Chrome gets the function with its input (`func` + `args`; `platform/probe.ts` `runInPage`). It may
  use nothing outside itself; a browser test runs it from its own text, and an end-to-end test runs
  the built, minified one.
  - It runs only on a page already known to be a store (S3, S4), so no other site is searched for
    app names.
  - **What it returns**, each address as origin + path without its query: scripts (the page's, and
    those Resource Timing says were loaded and removed since); other files, style sheets and frames;
    the scripts in Shopify's `asyncLoad` list; which of the asked names exist; which of the asked
    markers are there; and up to 50 links each to the store's own product and collection pages. The
    store's own pictures and those on `cdn.shopify.com` are left out: they say nothing about apps and
    could fill the list.
  - The probe's rules hold: a name's descriptor is asked for, so a getter never runs and no value is
    copied; an element that merely has the name as its `id` doesn't count. At most 2,000 addresses
    in each list, 200 inline scripts, 0.5 s of its own, 2 s in the panel.
  - The panel checks the answer again (`core/fingerprints/signals.ts`): web addresses without a
    query, and only names it asked for. An answer from another origin is dropped: the tab has moved
    on.
- **When it runs** (`app/apps.ts`): when the store shows, once more 10 s after that, and on "Scan
  again"; one look at a time. What any look found stays found while the page is shown; a new page
  starts afresh. A look that fails keeps the earlier result and says from when it is.
- **The store's other pages** (`app/other-pages.ts`, F4 signal 7; D83, V359): when the user
  presses the button, the home page, one product page and one collection page, except the kind that
  is open. No look at the page asks for them by itself.
  - **Which address:** `core/fingerprints/other-pages.ts` takes only the handle from a link and
    builds the address itself, under the viewing prefix (D66); a link under another market's prefix
    is passed over. A page a link leads to is read first, since it may link to the others; then
    `/collections/all`; the sitemap's first product last (§6.6), one index and one file at most.
  - **How:** `pageHtml` requests through the store's limiter, one at a time, with the click's access
    (§12.3); stopped when the user moves on. Redirects are never followed (§5.5).
  - **What is read:** `panel/dom/page.ts` parses the HTML into an inert document (§6.5) and writes
    the page's own address into its `<base>`, or relative links would lead into the panel. The app
    reader then runs on that document, in the panel. It has no names and no loaded files to show:
    nothing in it ran.
  - **Kept** in the panel's memory per list, store and prefix, for up to 20 stores, pages that
    couldn't be read included. Pressing again asks only for the kinds still unread; once all are
    read the button stays, inactive, so a keyboard user's focus isn't lost.
- **Kept in history** (`app/app-history.ts`; §7.2, V364): after each look that worked, and once a
  press has read the other pages. A page state carries its **visit** (`VisitRecord`): made with a
  fresh store check, shared by every page the user moves to while that check is kept. It holds the
  promise of the snapshot the visit is in, set before the first look can end; saves wait for it and
  for each other. History turned off, or a visit that wasn't saved: nothing is written. A failed
  save is said in the section and logged (§11.7).
- **The "Unrecognised" file** (`core/fingerprints/unrecognised-file.ts`,
  `app/unrecognised-export.ts`; D84): JSON with the usual header (§8.4), indented, since a person is
  to read it first. The store's hosts, and the words they are made of, become `(store)` where they
  stand on their own; in an app's own host only the store's whole host does. Common words (`shop`,
  `store`) and words of one or two letters are left. Saved with `saveFile` (§9.6) as
  `StoreScan/unrecognised-apps_<time>.json`: it is no job, and its name doesn't say which store
  either. No button when only pixels are unrecognised.

### 4.5 Workers

| Worker | Does | Notes |
|---|---|---|
| `csv.worker` | Shopify CSV, analysis CSV, JSON, comparison export; runs the copied upload-tool validator | Reads IndexedDB itself; streams in chunks (F8) |
| `zip.worker` | zip.js writer, parts, writing to a chosen folder or building part files | One per job (§9.3) |
| `image.worker` | Type check, SHA-256, decode, animation check, resize, encode, screenshot stitching | SVG is handled in the panel (§9.5) |
| `regex.worker` | User URL rules, under a watchdog | Killed and restarted when a pattern hangs (§11.4) |
| `diff.worker` | F13 comparisons | Reads IndexedDB itself |

Workers are module workers loaded from our own files
(`new Worker(new URL("…", import.meta.url), {type: "module"})`), which our page rules allow. No
blob-URL workers. Vite builds each worker as a bundle of its own, so the licence notices collect
its packages too (§14.1, V294).

**One worker per export** (V294): the panel starts `csv.worker`, sends one request
(`core/export/protocol.ts`), gets the products done after each chunk, then the whole file as a Blob
with its counts — or an error's name, never store data — and ends the worker. Cancel ends it at
once. There is no heartbeat yet: a worker that hangs shows a count that stands still, and Cancel.

- **How many at once** (D34), so the panel stays within the SRS's 300 MB goal (B8):

  | Worker | At most |
  |---|---|
  | `csv.worker` | 1 (exports run one after another) |
  | `zip.worker` | 1 per running image job |
  | `image.worker` | 2, shared by all jobs |
  | `regex.worker` | 1 |
  | `diff.worker` | 1 |

  And **at most 2 heavy jobs run at once across all stores** — on top of B7's one heavy job per
  store. Further jobs wait in the queue B7 already defines (§5.7), showing "Waiting — 2 jobs
  running". Both limits are browser locks, so they hold across windows (§5.2).
  Both numbers live in `shared/limits.ts` and are checked against B8's memory goal in M2.
- **A worker that crashes or runs out of memory** (`error` / `messageerror` events, or a missing
  heartbeat during long work):
  - its job **pauses** with the reason in plain words ("Ran out of memory while building the
    ZIP");
  - the worker is replaced; on Resume only the unfinished item or ZIP part is redone (§5.3);
  - the event goes to the diagnostics log (F14).

### 4.6 Panel lifecycle

- Jobs run only in the panel (SRS B4). Closing the panel stops them; their state is already saved
  at every checkpoint (§5.3), so nothing has to happen at close time.
- **Start-up tasks** (`app/startup.ts`, D30), each time a panel opens, in this order:
  1. Open IndexedDB. A database from an older extension version is upgraded here (§7.3) — this is
     where F0's "data upgrade" runs — followed by any data steps. **Workers are started only after
     this step** (D42). Settings upgrade steps run here too, under the `settings` lock (§12.1).
  2. Seed the app and theme list (F0 "seed"; F15 version rules; V186): keep the stored copy only
     if it passes the checks of §11.5, is at least as new as the bundled one and works with this
     extension version (the manifest's dotted `version`); otherwise store the bundled copy. A
     failed write leaves the bundled copy in use for this panel; a bundled copy that fails its own
     checks is never used, so no theme gets an official name. Both go to diagnostics (§11.7).
  3. Mark any `running` job whose `job:<id>` lock nobody holds as **paused** (§5.2) and offer
     Resume; then end every paused job that can no longer resume — past its window, or saved in
     an older cursor format (§5.3). A failure is logged (`jobs.startup-failed`, §11.7) and
     start-up goes on; the next start-up tries again.
  4. Clean-up, at most once an hour (§7.4), including deletes left unfinished (§7.2).
  5. The weekly check for a newer app list (`app/updates.ts`, §11.5), only if the user allowed it.
     The panel doesn't wait for it, and a list it stores is used from the next opening (D82).

  Each step is safe to run twice, so two windows opening at once do no harm. Settings need no
  install step: missing values take their defaults when read (§12.1).
- `pagehide`: best effort only — stop workers, release blob URLs. Correctness never depends on it.

## 5. Job engine

The job engine lives in `src/app/` (D27): it uses `core` for the logic, `db` for saving and
`platform` for Chrome, and runs in the panel.

### 5.1 Job record (IndexedDB `jobs`)

`{id, type, storeKey, scope, state, stateReason?, progress {done, total?, unit}, cursor (per
type, with its format number v, D70), errorSummary {countsByReason, first50[]}, settings (copy
pinned at start, F14), owner {windowId} (for display only — ownership itself is a lock, §5.2),
snapshotId?, extensionVersion (the release that started it), createdAt, startedAt?,
checkpointAt? (the last checkpoint, §5.3), finishedAt?, lastUsedAt}`

- **Errors don't pile up in the job record** (a 25,000-image job could fail thousands of items).
  Each item's result lives with the item (`jobItems`, §7.2, or the catalog's page records); the
  job record keeps counts per reason and the first 50 messages. The report is built from both.

States, as in F5: `queued → running ⇄ paused → completed | completed_with_gaps | failed |
cancelled`. Every final state comes with a report (P2).

| Type | Flow | Heavy | Resume | Needs the tab |
|---|---|---|---|---|
| `profile` | F2–F4 | no | re-run | probe at start only |
| `catalog` | F5, F5-FB | yes | yes, within 24 h | no |
| `enrich` (barcodes) | F5 | yes | yes, within 24 h | no |
| `verify` (sitemap check) | F5 step 7 | no | re-run | no |
| `collections-list` / `collection` | F6 | no / yes | yes, within 24 h | no |
| `membership` | F6 step 4 | yes | yes, within 24 h | no |
| `bestsellers` | F7b | no | re-run | no |
| `export` | F8 | yes (CPU) | restart | no |
| `product-images` | F9 | yes | yes, by finished part | no |
| `page-images` | F10, F11 | yes | yes, by finished part; `blob:` items need the page open | partly |
| `screenshot` | F12 | yes | no | yes |
| `compare` | F13 | yes (CPU) | restart | no |
| `update-check` | F15 | no | no | no |

- **A fallback load is a `catalog` job** (V242, SRS R261): its scope's `reader` names
  `storefront-graphql` or `sitemap`; without one, the job reads `products.json`. Each fallback
  writes its own snapshot, whose rows record their `source`, and has its own cursor format
  (`core/catalog/fallback.ts`). The three loads share one runner, `app/snapshot-load.ts` —
  checkpoints, pause, resume and the report's save — and differ only in what they ask for
  (`app/catalog.ts`, `app/catalog-fallback.ts`).
- **A `collection` job is read by the same page load** (V259): its scope names the collection
  (`handle`, `id`, `title`, the store's `productsCountReported`), and its pages are the
  collection's `products.json` (source `collection-products.json`). The store's count only plans
  how many pages to ask for at once; the report trusts no count (SRS F6 step 1). A
  **`collections-list` job** reads `collections.json` one page at a time with the same paging
  rules (D71; `app/collections.ts`), since a list rarely needs a second page. The panel has one
  runner for every type, which picks the load by `job.type`, so Resume, Pause and Cancel work
  without knowing which kind of job it is.
- **Each `collection` job confirms its currency** with its own `/cart.js` (SRS F5 step 0): one
  request per load, as the live check measured (V268).
- **A `membership` job reads which products each collection holds** (D77, V278; SRS F6 step 4):
  the collection list again, as a `collections-list` job does — the same load, extended
  (`app/membership.ts` builds on `app/collections.ts`) — then each collection's
  `products.json` pages in list order, keeping only the products' ids. It copies no product data,
  so it asks for **no `/cart.js`** (SRS R282) and needs no tab. Its cost is one request per 250
  products the store reports in each collection, at least one each; above 50 it asks first, in
  collections (SRS F6 request rules). Its cursor (`core/catalog/membership.ts`) holds the
  collection reached, the page, the page's first position, the failed pages, and the counts the
  report needs. Paging, per collection: a 404 on page 1 is "not published"; any other failed
  first page is a gap, and two collections in a row failing that way stop the run
  (`pages-failing`); a later failed page is skipped once, and two in a row end the collection with
  a gap; a short page ends it; a page that adds nothing new (`ignored-paging`) or page 100 still
  full (`page-cap`) ends it with a gap. A changed format turns the collection reader off (§6.4) and
  stops the run; a store that stops answering (S6) stops it too, as `completed_with_gaps`.
- **An `enrich` job fills a catalog load's own products** (D78, V286; SRS F5 "Enrichment"): its
  scope names the catalog snapshot, the store's origin and the market prefix; its items, written
  with the job in one transaction (`addJob`), are the chosen products' ids and handles in list
  order (`jobItems`, status planned, saved or failed). It asks each product's `.js`
  (`app/enrich.ts`), up to the store limiter's 4 at once, settled in order, and checkpoints after
  each. Its cursor (`core/catalog/enrich.ts`) holds the products listed, the next item, the counts
  the report needs, failures in a row, the requests made and the time they took, and whether the
  user approved. Above the setting (`askBeforeEnrichment`, F14) it pauses `needs-approval` before
  any request, asking in products (V287). Per product: a 404 is counted (`notFound`) and resets
  the failures in a row; a handle that can't make an address, or a product no longer saved, is
  counted as failed without stopping it; any other failure counts, and two in a row stop the run
  (`products-failing`); a store that stops answering (S6) stops it at once. It ends `completed`
  only when every chosen product was read, otherwise `completed_with_gaps`. One enrichment of a
  store at a time, never while its catalog loads: the panel's button is off while either runs,
  waits or (for an enrichment) is paused. The job holds `snapshot:<snapshotId>` exclusively, as a
  scan writing it does (§5.2), so an export never sees the load change and a delete waits.
- **An `export` job** (V296; SRS F8): its scope names the snapshot, the kind of export, the format
  and how many products are asked for. A filtered or selected export's product ids, in the file's
  order, are its one `jobItems` row, written with the job. Its cursor lists the files saved, by the
  names Chrome gave them. The panel offers Cancel but no Pause, since it can only start again.
  A Shopify CSV with problems pauses `import-errors` (§8.5, V305): the cursor's `ask` holds how many
  and the first 10 in words, and Resume is the user's "Save anyway". With a "Collection" column the
  scope also names the membership run (`runId`) the dialog showed, so a newer one never changes a
  waiting export; if that run is deleted, the job ends `data-deleted` (V321).

**One heavy job per store at a time,** and **at most 2 heavy jobs across all stores** (D34);
further ones queue (B7, §5.7). Both limits are locks, so they hold across windows (§5.2).

### 5.2 Ownership and shared limits: browser locks (D36)

Every panel and worker of the extension shares one origin, so they share Chrome's **Web Locks**
(`navigator.locks`). A lock is held for as long as its holder wants it, and **Chrome releases it
by itself the moment the holding panel closes or crashes** — no timers, nothing that background
timer throttling can break `[confirm in M2]`.

| Lock name | Held by | Guarantees |
|---|---|---|
| `job:<jobId>` | The panel running that job, for as long as it runs | A job runs in exactly one panel |
| `heavy:<storeKey>` | A running heavy job on that store | One heavy job per store (B7) |
| `heavy-slot:0`, `heavy-slot:1` | Each running heavy job takes one | At most 2 heavy jobs across all stores (D34) |
| `req:<host>:0` … `req:<host>:<max − 1>` | Each request in flight to that host takes one | The hard request limit holds **in total**, across every window (F5, F14) |
| `cleanup` | The panel running clean-up (§7.4) | Two windows never clean up at once |
| `permissions` | A panel checking and removing site access (§12.2) | No site is removed while another window is checking or starting to use it |
| `settings` | A panel running settings upgrade steps (§12.1) | Two windows can't upgrade settings over each other |
| `csv-worker` | A running export, while its worker builds the file | One `csv.worker` in every window (§4.5) |
| `snapshot:<snapshotId>` | **Shared** by an export reading it; **exclusive** for a scan writing it and for a delete (D46) | An export never sees the snapshot change. A scan and an export of one store can't overlap anyway (one heavy job per store); this lock also makes a delete wait |

- **Starting a job:** take `job:<id>`, then (if heavy) `heavy:<storeKey>`, then a free heavy
  slot, then (if it reads or writes a snapshot) `snapshot:<snapshotId>`, each with `ifAvailable`. If any is taken, release what was taken and queue the job (§5.7)
  — taking them in a fixed order means two panels can never block each other forever. If the job
  then can't be saved as running (a full disk), its locks are given back at once: they would
  otherwise keep the store blocked until the panel closed (V332).
- **Detecting a closed panel** (P7): at start-up (§4.6), for each job whose state is `running`,
  the panel tries to take its `job:<id>` lock with `ifAvailable`. If it gets the lock, nobody is
  running the job: a closed or crashed panel left it → **paused** ("Paused — the panel was
  closed"), written while the lock is held. Listing the held locks (`navigator.locks.query()`)
  and writing afterwards was rejected: another window could start the job between the two steps
  and see it marked paused while it runs (V208).
  Reopening the panel in the same window therefore works at once; another window that really is
  running the job still holds the lock and is shown as "Running in another window".
- **Request slots:** a request takes one of its host's slot locks below the limiter's current
  target (§5.4), waiting in Chrome's lock queue if all are busy. Slot names never go above the
  hard maximum, so two windows together still can't exceed it.
- **Shared limiter state:** when a host answers 429, the "wait until" time and the lowered target
  are sent to every panel over a `BroadcastChannel` and kept in `chrome.storage.session`, so a
  panel opened later also respects them.

### 5.3 Checkpoints

- Each job type saves at natural boundaries: a catalog page stored, a ZIP part finished, a download
  completed. **The data and the cursor are written in one IndexedDB transaction,** so a crash never
  leaves the cursor ahead of the data.
- **A catalog load requests ahead but saves in page order** (V227): page 1 alone, then up to 4
  pages asked for at once — the store limiter lets as many through as its ceiling allows — but a
  page is saved only after every page before it. So store order (`fetchIndex`) and duplicate removal come out the same whether or not the
  load was interrupted, and a resume starts at the first unsaved page. Pages already requested
  past the one that stops the load (a store that reports more products than it lists) are
  dropped unsaved — at most 3 requests.
- Resume windows come from the SRS: catalog-type jobs within 24 h of their last checkpoint (F5
  step 6); image jobs from the last finished part (F9); everything else restarts. A job paused
  before its first checkpoint counts from its start. **The window is checked when jobs are
  read** — at start-up (§4.6, step 3) and on a Resume click — never by a timer (no `alarms`, B9),
  like expired data (D44): a paused job found past it becomes `completed_with_gaps`, "Not resumed
  in time" (V209).
- **Cursor formats** (D70, SRS R252): each job type's cursor carries a format number `v`
  (`CURSOR_VERSIONS` in `core/jobs/job.ts`), raised whenever a release changes what the cursor
  means. On resume, a cursor in a **newer** format is left untouched, for every job type ("Made by
  a newer Store Scan", like D62). One in an **older** format ends the job as
  `completed_with_gaps` (reason `older-version`): only "Start fresh" is offered and the partial
  data stays, labelled. Job types that start again anyway (exports, comparisons, screenshots, and
  the short jobs that re-run) ignore an older cursor (V210).
- **A fallback asks as a pause** (V244, SRS R263): before its requests would pass 50 in all, the
  job saves its question in the cursor — what is counted (pages, sitemap files or products), how
  many requests, and the time they take at the average wait per request so far — and pauses with
  `needs-approval`. The panel shows the question and a Continue button; Continue is a resume that
  marks the cursor `approved`. GraphQL asks after its first page, whose cost sizes the estimate:
  the pages left are worked out by doubling within 900 points to the store's count, so the
  estimate errs high; with no count it asks anyway. Its variant queries ask too, before passing
  50, and the page is then read again after the OK. The sitemap load asks before reading its
  product files, then clears `approved` and asks again with the exact number of products.

### 5.4 Requests and limiters

`core/net/request.ts` is the **only** way to make a network request. Every call names its limiter
and gets back a classified result (below) instead of an exception. The one exception is panel
thumbnails, which the browser loads itself through `<img>`; they go through a queue that obeys
these same limits (§9.8).

- **Request options, always:** `credentials: "omit"` (P9), `referrerPolicy: "no-referrer"`,
  `cache: "no-store"`, `redirect: "manual"` (§5.5), and a signal that combines the job's cancel
  signal with the timeout below (`AbortSignal.any`).
- **The one request with a body** (V241): a Storefront GraphQL query (§6.3) is sent with POST, a
  JSON body and `content-type: application/json` (`jsonBody`). Every other request is a GET. The
  options above apply to it as to any other.
- **Timeout = 30 s without progress** (B7): no response within 30 s, or no new bytes for 30 s
  while a body arrives. It is **not** a limit on total time — a 100 MB image on a slow connection
  may take minutes and that's fine; the user can always cancel. For a small JSON page the two
  mean the same.
- **Size limits per response,** counted while the body streams in, so a huge answer can't use up
  the panel's memory: JSON pages 20 MB, HTML pages 10 MB, sitemaps 50 MB (Sitemaps' own limit),
  images per F10's 100 MB rule. Over the limit → stopped, "response too large", reported like a
  failed page.
- **Limiters** — one per host, shared by every job (F5):

  | Limiter | Hosts | Starts at | Hard maximum (F14) |
  |---|---|---|---|
  | Store | The connected store's host, including its own `/cdn/…` images | 2 | 4 (Gentle: 2) |
  | Shopify CDN | `cdn.shopify.com` | 2 | 6 |
  | Other | Each other host, separately | 2 | 4 |

  - **Growth:** +1 after 20 successes in a row, up to the user's setting (never above the hard
    maximum).
  - **The user's setting while jobs run** (F14, SRS R254): a host's ceiling is the lowest of the
    current setting and the settings pinned by the jobs running on that host. So a lowered
    setting applies at once — the target drops to it, and slots above it free as their requests
    finish — while a raised one waits until the jobs started before the change have finished
    (V220).
  - **429:** wait for `Retry-After` (seconds or an HTTP date; 60 s if missing), then halve
    (minimum 1). The wait and the new target are shared with every window (§5.2).
  - **Long waits pause the job** instead of holding it open (F5 "repeated 429"): a `Retry-After`
    over **5 minutes**, or **3 answers of 429 in a row at a target of 1**, pauses every job on
    that host with "The store is limiting us — resume in N min". If the panel is still open when
    the time is up, the job resumes **once** by itself; if it is limited again, it stays paused
    until the user clicks Resume.
  - **5xx or network error:** retry after 1, 2, 4 … 60 s with ±20 % jitter, at most 5 retries.
  - **Offline** (Chrome reports `navigator.onLine === false`, or the `offline` event fires):
    failed requests **don't use up retries**; running jobs pause with "You're offline" and resume
    by themselves on the `online` event, if the panel is still open.
  - **430, or a challenge page:** stop every job on that host (S6).
  - Limits live in `shared/limits.ts`, and every value from settings or an import is clamped
    there — nothing can exceed them (F14 acceptance).
  - **Where the setting comes from** (V228): each panel reads it once, then follows its changes
    (`storage.onChanged`); a running job pins the setting it started with (`pinStoreCeiling` in
    `app/net.ts`), released when the job ends. Every change, and every pin or release, gives the
    host's existing limiter its new ceiling (`setCeiling`).
- **Response classification** (F5 step 3, B5):

  | Response | Result |
  |---|---|
  | 200 + JSON of the expected shape | ok |
  | 200 + JSON served as JavaScript (`text/javascript`, `application/javascript`), when a Shopify `.js` address was asked for (`expect: "ajax"`: `/cart.js`, `/products/{handle}.js`) | ok, read as JSON. From any other address it is an "unexpected answer". Shopify's own Dawn demo store serves `/cart.js` this way (live check, 2026-12-15, V231) |
  | 200 + JSON of another shape (e.g. `{"errors": …}`, or no `products` array) | "unexpected answer" — retried once, then reported as a failed page. **Never read as "0 results".** GraphQL's own error codes are read first (§6.3). |
  | 200 + HTML | Password page → S5; challenge page → S6; anything else → "unexpected page" (retried, then reported). **Never "0 results".** |
  | 200 + HTML, when HTML was asked for (`expect: "html"`, §6.1 `pageHtml`) | ok — the page's text, with `powered-by`. A password page or a challenge still wins (V180). |
  | 200 + `image/…` with a body, when an image was asked for (`expect: "image"`, §9.8) | ok — the bytes (at most 20 MB) and their type. Anything else is an "unexpected answer"; HTML is still read for a password page or a challenge (V281) |
  | 200 + XML (`application/xml`, `text/xml`), when a sitemap was asked for (`expect: "xml"`, §6.6) | ok — the text, parsed in the panel (§6.5). XML where JSON was asked for, or JSON where a sitemap was, is an "unexpected answer"; HTML is a password page or an "unexpected page", as above (V240) |
  | 401 | S5 (a redirect to `/password` can't be seen: §5.5) |
  | 403 with challenge markers | S6 |
  | 403 without them | "refused by the store" — this endpoint stops; its fallback (if any) is offered; not retried |
  | 404 | "not available" (the caller picks a fallback) |
  | 410 and other 4xx | "not available (status N)" — not retried |
  | 429 | limiter waits (above) |
  | 430; 503 challenge | S6 |
  | Other 5xx | retried with backoff (above), then a failed page |
  | Opaque redirect | §5.5 |
  | Network error, timeout | retried (offline doesn't count), then failed |
  | Network error while the store's click access is marked ended (§12.3) | "access ended" — the job pauses; not retried |
  | Body over the size limit | "response too large" — not retried |

  The markers that identify password and challenge pages are kept in one place
  (`core/net/answer.ts`), each with a fixture (§13.3) (V169):
  - **Password page:** a hidden input with `name="form_type"` and `value="storefront_password"`,
    which Shopify documents as the output of Liquid's `{% form 'storefront_password' %}`. Its
    fixture is written from that documentation until the development store we own (matrix row 6)
    gives a real page `[confirm on the development store]`.
  - **Challenge:** the header `cf-mitigated: challenge`, which Cloudflare documents on all its
    challenge pages. It is read **at any status**, a 200 OK challenge page included, before the
    status is. Nothing in the page body counts, so a challenge without the header reads as
    "refused" (403) or "unexpected page" `[confirm on the first real challenge page met]`.

  The live check (§13.7) checks both (V149).

### 5.5 Redirects (D20)

- Store requests use `redirect: "manual"`, so **no request ever reaches a site the user didn't
  connect to or approve** (B8). The price: Chrome then hides where the redirect points (the
  response is an "opaque redirect").
- So the panel can't name the target domain, which F2 and B7 ask for. The message becomes: "This
  store sends our requests to another address. Open the store at the address you want to scan,
  then click the Store Scan icon." The user's own tab usually shows that address already. → **SRS
  change applied in SRS v1.2 (§16, item 1).**
- **What an opaque redirect on `/meta.json` means** (`core/shopify/store-check.ts`; V168, SRS
  R231). The target is hidden, so "a redirect to `/password`" can't be seen. Instead:
  - the tab itself shows `/password` (or `/<market>/password`) → **S5**: a closed store sends
    its pages there. Not seen yet: our closed development store didn't redirect `/meta.json` but
    answered it with 200 JSON (store matrix row 6). A password page with Shopify's marks is S5
    before any request (§4.4, D69), so this rule is the fallback for one without them (V195);
  - otherwise, on a page with `Shopify.shop` → the message above;
  - on a page with weaker signals → **S4** (the matrix's Mejuri case: a redirect into its market
    path, then 404).
- **Store matrix (V142):** none of the 75 JSON requests to the 25 online stores was redirected (at
  the address each home page ended on); only one Hydrogen store redirected them, into its market
  path, then answered 404. So the rule stays.
- **From the panel (spikes 8–14, V147):** none of about 165 JSON requests to online stores was
  redirected. **Product pages were:** 6 of 12, within the same site, to the visitor's own market
  (Good American on every prefix tried, Nour Hammour on all but the visitor's `/en-int/`). So
  `redirect: "manual"` stays for every request, and HTML pages are requested under the viewing
  prefix instead (D66, §6.1 `pageHtml`); one that still redirects is reported as not read.
- **Inside a catalog load** (V223): a redirected `products.json` page is never followed; it is a
  failed page (§6.4, D71), so a redirected first page ends the load "couldn't be read". A
  redirected `/cart.js` leaves the currency "not confirmed" (SRS F5 step 0).

### 5.6 State changes (D37)

| From → to | Cause |
|---|---|
| new → queued | The user starts a job while one of its locks is taken (§5.2) |
| new or queued → running | Its locks are taken, and any site permission it needs was granted (a click, F11) |
| running → paused | Pause button; panel closed or crashed (found at the next start-up, §5.2); a long wait from the store or "offline" (§5.4); disk full (F11), including the database (§7.4); a database upgrade requested by another window — recorded by a later start-up, as for a closed panel (§7.3, V230); a crashed worker (§4.5); a tab-bound job's tab hidden or switched away (R7); store access from the click ended, or a site's access removed (§12.2, §12.3) |
| paused → running | Resume click; or by itself, only while the same panel is open: back online, or a store's wait is over (once, §5.4) |
| running → completed | All work done, nothing missing |
| running → completed_with_gaps | Finished with something missing (failed pages or items, page cap, truncated variants); **or stopped by the store (S5, S6) after saving some data** |
| paused → completed_with_gaps | Not resumed within its window (24 h from the last checkpoint for catalog-type jobs, F5 step 6): "Not resumed in time"; or saved in an older cursor format (§5.3, D70). Only "Start fresh" is offered (old and new pages are never mixed); the partial data stays, labelled |
| running → paused (asking) | A fallback load about to pass 50 requests (`needs-approval`, §5.3, V245) |
| running → failed | **Nothing usable was saved** — e.g. the first page refused or failed (`catalog-unavailable`, D71), Shopify's answer changed before any page was saved (`format-changed`, §6.7), S5/S6 at the start, an error that can't be retried (V229); a Storefront API load whose first page fails or is too large (`graphql-unavailable`), a sitemap load whose sitemap or every product file can't be read (`sitemap-unavailable`), or whose first products all fail (`catalog-unavailable`, D72) (V245); a collection list whose first page fails (`collections-unavailable`), a collection whose first page fails (`collection-unavailable`) or answers 404 — not published to the online store, after one request (`collection-not-published`) (V260) |
| queued, running or paused → cancelled | Cancel click; a tab-bound job whose tab closed or left the site (B7); a queued or paused job whose data "Delete all history" removed (§7.2) |

- **Partial data is never thrown away silently:** after `completed_with_gaps` or `cancelled` it
  stays, marked incomplete, and the export gate (F8 "Export anyway") applies. The user can delete
  it. **A job that ends without finishing its run** — cancelled, not resumed in time, an older
  cursor, its data deleted — marks its snapshot (a catalog, a collection or a collection list)
  `incomplete` in the same transaction as the move, so no snapshot stays "in progress" once its
  job has ended (V226, V260).
- `stateReason` holds the cause in plain words; the report and the jobs list show it.
- **An unexpected error** in a running job (a fault in our code, not a store's answer) never
  leaves it `running`: it ends `completed_with_gaps` ("Finished with gaps") if a checkpoint was
  written, else `failed` ("Nothing was saved") (V211).

### 5.7 Queue

- Waiting jobs are tried in the order they were started (per panel), but a job whose locks are
  free is never held back by an earlier one that is still blocked — a light job doesn't wait
  behind a heavy job on another store (V213).
- **While the panel is open,** a queued job starts by itself when its locks free up — unless it
  needs a site permission it doesn't have: then it shows "Ready — press Start", because only a
  click lets Chrome ask (F11).
- **After the panel is reopened, nothing starts by itself.** Queued and paused jobs wait for a
  Start or Resume click, which also lets Chrome show any permission prompt (F11 "the Resume click
  allows it").
- Panels learn that a lock freed up from a `BroadcastChannel` message ("jobs changed", channel
  `storescan:jobs`), sent after every state change. A finishing job sends it only once Chrome has
  really freed its locks (the lock request's own promise has settled, `HeldLock.freed()`): told
  sooner, a waiting job could find them still taken and miss its turn (V221).
- **A message heard while the queue is being tried** makes the panel try the queue again before
  it stops, because the lock may have freed after its job's turn (V221).
- **A pause or cancel from another window stops the run at once:** on that message each panel
  re-reads its running jobs and stops any whose record is no longer `running`; a checkpoint after
  the change writes nothing (V212).

## 6. Shopify readers (adapters)

- One module per source in `core/shopify/`. Each builds its URL (with the job's pinned prefix,
  F5; rules in §6.4), requests it through §5.4, and converts the answer into the single model
  (SRS B10) with its own converter (F5, "one converter per source").
- **Converters are hand-written, not a schema library** (D15):
  - Every field is optional (F2); unknown fields are ignored.
  - **Stored data is never shortened** (D38). Values that are saved or exported — descriptions,
    titles, tags, URLs — are kept whole however long they are (B7: "huge `body_html` kept intact
    in exports"); the response size limits (§5.4) already bound memory. Length caps apply only to
    values from the probe and page signals (F2, F4) and to what the screen shows.
  - Numbers are range-checked. A value out of range (e.g. negative grams) is left blank with a
    warning — never corrected (P1).
  - Ids are stored as exact decimal strings (§6.2).
  - Money stays the exact decimal string; `.js` integer prices are converted exactly (§6.2) and
    never mixed into another source's prices for the same product (F5).
  - A converter **never throws** on missing data: it returns the value plus warnings. Warnings
    are **counted by kind** for the job, with the first few examples of each (like errors, §5.1),
    not stored per product.

### 6.1 The readers

| Adapter | Request | Flow | Converter notes |
|---|---|---|---|
| `meta` | `/meta.json` (origin root) | F1, F2 | 16 known keys, all optional |
| `cart` | `/[prefix]cart.js` | F5 step 0 | `currency` only |
| `productsPage` | `/[prefix]products.json?limit=250&page=N` | F5 | Decimal-string prices; variant `available`; flags products with exactly 250 variants |
| `collectionsPage` | `/[prefix]collections.json?limit=250&page=N` | F6 | Essential fields `id` and `handle`; `products_count` kept as the store's hint; the image's `src` and `alt`; `updated_at` left out, as on products (V261) |
| `collectionProductsPage` | `/[prefix]collections/{handle}/products.json?limit=250&page=N` | F6 | The shape of `products.json`, read by its converter, source `collection-products.json`; collection order; a 404 means not published to the online store (V261) |
| `productJs` | `/[prefix]products/{handle}.js` | F5 enrich, F5-FB | Integer prices, 100 × the `products.json` price in every currency (spike 13) → converted exactly (§6.2); in enrichment only barcode, weight and stock tracking (`inventory_management`) are taken, each where the list's is blank, and the price is compared (V288). Served as `text/javascript` (`expect: "ajax"`, V231); `weight` is in grams; alt text and image sizes come from `media`, images only (not videos or 3D models), or from the plain `images` addresses when there is no `media`; an image's own id and its variants only from the variants' `featured_image` (V236) |
| `storefrontGraphql` | `/api/{version}/graphql.json`, no token | F5-FB | `gid` ids; amount + currency code; cursor paging; one pinned version, the market set with `@inContext` only when needed (§6.3); on a headless store, one try (F5-FB) |
| `sitemap` | `/sitemap.xml` → `sitemap_products_N.xml`; `sitemap_collections_N.xml` isn't read in v1 (D75) | F5-FB, F5 step 7 | Parsed as XML (§6.5); rules in §6.6 |
| `pageHtml` | Home, product, collection, cart, best-selling pages | F2 fallback, F4, F7b | Parsed as HTML (§6.5); requested under the viewing prefix, not the job's (D66). F2's home page is read only when `/meta.json` shows an online store and the page gave no `Shopify.shop`, never for S4 (SRS R233, V175) |

- **The viewing prefix** (D67, V176), `core/shopify/prefix.ts` `viewingRoot`: the page's
  `Shopify.routes.root` when it has a prefix's shape (`/`, or one segment such as `/en-ca/`);
  otherwise the page address's first segment when it looks like a market or language — two or
  three letters, optionally a dash and 2–8 letters or digits (`/de/`, `/en-ca/`, `/en-int/`);
  otherwise `/`. Both are store-written or page-given, so both are shape-checked before they go
  into an address (§6.4).

### 6.2 One product from several sources (D39)

F5's fallbacks can load the same product from up to four readers (`products.json`, a
collection's `products.json`, GraphQL, `.js`), and the sitemap names it by handle only.

- **One key: the product id as an exact decimal string.** `gid://shopify/Product/123` → `"123"`.
  A JSON number above 2^53 loses digits inside `JSON.parse`, before any converter sees it, so the
  readers take ids from the raw text with `JSON.parse`'s source-text reviver (Chrome 114+)
  `[confirm in M2]`. A product known only from the sitemap is keyed by its handle until its id is
  read.
- **Which value wins.** Another source only **fills a blank**; it never overwrites.

  | Field | Taken from, in this order | Note |
  |---|---|---|
  | Price, compare-at price | `products.json` (or a collection's) → GraphQL → `.js` | All of one product's prices come from one source. `.js` prices: below. |
  | Barcode | `.js` (enrich) or GraphQL | `products.json` has none. An empty one (`""`) isn't a barcode and fills nothing (V288) |
  | Stock tracking (`inventoryManagement`) | `.js` (enrich) | `"shopify"` or the app that tracks it; `null`, not tracked, stays blank. Neither `products.json` nor GraphQL without a token gives it (V288) |
  | Image alt text | `products.json` (only in a variant's `featured_image`) → `.js` `media` → GraphQL `altText` | Seen on Shopify's Dawn demo store, 2026-12-15 (V235) |
  | Weight | `products.json` `grams` → `.js` → GraphQL | GraphQL gives a weight and its unit: grams and kilograms become grams by shifting the written digits; pounds, ounces and part grams stay blank, since Shopify's own rounding to whole grams isn't published (P1, V238). Each is counted (`weight-not-grams`) and has its own line in the panel's report, never among values "not in the expected format"; 0 is 0 g in any unit (V254) |
  | Variant image (the variant's own) | `products.json` → `.js` → GraphQL | GraphQL's `ProductVariant.image` "falls back to the product image if no image is available", and its schema has no other variant image field (no `media`; checked for 2026-10): a link to the product's first image is left blank, every other link kept (P1, D73, V252). `products.json` and `.js` give `null` for no image of its own |
  | Variant position | `products.json` | Neither fallback gives it: blank, never worked out from the order (V256) |
  | Tags | `products.json` → GraphQL | Spike 9, and both stores in the fallbacks' live check (V257): GraphQL returned tags without a token; refused → blank, labelled (§6.3) |
  | Variants past 250 | GraphQL, only once its cursor paging finished for that product | Otherwise the 250 stay, flagged "truncated by Shopify" (F5) |
  | Updated date | GraphQL `updatedAt` | Never `products.json`: its `updated_at` is the time of the response (spike 12). Whether GraphQL's is the product's own date `[confirm in M2]` |
  | Everything else | The product's main source | |

- **`.js` prices** (spike 13): the integer is 100 × the `products.json` price in every currency,
  JPY included. It is divided by 100 on its digits — never in floating point — and written the
  way `products.json` writes that currency: two decimals (`46500` → `"465.00"`), none where the
  job's `products.json` prices have none (`150000` → `"1500"` in JPY); with no `products.json`
  page to learn from, two decimals — so the sitemap load always writes two (`"1500.00"` in JPY,
  the same amount), and the panel says so (V251). In enrichment the `.js` price is only compared: a mismatch
  goes to the report, and the `products.json` price stays (SRS R213). It is compared on the
  list's own writing (two decimals or none, from the record's prices).
- **Enrichment matches variants by id** (V288): a `.js` variant the record doesn't have, or a
  record variant the `.js` lacks, fills nothing and counts the product as `changed`; a `.js`
  whose product id isn't the record's (the handle now names another product) gives nothing and
  counts as `replaced`.
- **Storefront API amounts** (V253, SRS R268): written as short as they can be (`"120.0"`, and
  `"1500.0"` in JPY, seen live). They are written with two decimals by adding zeros only
  (`"1500.00"`, the same amount), as the sitemap load does; an amount with more decimals stays
  as it is, and the panel says "Prices with two decimals".
- **Sources are recorded.** Every product keeps its main `source` (F5); a field filled from
  another source records that source too (P8).
- **A handle that points to two ids** (a product renamed or replaced during the scan): both are
  kept, never merged, and the report lists them.

### 6.3 Storefront GraphQL (D40)

From Shopify's Storefront API reference (checked 2026-12-10):
- tokenless access has a **query complexity limit of 1,000**, and a query over it fails with
  `MAX_COMPLEXITY_EXCEEDED`;
- the `@inContext` directive sets the country of the answer, and with it the currency;
- answers carry `X-Shopify-API-Version`, the version that actually answered. Shopify "falls
  forward" to a newer version when the requested one is no longer available.

What we do:

- **Market** (V243, SRS R262): a query without a country answers in the store's default market
  (spike 9: CAD on both online stores, for a requester in Pakistan). So when the load is for the
  prefix the user is viewing, and that prefix isn't `/`, every query names the visit's country
  and language with `@inContext(country:, language:)` — `Shopify.country`, the market country
  of the visit (F2), and `Shopify.locale`; spike 9 showed this works without a token (FR → EUR,
  GB → GBP). At the root, or under "Store default", no country is named: the visit's market can
  differ from the job's, since our requests carry no cookies (F2). The language goes as its
  base code (`fr-CA` → `FR`), except the four regional codes Storefront's `LanguageCode` lists
  (`PT_BR`, `PT_PT`, `ZH_CN`, `ZH_TW`; `EN_US`, for one, isn't valid — checked with Shopify's
  schema for 2026-10); a locale of another shape names no language.
- **Currency** (V243): no `/cart.js` — every price arrives with its currency code. The job pins
  the currency of its first priced answer. **A product in another currency stays out of the
  dataset** and is counted in the report ("priced in another currency than this load's (CAD)
  and left out"), so one dataset never mixes currencies (B7); so is a product whose variants
  mix currencies. Confirmed live on matrix rows 1 and 4/10 (2026-12-15): the pinned currency
  matched the same store's `products.json` load (V257).
- **Order** (V250): cursor paging follows Shopify's id order, not the store's own order
  (F5 step 4), so `fetchIndex` is id order here, and the panel says "Not in the store's own
  order".
- **Dates** (V255): `createdAt` and `publishedAt` come in UTC (`…Z`), where `products.json`
  gives the store's own offset. They are kept as received — the same moment in all 108 products
  of the live check — and compared as moments, never as text (SRS R270).
- **Errors inside a 200 answer** are read before §5.4's table:

  | GraphQL answer | Result |
  |---|---|
  | `MAX_COMPLEXITY_EXCEEDED` | Halve the page size and retry, down to one product per page; then "this product is too large to read" |
  | `THROTTLED` | Treated like a 429 (§5.4) |
  | A field refused because it needs a token `[code unknown: neither spike 9 nor the fallbacks' live check saw a refusal (V257); confirm in M2]` | Until a real refusal shows its code: an "unexpected answer", like errors only. Tags — the field Shopify's documentation says needs a token — can't come back blank on their own: the schema declares them always present, so a refused tag field blanks the whole answer (V239). Once the code is known, that field is removed from the query for the rest of the job and left blank, labelled |
  | `data` and `errors` together | The good records are kept; the rest count as failed |
  | `errors` only, any other code | "Unexpected answer" (§5.4) — never "0 results" |

- **Page size:** the starting number of products per query is set from the real query's
  `requestedQueryCost` (spike 9's test query cost 32 for 5 products × 3 variants) (in
  `core/shopify/graphql.ts`), and complexity errors shrink it at run time. A product with
  more variants than one query can carry finishes them with its own cursor queries (F5's
  truncation fallback).
  - **Measured** on Shopify's Dawn demo store with the real query, 2026-12-15 (V237): 25 products
    with 25 variants and 20 images each cost 283; one product with 100 variants, 66; with 25
    variants, 48; with 25 variants and 100 images, 52. Images are cheap, variants less so, and
    the cost grows more slowly than the number of products.
  - **So** (`shared/limits.ts`): each query asks for 100 variants and 250 images per product —
    Shopify's most, so no product's images are cut — starting with 10 products. Each answer's
    cost sizes the next query to fit 900 of the 1,000 points, at most doubling it (up to
    Storefront's 250). `MAX_COMPLEXITY_EXCEEDED` halves it. A product with more than 100
    variants reads the rest 250 at a time by its own cursor.
- **Version:** each release pins **one** stable Storefront API version in
  `core/shopify/versions.ts`, reviewed at every release (§14.4); the recorded fixtures use that
  version (§13.3). No guessing among several versions — each guess would be another request to a
  store that may be limiting us. If `X-Shopify-API-Version` names a different version, that goes
  to the diagnostics log (F14), and the shape checks (§6.7) guard the answer
  (spike 9: the panel reads this header; both online stores answered `2026-10`).

### 6.4 Addresses and paging

- **Addresses are built only with the `URL` API.** Every path part that comes from store data
  (product and collection handles) goes through `encodeURIComponent`. After building, the address
  must still be on the store's origin and under the job's pinned prefix; otherwise the item is
  skipped and reported ("unusable handle"). So a handle containing `?`, `#`, `/` or `..` can't
  change which address we request.
- **Paging, per reader:**

  | Reader | Paging | Page size | Stops when | Cap |
  |---|---|---|---|---|
  | `productsPage` | `page=N` | 250 | A page has fewer than 250, is empty, or adds no new ids; two failed pages in a row (D71) | 100 pages (Shopify's 25,000-object limit, F5) |
  | `collectionsPage` | `page=N` | 250 | Same | 100 pages |
  | `collectionProductsPage` | `page=N` | 250 | Same | 100 pages per collection |
  | `storefrontGraphql` | Cursor | §6.3 | `hasNextPage` is false | F5's fallback cost rule (asks before 50+ requests) |
  | `sitemap` | Index → files | — | All files read | 50,000 addresses per file (§6.6) |
  | `meta`, `cart`, `productJs`, `pageHtml` | None | — | — | — |

- **A page that adds no new ids stops the reader.** A store, or a proxy in front of it, that
  ignores `page=` returns page 1 again and again. Removing duplicates would hide that, while the
  scan made useless requests and looked complete. So the job ends `completed_with_gaps`: "The
  store ignored paging — loaded N products."
- **A failed page** (D71, SRS R259, V225) — one still failing after its retries (§5.4), a redirect
  (§5.5) or an answer of another shape — is recorded in the cursor and the report, and the next
  page is tried. Two failed pages in a row stop the load ("The store stopped serving its product
  list"); so does a failed first page, which leaves nothing saved: the job ends `failed`,
  `catalog-unavailable`. A page that fails at page 100 ends the load at the cap. The rule is
  `settlePage` in `core/catalog/load.ts`.
- **The fallbacks' failures** (V247, SRS R265, D72): a GraphQL page still failing after its
  retries stops the load (`pages-failing`) — its cursor can't skip a page. A `.js` answering 404
  is counted as a product that couldn't be read and the next is tried, without counting toward
  a stop; two other failures in a row stop the load. The rules are `settleGraphqlPage` and
  `settleItem` in `core/catalog/fallback.ts`.
- **The fallbacks' report** (V246, V330, SRS R264, R318) adds five counts to every load's report:
  `failedProducts`, `failedFiles` (the sitemap's product files that couldn't be read),
  `otherCurrency`, `variantsUnread` (products whose variants past 100 couldn't all be read) and
  `listed` (the sitemap's own count). `isComplete` requires the first four to be zero. A product still too complex for one query at one product per query stops the load
  (`product-too-large`, §6.3).

### 6.5 Parsing HTML and XML

- **HTML and XML are parsed in the panel** by `panel/dom/` (workers have no `DOMParser`). The
  adapters in `core` receive the parsing function from the panel, so they stay free of DOM code
  and testable without a document (D28). A parsed document is inert: its scripts don't run and
  nothing in it is fetched.
- **Broken XML is an error, never "empty."** `DOMParser` doesn't throw on bad XML; it returns a
  document containing a `<parsererror>` element. The parsing function checks for it and reports
  "couldn't read the sitemap" — never 0 products.
- **Data embedded in page scripts** (F2's `Shopify.theme` fallback, F7b's `var meta = {…}`): a
  small scanner in `core` finds the object's matching closing brace — respecting quotes and
  escapes, reading at most 2,000,000 characters of the already decoded text (V182) — and passes
  the text to `JSON.parse`. F2's fallback reads Shopify's assignments (`Shopify.shop = "…"`,
  `Shopify.theme = {…}`, `Shopify.routes.root = "…"`) the same way; a value that isn't JSON (a
  variable, a call) is skipped, and each value passes the probe's own checks (SRS F2 step 1). It is never run (`eval` is
  forbidden by our CSP anyway, §11.1). Text that isn't valid JSON → that feature is unavailable
  for this store, with the reason (F7b's own fallback still applies).
- **The panel's UI thread does the parsing,** so pages are parsed one at a time, only the listed
  values are kept, and each document is dropped right after (at most 10 MB per page, §5.4). Parse
  time is measured in M2 against B8's 100 ms goal.
- **Measured in M2 slice B** (V232, `docs/qa/m2-catalog-live.md`): a 100-page load of 25,000
  products — each page read as exact-id JSON (§6.2), converted and hashed on the panel's main
  thread, then saved — gave 8 tasks over 100 ms, the longest 122 ms; tasks of 50 ms or more added
  up to about 4.1 s of a 28 s load. 1,433 products gave at most 111 ms. The panel was a background
  tab, where Chrome draws nothing, so the real side panel may do worse. B8's goal was missed by a
  little, and M2's sign-off measurement was to decide whether reading and hashing pages moves to a
  worker. **It stays** (V328, `docs/perf.md`): in the real side panel, loading a heavy made-up store of
  25,000 products had no task over 100 ms in three runs (longest 79–94 ms). Twice that weight gave
  one of 101 ms, so the margin is thin: look again if a live load is slow.

### 6.6 Sitemaps

- `/sitemap.xml` is an index; it lists the `sitemap_products_N.xml` and
  `sitemap_collections_N.xml` files.
- **Which product files** (V234): the root index also lists each market's own files
  (`/en-fr/sitemap_products_1.xml` on Shopify's Dawn demo store, 2026-12-15). A load reads its
  prefix's own files when the index lists them — a language can translate handles — and the
  root's otherwise. Index entries that aren't product files are skipped; a product file's other
  addresses (its first is the home page) are counted, not read. The XML is parsed by
  `panel/dom/xml.ts`, which keeps each entry's `<loc>` and `<lastmod>` only.
- **Only addresses on the connected origin are used.** A sitemap can list another domain — the
  store's primary domain, or a per-country domain. Those addresses are counted in the report ("the
  sitemap lists N addresses on another domain") and never requested (B8, §5.5).
  `[check on the matrix stores how often this happens]`
- Handles are read from `/products/{handle}` and `/collections/{handle}` paths after removing a
  market or language prefix (e.g. `/en-ca/`); other addresses are ignored. Each handle keeps its
  `lastmod`.
- At most **50,000 addresses per file** (the Sitemaps protocol's own limit) and 50 MB (§5.4).
  Addresses past the limit are counted in the report, not read.
- **The sitemap load** (V248): `/cart.js` for the currency (F5 step 0), the index, then every
  product file. Handles are taken once each, in the files' order, and written as the job's items
  (§7.2) with the cursor; a file that fails is counted, and if every file fails the job ends
  `sitemap-unavailable`. Then one `.js` per item, up to 4 asked at once (the store limiter
  decides), each saved only after every item before it, like catalog pages (§5.3). A product's
  `page` in the snapshot is its item number + 1, so the report and store order read as for
  `products.json`.

### 6.7 When Shopify's answers change (D41)

- **Contract tests:** every adapter has recorded fixtures from the matrix stores (§13.3). A change
  that alters a converter's output for a fixture fails the test, so a change in Shopify's
  responses shows up in one place.
- **At run time,** each reader lists its essential fields: products and collections need `id` and
  `handle`, variants need `id`, `meta` needs at least one of its known keys. A single record
  without them is skipped and counted. **A page that has records but none with the essential
  fields** means the format changed: the reader stops with "Shopify's answer for <feature>
  changed — this feature is off for now", the event goes to the diagnostics log (F14), and the
  reader stays off until the panel is reopened. Every other feature keeps working (B7: "a failing
  adapter disables only its feature"). Each reader is switched off on its own: a collection's
  product page that changes turns off collection loads, never the store's product list, though
  both use the same converter (V262).

## 7. Data layer

### 7.1 Where data lives

| Data | Where | Why |
|---|---|---|
| Settings, URL rules, CSS selector history | `chrome.storage.local`, **one key per setting** (§12.1, D45) | Small; never `chrome.storage.sync` (F14). Two windows changing different settings can't overwrite each other; every panel follows `storage.onChanged` |
| Connect hand-off from the service worker | `chrome.storage.session` | Memory only, gone at browser restart |
| When clean-up last ran (`cleanup:lastRunAt`) | `chrome.storage.session` | Keeps clean-up to once an hour across panels (§7.4); a browser restart lets it run again (V155) |
| Which Store Scan version last created or upgraded the database (`data:madeBy`) | `chrome.storage.local` | Readable when IndexedDB refuses to open, to name the version needed (§7.3, D62, V154) |
| Everything else | IndexedDB database `storescan` | Large; usable from workers; `unlimitedStorage` |
| Chosen save folder (F11) | IndexedDB (folder handles can be stored there) | Chrome asks for permission again when it's used |
| The product selection, the list's view (search, filters, sort, open product, scroll) and the list rows already read (F7) | The panel page's memory, per store (`panel/selection.ts`, `panel/listView.ts`, `panel/browseItems.ts`; an open export dialog's choices per load, `panel/exportView.ts`, V310); rows for the last 3 stores | Survives a tab switch and a rescan, not a closed panel (SRS R277, D76, V270) |

### 7.2 IndexedDB schema, version 1

| Store | Key | Indexes | Holds |
|---|---|---|---|
| `stores` | `storeKey` | `lastUsedAt`, `myshopifyDomain` | Store (B10) and its history flag |
| `snapshots` | `id` | `[storeKey, kind, finishedAt]`, `pinned`, `deleteAfter` | Profile, catalog, collection and collection-list snapshot headers (B10), incl. the report (V263) |
| `productRecords` | `hash` (`v1:<SHA-256>`) | — | One normalised product with its variants and images, **shared by every snapshot with identical content** (F13) |
| `snapshotProducts` | `[snapshotId, productId]` | `hash`, `[snapshotId, fetchIndex]` | Which record a snapshot holds, plus store order and `source`; `enriched` (`{source: "product.js", at, fields}`) once F5's enrichment read the product (D78) |
| `collections` | `[snapshotId, collectionId]` | — | A collection list's Collection (B10): `listIndex` (the store's order), `foundVia` (`list` in v1, D75) and the record (V263) |
| `memberships` | `[snapshotId, collectionId, productId]` | `[snapshotId, productId]` | Which products each collection holds, with `position` (collection order), on the collection-list snapshot of a `membership` run (F6 step 4, D77, V278) |
| `jobs` | `id` | `state`, `storeKey` | §5.1 |
| `jobItems` | `[jobId, seq]` | `[jobId, part]`, `[jobId, status]` | A job's planned work and its result — SavedFile (B10) for image jobs. `status`: planned, in part N (pending), saved, failed (§9.1 step 8); `downloadId` while Chrome is downloading it (§9.6). For a sitemap load, one product each: `handle`, `lastmod`, `status` planned, saved or failed, and the failure's `reason` (V248); for an enrichment, one chosen product each: `productId`, `handle`, `status` and `reason` (V286) |
| `hostGrants` | `origin` | — | HostGrant (B10), plus the ids of the jobs using that site (§12.2) |
| `fingerprints` | `"active"` | — | The app and theme list in use — the bundled copy seeded at start-up (§4.6), or a newer signed update — as `{list, source, storedAt}`, `source` being `bundled` or `updated`; and `lastCheck {time, result}` once a check has started (F15, V187, V347) |
| `diagnostics` | `id` | `time` | DiagnosticEntry, pruned to 1 MB / 7 days on every write (F14) |
| `handles` | `name` | — | The chosen folder handle (F11) |

- **`storeKey`** is the storefront's host as the browser shows it. A store reached through two
  domains gets two entries, linked by `myshopifyDomain` and shown together in History.
- **Ids** of snapshots, jobs and diagnostics entries are random UUIDs (`crypto.randomUUID()`), so
  history imported from another computer can't collide with ours (§7.5).
- **Index names** (as `db/schema.ts` creates them): an index on one field is named after it; the
  compound ones are `storeKindFinished` (`[storeKey, kind, finishedAt]`), `snapshotFetchIndex`
  (`[snapshotId, fetchIndex]`), `snapshotProduct` (`[snapshotId, productId]`), `jobPart`
  (`[jobId, part]`) and `jobStatus` (`[jobId, status]`). `pinned` is stored as 0 or 1, because
  IndexedDB can't index booleans (V157).
- **Record hash** (D43) = `v1:` + SHA-256 of the normalised product written in the **JSON
  Canonicalization Scheme (RFC 8785)**, which fixes key order, number format and string escaping.
  Missing fields are left out, never written as `null`; arrays keep their order. The `v1:` prefix
  names the scheme: if it ever changes, old and new records are told apart instead of silently
  stored twice. Our records hold only strings, numbers, booleans, arrays and objects, so the
  canonical writer is a small hand-written function, tested against RFC 8785's own examples.
  Everything that changes from scan to scan (store order, source, flags) sits in
  `snapshotProducts`, so an unchanged product really is stored once (D18).
- **Transactions never wait on anything but the database** (V40). IndexedDB commits a
  transaction as soon as the code waits on something else — a SHA-256 digest, a fetch, a worker —
  and later writes then fail. So every writer prepares first (hashes, converted records), then
  opens one transaction and only issues database requests until it finishes. A browser test
  guards this (§13.1).
- **A catalog load writes as it goes:** its snapshot's id is chosen when the job starts, but the
  snapshot is written with the first saved product — or when the load ends, if it ends with
  none — status "in progress" (V249); until then a checkpoint holds only the cursor and the job's
  items, and a fallback's cursor records whether the header exists (`saved`). Each page's records,
  membership rows, the store row and the job cursor are saved in one transaction (§5.3). While in
  progress, its `finishedAt` is the time of the last saved page. A load that ends before its first
  page is saved leaves no snapshot; its job record says why (`failed`, §5.6). If the snapshot it
  already wrote is gone or being deleted, the page writer aborts and the job fails `data-deleted`
  (V224).
- **Collections write the same way** (V263, D74). A single collection's snapshot
  (`kind: "collection"`) is written by the catalog's page writer; its header adds `collection`
  (the scope's collection) and its report holds no store count. A collection list's snapshot
  (`kind: "collection-list"`) holds `origin`, `market`, the times, its status and its report
  (the store-reported collection count, collections received, pages read, failed pages,
  duplicates, warnings and why it stopped); each page's `collections` rows, the header, the store
  row and the job cursor are saved in one transaction. A resumed list reads back the ids it holds,
  so each collection is saved once.
- **A `membership` run writes a collection list too** (D77, V278): its own collection-list
  snapshot, then, for each page of a collection's products, that page's `memberships` rows
  (`{snapshotId, collectionId, productId, position}`), the header — whose `membership` report
  counts the collections listed, read, not published and not reached, the products listed, the
  gaps and why it stopped — the store row and the job cursor, in one transaction
  (`db/membership.ts`). A product listed twice in one collection keeps its first place; a
  collection resumed mid-way reads back the ids it holds. The collection filter (F7) reads the
  newest list snapshot whose report says the run is over (`done`), and its rows only when that
  snapshot changes (`panel/membership.ts`).
- **Enrichment writes into its catalog** (D78, V289): for each product it reads, the new
  record (hashed before the transaction, V40), the product's `snapshotProducts` row with its new
  `hash` and `enriched`, the job item, the snapshot header — whose `enrichment` report counts
  products listed and read, values filled per field, prices that differ, changed, replaced, not
  found and failed, and why it stopped — and the job cursor, in one transaction
  (`db/enrich.ts`). A product it read but filled nothing in keeps its record and hash and still
  records `enriched` with no fields. The record the row used before is deleted in the same
  transaction when no other row's `hash` names it (another snapshot holding the same content keeps
  it). The header keeps its `finishedAt`, status and report, so the load keeps its place in
  History. A header that is gone, isn't a catalog, or is being deleted aborts the write, and the
  job fails `data-deleted`. Since an enriched row's hash changes, the comparison (F13, M6) can't
  take an equal hash as an unchanged product across an enriched and an unenriched snapshot; it
  leaves enriched fields out unless both rows are enriched (SRS R290).
- **A record is always written together with its reference** (V41): the writer `put`s the record
  (same content, same key — harmless if it exists) in the same transaction as its
  `snapshotProducts` row, and never relies on an earlier "already stored" check. IndexedDB runs
  overlapping write transactions one after the other, so a clean-up in another window can never
  delete a record between the check and the link.
- **Profile snapshots** (F13, SRS R236): a visit whose profile equals the store's newest one
  (same values from the same sources) adds no snapshot; it moves that snapshot's **`lastSeenAt`**,
  which the panel's "as of" shows (V177). The store row is updated in the same transaction. In M1
  a profile snapshot holds `market` = `routes.root`, `currency` = the viewing currency with
  `currencyConfirmed: false` (only a catalog load confirms a currency, SRS F5 step 0), `locale`,
  the sources used, `status: "complete"`, `pinned: 0` and the profile itself (V178). Since slice E each new snapshot also records `fingerprintVersion`, the list
  in use; an unchanged revisit leaves it as it was. Theme labels are never stored: they are worked
  out when shown, from the snapshot's raw `Shopify.theme` and the list in use (D68, V188).
- **The apps of a profile snapshot** (`apps`, SRS R342–R344; V364–V366): the matches as they were
  shown, the list's version, and `pages` — per page its kind, path, `from` (`open` or `html`), first
  and latest look, whether the second look (§4.4) was over, what it was asked for, and its raw
  signals. An optional field, so the layout
  version stays (§7.3). `core/fingerprints/findings.ts` decides, `db/profiles.ts` `saveApps` writes,
  in one transaction:
  1. a reading from before the visit began is passed over: the panel may still hold it (§4.4);
  2. a page the snapshot holds is replaced by its new reading. If it was read on an earlier visit
     and its High or Medium apps differ, **a new snapshot starts** with the same profile and only
     this visit's pages, and the earlier one's `lastSeenAt` goes back to its last visit;
  3. a page it doesn't hold is added when it is the first of its kind or shows an app the others
     don't, up to 10.

  A reading from before the second look never replaces another look's, and an app it lacked doesn't
  count as added later: the user may have left the page before the app loaded. Two readings are
  compared with the list in use and only by the names both were asked for, so a new list never looks
  like a change in the store (F15). Clean-up and "Delete all history" read
  snapshots one row at a time, since a row can now hold tens of kilobytes.
- **Deleting a snapshot or a store** (F13):
  1. the delete takes `snapshot:<snapshotId>` exclusively (§5.2) — it waits for an export
     reading that snapshot ("Deleting after the export finishes") — then marks the snapshot
     `status: "deleting"`, hidden everywhere from then on;
  2. its rows are removed in chunks of 500, each chunk in one transaction that also deletes the
     records no other snapshot uses (found through the `hash` index);
  3. the header goes last.

  A delete cut off halfway (panel closed, crash) is finished by the next start-up's clean-up
  (§4.6). Deleting a store removes all of its rows this way (F13 acceptance).

  **"Delete all history"** (F13, SRS R253) uses the same locked, chunked delete from M2 on
  (M1's single transaction, V179, is gone). It deletes the snapshots and stores that existed when
  the user confirmed, one snapshot at a time under its exclusive lock; a snapshot that a running
  scan or export holds is waited for, and the panel says "Waiting for a running scan or export to
  finish, then deleting…". Then queued or paused jobs whose snapshot it deleted are cancelled
  (`data-deleted`, §5.6) (V214).

### 7.3 Opening and upgrading (F0, D42)

- **Only the panel's start-up creates or upgrades the database** (§4.6, step 1), when a panel
  first opens after install or an extension update.
- **Workers open it only after start-up has finished** — the panel tells each worker so when it
  starts it — and always at the exact `DB_VERSION` from shared code. Opening without a version
  would create a blank database with no tables if none existed yet, and the panel's real setup
  would then never run. If a worker's open would trigger an upgrade, the worker aborts it, stops
  and reports; it never upgrades.
- **Every connection closes itself when an upgrade is requested** (the `versionchange` event):
  panels and workers then reopen at the new version. A job in progress can't record a pause on a
  closed connection: its run ends, the failed finish is logged (`jobs.finish-failed`, §11.7), and
  its record stays `running` until a start-up finds no window holding it and pauses it as a closed
  panel's (§4.6 step 3); the user resumes it (V230). The upgrading window's own start-up may run
  while the old window still holds the job, so it can take a later start-up.
  If an older connection still blocks the upgrade (the `blocked` event — e.g. a window left from
  before the update): "Close Store Scan in your other windows to finish updating."
- **Upgrade steps change only the layout** (tables and indexes), in numbered steps in
  `db/upgrades.ts`, each tested on a database created by the previous version (§13.1). The upgrade
  transaction can't wait on anything else (§7.2), so **data changes** (e.g. recomputing hashes)
  run afterwards as resumable steps in normal transactions, with a progress marker; until they
  finish, the panel shows "Updating your data…" and starts no jobs.
- **If an upgrade fails,** IndexedDB rolls it all back and the old database stays exactly as it
  was. The panel opens it at the old version, **read-only**, and shows "Data upgrade failed —
  export your history" (F0). The export here is a **plain dump of every table** (§7.5 format), so
  it works on any older layout — the new code never has to understand the old one. Nothing is
  deleted. The log names the error that stopped the upgrade, not the "AbortError" IndexedDB reports
  for the rollback (V331).
- **An older version meets newer data** (D62) — a teammate goes back to an earlier release after
  a database upgrade: opening fails with IndexedDB's `VersionError`. The panel shows "This data was
  made by a newer Store Scan (version X). Install that version or newer." It starts no jobs and
  **deletes nothing**. `VersionError` says only that the data is newer, so **version X** comes
  from `data:madeBy` in `chrome.storage.local`, written by every start-up that creates or upgrades
  the database (§7.1); without that key the message leaves the version out (V154). Older code can only do this if it already knows how, so **this handling
  ships from the first release**. Releases that upgrade the database say so in `CHANGELOG.md`
  (§14.4). → **SRS change applied in SRS v1.2 (§16, item 11).**

### 7.4 Clean-up and storage

- Runs when the panel opens, at most once an hour, holding the browser lock `cleanup` (§5.2) so
  two windows never clean up at once. **It skips any store with a heavy job running** (its
  `heavy:<storeKey>` lock is held) **and any snapshot in use** (its `snapshot:<id>` lock can't be
  taken); both are tried again at the next clean-up. It removes:
  - data kept while history is off, past its `deleteAfter` (24 h after last use, F13);
  - deletes left unfinished (§7.2);
  - diagnostics beyond 1 MB or 7 days;
  - finished jobs, 24 h after they finished — a finished job has no resume window (V215).
- **Expired data is gone on read, even before it is deleted** (D44). There is no background timer
  (no `alarms` permission, B9), so data kept while history is off is physically deleted the next
  time a panel opens. Until then, every read in `db/` filters out rows past their `deleteAfter`:
  never shown, exported or resumed. → **SRS change applied in SRS v1.2 (§16, item 5).**
- Catalog snapshots beyond the retention setting are **offered** for clean-up, never deleted
  without asking (F13, B7).
- **Running out of space:** a write that fails with `QuotaExceededError` is rolled back whole —
  nothing half-written. The job pauses with "Not enough disk space for Store Scan's data" and the
  panel offers clean-up (§5.6).
- `navigator.storage.estimate()` feeds the "storage used" meter; the panel warns at 80 % (B7).
  **Measured** (2026-12-22, V325): with `unlimitedStorage`, `quota` is the disk's free space plus
  what we already use — 20.02 GiB on a disk with 20.03 GiB free, and still 20.02 GiB after 100 MiB
  were written. Without the permission it was 10 GiB. So 80 % means "the space left on this disk is
  a quarter of what Store Scan holds": with 100 MB saved, the warning would come only at 25 MB
  free. F13's meter therefore needs a floor in free space beside the 80 %; its size is to be agreed
  when the meter is built.

### 7.5 History export and import (F13)

- **Export:** a ZIP (zip.js) holding `history.json` (format version, extension version, date) and
  one NDJSON file per store (store, snapshots, records, membership).
- **What the file never holds** (it is meant to be shared): settings (F14 has its own export),
  site permissions (`hostGrants`), the chosen folder (`handles`), jobs, and the diagnostics log.
  Data past its `deleteAfter` is left out too (§7.4).
- **Import is untrusted input:**
  - runs in a worker, reading the ZIP and each NDJSON file **one line at a time** — never the whole
    file in memory; format version check; size caps per file and per line;
  - **zip-bomb limits,** checked while unpacking: total unpacked size, number of entries, and the
    ratio between packed and unpacked size (values in `shared/limits.ts`). Passing any of them
    stops the import at once: "This file is not a Store Scan history export";
  - every record re-checked by the same converter checks (§6); hashes recomputed — a record whose
    content doesn't match its hash is dropped and reported; records merged by hash;
  - **a snapshot whose id already exists** is skipped and reported as "already imported" — ids
    are UUIDs (§7.2), so the same id means the same snapshot.

## 8. Exports (F8)

### 8.1 Pipeline

1. The export dialog collects scope and options and shows the SRS warnings (currency, language,
   gaps, the "Export anyway" gate).
2. **The export holds the browser lock `snapshot:<id>` in shared mode** for its whole run (§5.2,
   D46). A scan writing to that snapshot, and a delete, take the same lock exclusively, so they
   wait ("Waiting for the export to finish") and the file never mixes two states. Exporting a
   paused scan ("Export anyway") includes only what was saved before the export started.
3. `csv.worker` opens IndexedDB itself and **streams** the scope's products in chunks of **500
   products or about 5 MB, whichever comes first** — one product can have 2,048 variants — never
   the whole catalog in memory (F8).
4. Rows are built per product — all of one product's rows together, in Shopify's order (F8) —
   through the CSV writer (§8.2), encoded as UTF-8 and appended to the current part.
   - **Part size is counted in encoded bytes,** not characters. A new part starts before
     **15,000,000 bytes**, at a product boundary. That is the smaller reading of Shopify's
     "15 MB", so the file fits whichever one Shopify means.
   - **A product too large for one part on its own** goes in a part by itself and is flagged in
     the report: "over Shopify's 15 MB file limit — Shopify will refuse this part."
5. Each finished Shopify CSV part goes through the copied upload-tool validator; what its result
   does is in §8.5.
6. **Delivery:**
   - to the chosen folder (§9.4): each file is written to Chrome's temporary copy and appears
     under its real name only on `close()`, so an unfinished file never appears;
   - or as a Blob to the panel for the downloads API (§9.6): a download starts only from a
     complete Blob.
7. The report (§8.6) is written last.

- **Built so far** (slices G1 and G2, V296, V304): every format through the downloads API; the
  chosen folder comes with F11. The analysis CSV and JSON are one file each: a chunk becomes a Blob
  in the worker at once and the file is a Blob of those, so the worker holds one chunk, not the
  file. The Shopify CSV is parts (`core/export/shopify-parts.ts`): the worker holds one part at
  most, checks it when it is complete, then keeps it as a Blob. Every file is built before the
  first is saved, so an export cancelled or failed while building leaves nothing behind.
- **The collections list is built in the panel, not in the worker** (slice G3, V315;
  `app/collections-export.ts`): its descriptions become plain text through the DOM (§6.5), which a
  worker doesn't have. It is one job of the same `export` type, with the same locks, saving
  (`app/export-files.ts`) and report. It works in chunks of 250 collections and saves its progress
  after each, which gives the panel's thread a turn. Measured once (2026-12-22), in Vitest's Chromium
  on the build machine: the most a store lists, 25,000 collections, each with a 1.7 kB description,
  takes 5.2 s, and no single block is longer than 0.1 s.
- **Files on the disk always get their report** (V306), also when the export is cancelled between
  them — except when the panel closes, which leaves nothing to build it with.
- **A cancelled or failed export in parts** keeps the parts already finished, but its report is still
  written and says at the top: "Export incomplete — parts 1–2 of 4 written. Don't import these
  files." The total is always known, since every part is built first. An unfinished part is never
  left behind.

### 8.2 One CSV writer, two profiles (D47)

Every CSV the extension writes goes through `core/export/csv-writer.ts` with one of two profiles.

| | Shopify profile | Analysis profile |
|---|---|---|
| Used for | Shopify import CSV (F8) | Analysis CSV (F8), collections list (F6), comparison export (F13), image manifest (F9, §9.1) |
| Encoding | UTF-8, no BOM | UTF-8 with BOM |
| Line ends | LF | LF |
| Separator | Comma | Comma, or semicolon from the setting (F14) |
| Decimal mark | As received | `.`; with semicolons, `,` (§8.4, D48) |
| Quoting (RFC 4180) | A field is quoted if it contains `"`, the separator, CR or LF; quotes are doubled | Same |
| Formula protection | **None** — it would change the imported data. Cells starting with `= + - @` are listed in the report instead (B7) | A cell starting with `= + - @`, tab or CR gets a leading `'` |

### 8.3 Shopify import CSV

- **Columns and value formats** come from `core/export/shopify-columns.lock.json` and are
  cross-checked with the copied `columns.ts` (F8, R18). A test compares our header row with the
  locked sample **byte for byte** (B11).
- **The lock comes from a real admin export** (V311, SRS R304) the user made on 2026-12-22. The file
  itself isn't in the repository, since it holds real product data; the lock keeps its header
  without that store's own metafield and market columns, and names the columns we leave out and why.
  A newer export replaces it the same way: header, both lists of names, spellings.
- **Two header sets, one mapping:** the lock lists the same columns under the older and the current
  names; `columns.ts` says which value each name holds, so a name it doesn't know fails at once.
  Either set has one barcode column (Shopify refuses a file with two).
- **Rows** (`core/export/shopify.ts`, V303, V312): variant n and picture n share row n, as the admin
  writes them; the product's own cells are on row 1. Prices exactly as the store gave them; a picture's alt text
  from the picture, or from a variant that shows it; `//cdn…` gets `https:`, a bare path its store.
- **The "Collection" column** (V320–V322, SRS R313–R316) is there only when the setting names a rule.
  It isn't in the lock, since Shopify never exports it; `shopifyColumns` adds it last, and the test
  against the real header is about the file without it. The rule is `core/export/placing.ts`: one
  order of the collections, each product going to the first that lists it. `db/placing.ts` reads the
  run in the worker, in one transaction with its header, one collection's product ids at a time.
  Measured once (2026-12-22), in Vitest's Chromium on the build machine: 2,000 collections with
  200,000 members take 1.0 s.
- **Columns nothing public fills stay, blank** (D79): cost, SEO, category, tax code, stock tracker, gift
  card. A test names them, so a new one can't appear without the overwrite warning being looked at.
- Writing rules: the Shopify profile (§8.2).

### 8.4 Analysis CSV, Excel and JSON

- **Analysis CSV:** the analysis profile (§8.2), columns as in F8. Values come from
  `core/model/definitions.ts` — the same code the list, filters and stats use, so the file and the
  screen always agree (F7).
- **Excel and the semicolon setting** (D48): the semicolon setting exists for Excel in regions
  that write `64,80`; there, `64.80` may be misread `[confirm in M2 with German and French Excel
  settings]`. So with semicolons, price, compare-at price and discount % are written with a
  decimal comma. The change is to the text only (`64.80` → `64,80`) — the number is never
  recalculated (B7). → **SRS change applied in SRS v1.2 (§16, item 7).**
- **Excel and long numbers:** opening a CSV directly lets Excel drop leading zeros (`00123` →
  `123`) and show barcodes as `1.23E+12`. No CSV trick prevents that without changing the data, so
  the export dialog says: "To keep SKUs and barcodes exact, open this file with Excel's Data →
  From Text/CSV." XLSX (v1.1) solves it properly.
- **Collections list** (`core/export/collections.ts`, V316, SRS R309–R312): the analysis profile, or
  JSON with the products file's shape (`"collections": [`, format `store-scan-collections`). "Products
  loaded" comes from `db/readings.ts`: the headers of the store's finished single-collection loads, and
  the membership rows of its latest finished run, counted in one transaction with that run's header,
  so a run being deleted is never counted short.
- **JSON:** the metadata header first, then products, each written with `JSON.stringify`, as a
  stream (`{"meta": …, "products": [` … `]}`), so it never needs the whole catalog in memory.

### 8.5 Reusing the upload tool's validator (D11)

- **What is copied:** 16 files (3,308 lines by `wc -l`, V206) from `shopify-upload-tool/packages/core/src` —
  `pipeline/validate.ts` and everything it imports (parse, headers, model, normalize, rules,
  findings, fixes, `catalog/types.ts`) — into `vendor/upload-tool-core/`, keeping their folders.
  Nothing from `diff/`, `write/` or `shopify/`: they need Node's crypto module or the network.
- **CSV parser:** the copied `parse-file.ts` imports `csv-parse/sync`. Vite maps that to
  `csv-parse/browser/esm/sync`, the package's own browser build, so no copied file is edited.
- **Our tools leave `vendor/` alone:** it is in `.prettierignore` and ESLint's ignores, so
  `npm run format` can never rewrite a copied file and break its recorded hash (V206).
- **Never import the upload tool's `index.ts`:** it also loads the diff and write code, which needs
  Node's crypto module.
- **`SOURCE.json`** records the upload tool commit and a SHA-256 for every copied file.
- **`npm run sync:upload-core`** copies the files again from `../shopify-upload-tool` (path
  configurable) and updates `SOURCE.json`.
- **`npm run check:upload-core`** runs as part of `npm test`:
  - **fails** if a copied file no longer matches its recorded hash (someone edited the copy —
    fixes belong in the upload tool);
  - **warns** if the upload tool's current files differ from the copy (the copy is behind).
- The upload tool keeps its own tests for these files. Ours test the joint: an export passes
  `validateFile` with no errors.
- **What the result does** (V50):
  - **errors** are shown in the export's row in the jobs list with the product handles (V305): the
    job pauses with nothing saved, and saving needs an explicit confirmation ("Save anyway — Shopify
    may reject these rows"). The files are built again then, and the user is asked again only if
    there are more problems than they agreed to. The report lists them;
  - a handle on two products, a part over 15 MB and a part that couldn't be checked ask the same way;
  - **warnings** are shown and listed, nothing more;
  - **if the validator itself throws,** that part is marked "couldn't be checked" — in the dialog
    and the report — and never counts as passed;
  - **across parts:** the validator checks one part at a time, so our own check runs over the
    whole export for a handle used by two products, which would land in different parts;
  - the report records which upload-tool commit did the checking (`SOURCE.json`).
- **Our own notes for the report** (V307), gathered while the rows are built: more than 3 options,
  pictures over 5000 pixels a side, cells that start like a formula, and what a description links to
  or shows from the source store (`core/export/links.ts`; relative links and cdn.shopify.com
  pictures count, SRS R302).
- **Only the worker loads the validator** (`core/export/validate-part.ts`): the panel shows results
  through `import-check.ts`, which doesn't import it.
- **Measured once in M2 slice G2** (2026-12-22), in Vitest's Chromium on the build machine: 12,000
  made-up products with 3 variants and 4 pictures each (24 MB, two parts) take 0.5 s to build and
  2.1 s to check; a full 15 MB part takes 1.3 s to check, in the worker, so the panel stays free.

### 8.6 File names and the report

- **Names:** `<domain>_<scope>_<currency or "currency-unconfirmed">_<date>-<time>_partN.csv` (F8),
  with:
  - the time added (`2026-12-10-1430`, local time), so two exports on one day don't overwrite or
    renumber each other;
  - the domain written for file names: lower case, internationalised domains in their `xn--` form,
    nothing outside letters, digits, `.` and `-`;
  - `_partN` only when there is more than one part.
- **The report takes the CSV's name:** `<same name>_report.txt`. A fixed `report.txt` would
  become `report (1).txt` next to a second export and lose its link to its CSV. → **SRS change
  applied in SRS v1.2 (§16, item 6).**
- **Contents:** built from the job report and the dialog's state, with exactly the fields F8
  lists. One generator serves every export and is tested against a golden file.
- **The same words everywhere** (V297): what a load's report says is one list
  (`core/catalog/lines.ts`), shown by the panel, the export dialog and the report. The dialog's
  warnings and the gate are `core/export/notes.ts`, which the report calls again, so it can't miss
  a warning the dialog showed (F8 acceptance). A collection list's lines are there too, and its
  dialog and report share `listWarnings` (V317). The "Collection" column has a section of its own,
  counted while the file is written (`placed` in the import check, V322).
- **At most 1,000 products are named for one reason** (`EXPORT_NAMED_MAX`, SRS R296), then counted.
- **Store text can't fake report lines:** a product title containing a line break and "No
  warnings" would otherwise print a fake line. So store text in the report is one value per line,
  line breaks and other control characters are shown escaped (`\n`), and text-direction
  characters (e.g. U+202E) are neutralised.

### 8.7 Characters that can't be written as they are

- Store text can contain **lone surrogates** — broken characters that UTF-8 can't store. The
  encoder silently swaps each for the replacement character U+FFFD. We count those swaps and list the products in the
  report.
- **Control characters** (NUL and the others except tab, CR and LF) can break Excel or an import.
  They are kept as they are — removing them would change the data — and the products are listed
  in the report.
- **JSON has neither problem:** `JSON.stringify` writes both as escapes, so nothing is swapped and
  nothing is reported.
- Nothing changes without being reported (P2).

## 9. Image pipeline (F9, F10, F11)

### 9.1 Stages

plan → ask → fetch → check → transform → name → write → record → report

1. **Plan** (panel): list the items (from the catalog or an F10 scan); apply URL rules (regex
   worker, tried on one sample first, F10); compute the host list; estimate size and time; apply
   the 500-image and 100 MB confirmations (F9, F10). Items are written to `jobItems`.
2. **Ask** (panel, inside the Start click, before any `await`): `permissions.request` for the exact
   origins we lack (F11, §12.2). Refused → the downloads-API route (§9.6).
3. **Fetch** (panel, through the host's limiter, §5.4): streamed with a byte counter; stops at
   100 MB and asks (F10). `data:` images are decoded locally; `blob:` images are read in the page
   (§4.4). The bytes are transferred to the image worker without copying. Plain `http://`
   addresses are fetched like any other — Chrome doesn't block them from extension pages
   (spike 6, V125) — and the manifest marks them "fetched over plain http" (F11).
   - **Memory budget** (D50): at most **128 MB of image data** downloading or waiting for the
     worker at once, across all image jobs; further downloads wait their turn. A single image over
     the budget (the user agreed to a large file, F10) runs on its own.
   - **An image that answers with a redirect** can't be followed (§5.5: we can't see where it
     points, so we can't ask for access). It is listed "this image moves to another address" and
     offered through the downloads-API route (§9.6), where Chrome follows the move itself, as
     right-click "Save image as" does. The user agrees in the dialog, because that route sends
     the user's `SameSite=None` and `Lax` cookies for the site (spike 3, V123).
     `[check how often image hosts redirect on the matrix stores]`
4. **Check** (image worker) (D51): **the first bytes decide** the type (JPEG, PNG, GIF, WebP, AVIF,
   SVG, BMP, ICO, TIFF, HEIC — F11). The declared `Content-Type` must be an image type or a
   generic binary type (`application/octet-stream`, `binary/octet-stream` — storage services such
   as S3 often send these), never HTML, JSON or text. SVG has no fixed first bytes, so it must be
   declared `image/svg+xml` and parse as SVG. Otherwise "not an image (server sent text/html)".
   → **SRS change applied in SRS v1.2 (§16, item 8).** SHA-256 of the bytes as received.
5. **Transform** (image worker; SVG in the panel): §9.5.
6. **Name** (`core/images/naming.ts`): F11's variables and Windows-safe rules, the 150-character
   path limit with a short hash, `-2`/`-3` for duplicates within the job. **Duplicates are found
   on a folded name** — lower case, and Unicode NFC so the two ways of writing "é" match — because
   `Photo.jpg` and `photo.jpg` are one file on Windows and macOS: unzipping would silently overwrite
   one.
7. **Write:** ZIP (§9.3), a chosen folder (§9.4) or the downloads API (§9.6).
8. **Record** (D49), in two steps:
   - when an image goes into a ZIP part, its item becomes **"in part N, pending"** — not saved
     yet, because the part can still be lost;
   - when the part is **delivered** (download complete, or file closed), all its items become
     **saved** (SavedFile, B10) in one transaction, together with the cursor (§5.3). A loose file
     is saved when its own download completes or its file closes.

   A resume rebuilds the unfinished part from its first item; finished parts stay finished (F9).
9. **Report and manifest:** the F9 or F10 columns; one manifest per part (F9). The manifest is a
   CSV written with the **analysis profile** (§8.2): alt text and links come from the store, so
   formula protection applies.

### 9.2 Duplicates

The same URL in one job is fetched once; different URLs with the same SHA-256 are found after
fetching. By default the file is written into every product folder that uses it; "store once"
writes it once and the manifest points to it (F9).

### 9.3 ZIP writing (D5)

- zip.js `ZipWriter` runs in `zip.worker`, imported from **`@zip.js/zip.js/lib/zip-core.js`**,
  with `useWebWorkers: false` (we are already in a worker). Images are added **stored, not
  compressed** (`level: 0`): they are already compressed, so compressing again costs time for
  almost no gain. **Spike 16** confirmed that this starts no Worker and compiles no WebAssembly
  under the extension's page rules. The package's main entry and its `dist/` bundles embed a
  worker and a WebAssembly module, so they are never imported; the release build checks this
  (§14.4).
- zip.js switches to Zip64 by itself from 65,535 entries or 4 GiB. With the part limits below, a
  part never gets there; Zip64 is a safety net (Windows Explorer opens zip.js's Zip64 files —
  spike 16).
- **Parts, on every route** (D49): the worker counts bytes and entries written; before an entry
  would take the part past **1.9 GB or 10,000 entries**, it closes that part and starts the next.
  Parts are what make resume work (F9: "only the part in progress restarts"), so a ZIP in a chosen
  folder is split too.
  - **Why 10,000 entries:** zip.js keeps 2.4–2.7 KB per entry until the part closes, with 8–14 KB
    more passing through. Spike 16: 5,000 entries peaked at 69 MB of JavaScript heap; 70,000 took
    the extension's process to about 1 GB. A part of 10,000 should peak near 140 MB on its own,
    under B8's 300 MB panel goal `[estimate from spike 16; measure in M4]`. With images of about
    200 KB, 1.9 GB is reached first anyway; the limit matters for small images.
  - Downloads API: a finished part becomes a Blob (Chrome keeps large Blobs on disk), is handed to
    the panel, and is released once Chrome reports the download complete or interrupted (F11).
    One part in memory at a time.
  - Chosen folder: each part is its own file, written as it goes in 4 MB writes (§9.4).
- A single file larger than a part (over 1.9 GB) is saved on its own, outside the ZIP, with a note
  in the report.

### 9.4 Saving to a chosen folder (F11)

- `showDirectoryPicker()` is called in the click handler; it opens from the real side panel
  (spike 5 in Chrome 157: 1 GB written in about 13 s). The folder handle
  is stored in IndexedDB `handles`; when it's reused, `requestPermission` (needs a click) asks
  Chrome's permission again.
- Files and ZIPs are written with `createWritable()` **in the worker**: spike 5 showed a Worker
  writing with it, and file handles can be posted to a Worker (they are serializable). ZIPs are split into parts here too (§9.3), so an interrupted job loses
  at most the part in progress; loose files resume file by file.
- **Writes are collected into 4 MB** before each `write()` to a ZIP part: zip.js writes every
  header, piece of data and descriptor separately, and each write is a round trip to the browser
  process. Spike 16: 70,000 small entries took 263 s unbatched and 52 s batched; 1 GB of images went
  from 31 to 65 MB/s, as fast as building the part in memory.
- Chrome writes to a temporary file until `close()`, so each file briefly needs its size free
  twice; the size estimate says so.
- Paths are built only from our sanitised relative names, and the API can't write outside the
  chosen folder.

### 9.5 Transform rules (F11)

- **Decode** with WebCodecs `ImageDecoder` where it supports the type — its frame count tells
  animated GIF, WebP, APNG and AVIF apart, and animated images are left unconverted (F11) — else
  `createImageBitmap` (D24). `[confirm in M4]`
- **Same format and no resize → the bytes are saved exactly as received** (F11) — **except SVG,
  which is always cleaned** before saving (F10 "SVG safety", §11.3), so its bytes change; the
  report says "cleaned".
- **Decode budget** (D50): width and height are read from the file header before decoding
  `[confirm in M4 for AVIF, HEIC and TIFF headers]`. An image that would need more than **160 MB
  decoded** (width × height × 4 bytes — about 40 megapixels) is saved unconverted: "too large to
  convert safely" — F11's rule for oversized images. Each image worker decodes one image at a time.
  Workers run in the panel's own process, so one huge decode could otherwise crash the whole panel.
  Measured in M4.
- **Resize** only shrinks. **Encode** with `OffscreenCanvas.convertToBlob` to JPEG, PNG or WebP —
  the only encoders Chrome has (D9). JPEG/WebP quality comes from settings (default 90 %).
  Transparent → JPEG: the chosen background is painted first (F9 acceptance).
- **HEIC, TIFF**, and images beyond Chrome's canvas limits (area over 268,435,456 px, or a side over
  65,535 px): saved unconverted, with the reason (F11).
- **SVG:** cleaned with DOMPurify in `panel/dom/` (§11.3). To convert, it is drawn through an `<img>`
  element onto a canvas at the chosen scale (1,024 px wide if the SVG has no size, F11). This can't
  run in a worker: Chrome's `createImageBitmap` doesn't decode SVG `[confirm in M4]`.

### 9.6 Downloads API route (F11)

- Used when the user chose Downloads, when site access was refused, for "Save the way
  right-click 'Save image as' does" (F10, F11), and for images that redirect (§9.1 step 3).
- **At most 3 at once.** Each is followed with `downloads.onChanged` until complete or interrupted;
  the **file name Chrome actually used** is read back with `downloads.search` and recorded; Chrome's
  interruption reasons are translated into plain words (F11).
- **Downloads outlive the panel** (V60): Chrome owns them and may finish them after the panel has
  closed. So each download's id is stored in its `jobItems` row as soon as it starts. On Resume,
  every stored id is looked up with `downloads.search`:
  - complete → saved, with the file name Chrome used — never downloaded again;
  - still running → followed again;
  - interrupted, or no longer known to Chrome → done again (a ZIP part from the start, §9.1).
- `filename` is always our sanitised relative path under
  `StoreScan/<site>/<YYYY-MM-DD_HHmm>_<scope>/`, with `conflictAction: "uniquify"`.
- When Chrome fetches the URL itself (the fallback), we can't check the bytes first: after the
  download completes, the type Chrome reports is checked and non-images are flagged (F11).
- **What Chrome sends** (spike 3, V123): no site access is needed. Chrome treats the request like
  following a link from another site (`Sec-Fetch-Mode: navigate`) and attaches the user's
  `SameSite=None` and `Lax` cookies, not `Strict` ones. The dialog says so (F10, F11).
- **A blob download (a ZIP part) that ends `interrupted` is retried once at once** with a fresh
  blob URL before it counts as failed (spike 4, V127). Closing the panel doesn't stop it: Chrome
  reads the blob when the download starts, so "Downloads outlive the panel" above covers blob
  parts too.
- **An export's files** (V298) go one after the other, the report last. No download id is stored:
  starting an export again makes a new file in a new folder. A panel closed between the two leaves
  the data file without its report. A download the user cancelled, or a full disk, isn't tried
  again; the full disk pauses the job, any other reason ends it `download-failed`.

### 9.7 Page scan in the helper (F10)

- Walks the DOM in slices of about 8 ms, yielding between them (`setTimeout(0)`), until it's done
  or the 3 s budget is spent, and reports how much it covered (F10).
- **Collects per element:**
  - `currentSrc`, plus all `srcset` / `<picture>` candidates grouped into one entry, largest first;
  - computed background images, including `::before` / `::after` and `image-set()`;
  - lazy-loading attributes, `<video poster>`, inline SVG and sprite `<use>`;
  - images inside open shadow roots, links to image files, icons, Open Graph and Twitter images;
  - natural sizes of loaded images, and whether the image is hidden on the page.
- Accepts only `http(s):`, `data:` and `blob:` addresses, resolved against `document.baseURI`,
  capped at 8 KB. More than 5,000 images → capped and paged (F10).
- Sends results to the panel over the port in batches of 500.
- **The scan makes no network request**; it only reads what the page already has (F10, tested in
  §13.5).

### 9.8 Thumbnails and previews in the panel (F7, F10)

- Rendered only for rows on screen (the virtualized list decides), as
  `<img loading="lazy" crossorigin="anonymous" referrerpolicy="no-referrer">` — or from bytes the
  panel read itself (below) — so they load without cookies or a referrer (P9).
- **Through a queue, not straight to the network** (V65): the browser loads `<img>` itself,
  outside the request limiter (§5.4). Scrolling fast through 25,000 products would otherwise fire
  hundreds of requests, and a store's "slow down" answer would go unseen. So
  (`core/images/queue.ts`, one queue per panel page, V281):
  - a thumbnail's `src` is set only once scrolling has paused (150 ms, `IMAGE_SCROLL_QUIET_MS`);
  - at most as many images load at once from a host as its limiter's target (§5.4) — the store's
    own limiter for its address, the Shopify CDN limiter for `cdn.shopify.com`, one at a time
    until it is read — and a host that is waiting after a 429 or stopped (S6) loads none;
  - rows that leave the screen before their turn are dropped from the queue; a turn ends when
    the image loads, fails or leaves the screen;
  - a load from the CDN counts as a success for its limiter (+1 after 20 in a row); the store's
    limiter counts the panel's own reads itself;
  - an image that fails shows a placeholder.
- **F7 thumbnails and the gallery** (built in M2 slice E2, V281): 96 pixels wide in the list,
  480 in the detail view's gallery, which shows the first 12 images and a "Show all N images"
  button. A Shopify image address — `cdn.shopify.com`, or the store's own `/cdn/shop/…` — is asked
  for with `width=N`, and without the `height` and `crop` it may carry; the original address if
  that fails. `[confirm in the store matrix]` that both hosts honour `width` (SRS F7); a host that
  ignores it still sends the image, only larger. An address that isn't `http:` or `https:`, or
  carries a user name or password, is never loaded.
- **F10 previews:** only images the page itself already loaded (F10, B8).
- **Never a plain `<img>` for a remote address** (spike 17, V122). An extension page counts as
  the top-level site and Chrome's third-party-cookie blocking never applies to it, so a plain
  `<img>` sends the user's `SameSite=None` cookies — and every cookie, `Strict` included, once we
  have access to that site. **`crossorigin="anonymous"` doesn't stop that either:** with the
  click's access to the store, Chrome sent the store's cookie with it (end-to-end test,
  2026-12-21, V280; it also showed the image without CORS headers). So the way depends on the
  host (`imageWay`, `core/shopify/images.ts`):
  1. **`cdn.shopify.com`** (over `https:`): `<img crossorigin="anonymous"
     referrerpolicy="no-referrer">`. We never have access to the CDN, so no cookies; it sends
     CORS headers (spike 15).
  2. **The store's own address:** never an `<img>`. The panel reads it itself — `credentials:
     "omit"`, no referrer, through the store's limiter (§5.4, `expect: "image"`), the small size
     and then the original — while it has access to the store (the click's, or lasting access,
     §12.3), and shows the bytes from a `blob:` URL released when the row leaves the screen
     (`panel/images.ts`).
  3. **Anything else** — another host (SRS B8 allows only the store and the CDN), a failure, or a
     store picture once the access has ended: a placeholder, "Preview not available" (hidden from
     screen readers where the image has no alt text, as in the list's rows).
- A lint rule (`no-restricted-syntax`) refuses any `<img>` in panel code without a
  `crossOrigin` or a `referrerPolicy` attribute, and the end-to-end tests (§13.5) check that no
  picture request carries a cookie or a referrer, with one set on the store's page first.

## 10. Screenshots (F12)

### 10.1 Who does what

| Step | Where |
|---|---|
| Measure the page: scroll height, inner scroll container, viewport, content width, fixed and sticky elements | Helper |
| Change the page: smooth scrolling off, CSS animations paused, fixed elements hidden, scrolling — each change recorded on the undo list | Helper |
| Wait for the frame to be ready (§10.2) | Helper |
| Check the active tab, `chrome.tabs.captureVisibleTab(windowId, {format: "png"})`, check again (§10.2) | Panel |
| Crop to the content width and the overlaps, using the **actual** scroll position × the measured scale; stitch; encode parts | Image worker (`OffscreenCanvas`) |
| Save each part as it completes | Panel (§9.4 or §9.6) |

In **"Capture at full width"** (F12, §10.5) the panel is closed, so the service worker takes the
panel's steps, and the image worker runs inside an offscreen document (D65).

### 10.2 Each frame

- **Pacing:** captures at least 550 ms apart (Chrome allows 2 per second). A "too many calls"
  error waits 1 s and retries once (F12).
- **Refused for missing access** ("Either the '<all_urls>' or 'activeTab' permission is
  required"): waits 0.5 s and retries once, after checking the tab again; a second refusal stops
  the capture under §10.4, reason "access ended" (F12, V133). Spike 18 saw this once in branded
  Chrome with no known cause; it also happens when the tab goes to another site.
- **Waiting for the page** (F12 "wait for lazy images"): after each scroll the helper waits two
  screen redraws (`requestAnimationFrame` twice), then for the images on screen to finish loading
  (`img.decode()`), **at most 1.5 s**. Images still loading are counted in the result ("3 images
  hadn't loaded").
- **The right tab, every frame** (D52): `captureVisibleTab` takes whichever tab is showing in the
  window — it can't be told which tab. So the panel reads the window's active tab id
  (`tabs.query({active: true, windowId})`, which gives ids without the `tabs` permission) **just
  before and just after** each capture. If either differs from our tab, the frame is thrown away
  and the capture pauses: a frame of another page — maybe a signed-in one — never reaches the
  image.
- **Scrollbars cropped off:** each frame is cropped to the content width
  (`documentElement.clientWidth`, or the inner container's) × scale, which leaves the scrollbar out
  without changing the page's layout. `[confirm in M5: macOS overlay scrollbars]`
- **Scale:** measured from each frame (`bitmap.width / innerWidth`) and recorded with the file;
  "1× size" scales parts down (F12). **If a frame's scale differs from the first frame's** (the
  user zoomed, or moved the window to a screen with another resolution), the capture restarts
  once; if it happens again, it stops: "The page's scale changed during capture."
- **Our overlay is hidden** before every frame.

### 10.3 Page changes and undo (D25, D53)

- **Page styles** (pausing animations, `scroll-behavior: auto`, hiding elements) live in **our own
  constructed stylesheet**, added to `document.adoptedStyleSheets` **next to** the page's own
  sheets — never replacing them — and re-checked every frame in case the page reassigns its list:
  - the page's own Content-Security-Policy can't block it;
  - removing it is one step;
  - the helper can undo it alone when the panel disconnects. (`scripting.insertCSS` would need the
    panel to remove it, which fails exactly when the panel is gone.)

  `[confirm in M5]`
- **Elements are hidden by marking, not by editing their style** (D53): the helper adds an
  attribute of ours — its name random for each session (§11.8), not a fixed `data-storescan-…` —
  and our stylesheet hides marked elements
  (`visibility: hidden !important`). Undo removes the attributes and the stylesheet and never
  touches the page's own styles — so a header the page changed during the capture (e.g. made
  sticky on scroll) keeps the page's newer state.
- **Restore** runs on finish, cancel, error and port disconnect (D13): scroll position back, our
  attributes and stylesheet removed.

### 10.4 Stopping, growing and restarting

- **Stops at once on real user input:** our own scrolling fires the same `scroll` events as the
  user's, so the helper listens instead for `wheel`, `pointerdown` (including on the scrollbar),
  `touchstart` and `keydown`, and only for events with `isTrusted` set — the browser's mark for
  input from the user. Switching tabs or minimising pauses (the panel watches `tabs.onActivated`;
  the helper reports the page's visibility; §10.2 checks every frame).
- **Pages that keep growing** (infinite scroll): the capture aims for the height measured at the
  start. If the page grows **below**, it follows up to the length cap (100 screens by default, F14)
  and says "The page kept growing; stopped after N screens." If it grows **above** the part
  already captured, F12's rule applies: restart once, then finish and warn about seams.
- **A stopped or cancelled capture keeps what it has:** parts already saved stay; the frames
  captured so far are finished into a last part named `…_incomplete.png`; the result says why it
  stopped (your input, a tab switch, the scale, access ended, an error).

### 10.5 Modes

- **Visible part:** one frame. **Copy to clipboard** starts inside the click: the `ClipboardItem`
  is created at once with a promise of the PNG, so Chrome doesn't refuse the write after the click
  is past.
- **Full page:** §10.2–§10.4; parts 16,384 px high (spike 19: reliable up to 32,768 px, headless
  and in branded Chrome 157), checked against the canvas area limit for the actual width × scale. Each part is encoded and handed off as soon as
  it's full, so frames are never all held at once (F12).
- **Area:** the rectangle drawn on our overlay is kept in page pixels; one frame is taken and
  cropped at the measured scale.
- **Element** (picked with the F10 picker): its box (`getBoundingClientRect()`) is read again
  after each scroll, because it can move, and each frame is cropped to it. An element inside an
  inner scroll area scrolls that area.
- **Capture at full width** (F12; spike 18, V126, V134): the service worker calls
  `chrome.sidePanel.close({windowId})` (Chrome 141+), waits for the page to lay out again, and
  runs the capture loop itself. The click's access survives the panel closing: headless, 8 of 8
  frames from 0.3 s to 4.9 s after the close; in branded Chrome 157, 3 of 3 from 1.5 s, at the
  window's full width (1,920 px, against 1,534 px with the panel open). One earlier branded run
  had two frames refused for no known reason; §10.2's retry covers it. How it works without the
  panel (D65):
  - **Helper and restore:** the service worker injects the helper and holds its port, so the
    undo rules (§10.3) are unchanged.
  - **Stitching and saving:** a service worker can't start Workers or make a `blob:` address, so
    it opens an **offscreen document** (`chrome.offscreen.createDocument`, reasons `WORKERS` and
    `BLOBS`) that runs the same image worker as the panel. Each frame's `data:` address goes to
    it over `runtime.sendMessage` as it's taken; each finished part comes back as a `blob:`
    address, which the service worker hands to `chrome.downloads.download` under §9.6's rules
    (id recorded, file name read back, an interrupted part retried once). The document releases
    each address once Chrome reports the download complete or interrupted, and closes when the
    capture ends. **Spike 20** (headless) confirmed the route: a 2,560 × 16,384 part (45 MB PNG)
    was made in 1.5 s and saved in about 0.5 s; files up to 256 MB saved even when the address
    was revoked, or the document closed, right after the download started. A worst-case frame
    (9.5 MB `data:` address) reached the document and was decoded in about 180 ms.
  - **Nothing stored:** frames and parts stay in memory until saved (§10.6). Full-width parts go
    to Downloads only: no chosen folder, no clipboard copy (F12).
  - **Lifetime:** each extension call resets the service worker's 30 s idle timer, and the loop
    makes one at least every half second.
  - **Signals:** the icon's badge shows progress, then "done"; the panel can't reopen itself
    (`sidePanel.open()` needs a click). The service worker never touches IndexedDB, so it leaves
    the result — file names and why it stopped, nothing else (§10.6) — in `chrome.storage.session`;
    the panel opened by the next click shows it and records the job.
  - With the panel open, the loop stays in the panel and the capture-width warning applies.

### 10.6 Privacy (F12, P3)

A screenshot can show the user's own signed-in data, so:
- frames and parts live **only in memory** until saved as files — never in IndexedDB;
- the job record keeps **no page address or title**, only the saved file names;
- the diagnostics log (F14) records counts and error reasons, never addresses, titles or image
  data.

## 11. Security

### 11.1 Page rules (Content-Security-Policy)

The manifest sets extension pages to exactly `script-src 'self'; object-src 'self';`: no
`'wasm-unsafe-eval'`, no remote script hosts, no inline scripts. React and the libraries in §2 need
nothing more — research found no `eval` or `new Function` in their production builds. Tools that
would need more (React's fast refresh) are used only in `dev:ui`, never in extension builds
(§14.2).

### 11.2 Untrusted input and where it is checked

| Input | Checked by |
|---|---|
| Store JSON | Adapter converters (§6): optional fields, type and range checks, essential fields (§6.7); stored data never shortened (D38) |
| Store HTML and XML | `DOMParser` (inert), parse errors checked; data in page scripts read with `JSON.parse`, never run (§6.5); only listed values extracted; sitemap addresses on the connected origin only (§6.6) |
| Handles and other store data used in our request addresses | `URL` API, each part encoded, origin and prefix checked (§6.4) |
| Store text written into an export's report | One value per line; line breaks and control characters escaped; direction characters neutralised (§8.6) |
| Data from the probe and the helper | Checked again in the panel (§4.3); the probe is time-boxed (§4.4) |
| Product descriptions | DOMPurify + sandboxed frame (§11.3) |
| SVG files | DOMPurify SVG profile + hooks (§11.3) |
| URL rules and CSS selectors | Regex worker with a watchdog (§11.4); an invalid selector → a message (F10) |
| App-list file | Signature first, then schema and caps (§11.5) |
| Settings and history imports | §12.1, §7.5 |
| History import ZIP files | Limits on unpacked size, entry count and packing ratio, checked while unpacking (§7.5) |
| Messages from other contexts | Only our own extension can reach us; sender checked on every message (§11.8) |
| File name and type Chrome reports for a download | Treated like store text: shown as text only; the type decides "not an image" flags (§9.6) |
| File names taken from URLs | Naming rules (§9.1 step 6) |
| Store text shown in the UI | React text only. **Raw-HTML sinks are banned** outside the sanitiser module in `panel/dom/` by ESLint's built-in `no-restricted-syntax` and `no-restricted-properties` rules: `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, and setting `srcdoc`. The extension's page rules (§11.1) already stop inline scripts; this is the second layer. |

### 11.3 Sanitising (D6)

All of this code lives in `panel/dom/` (D28).

- **Descriptions as plain text (F7's default, built in M2 slice E1, V271):** `htmlToText`
  (`panel/dom/text.ts`) parses the HTML with `DOMParser` into a document that runs no script and
  loads nothing, and keeps only its text:
  - the text of `script`, `style`, `template`, `noscript` and `head` is dropped;
  - the end of each block (paragraph, list item, heading, table row, `br` and the like) becomes
    one line break, spaces are collapsed and blank lines are dropped;
  - the result is shown as text in a scrollable region the keyboard can reach. A browser test and
    an end-to-end test check that an outside image named in a description is never requested.
- **Descriptions (F7 "Formatted", built in M2 slice E2, V279, V282):** `cleanDescription`
  (`panel/dom/sanitize.ts`), then `describedDocument`, shown by `showInFrame`.
  - DOMPurify, HTML profile, with these left out: form controls, media (`audio`, `video`,
    `picture`, `source`, `track`), `iframe`, `frame`, `object`, `embed`, `link`, `meta`, `base`,
    `style`, `svg` and `math`; the attributes `srcset`, `sizes`, `background`, `poster`,
    `longdesc`, `usemap`, `action`, `formaction`, `ping`, `target`, and every `data-` attribute.
  - A DOMPurify hook takes every `href` off — nothing in the frame may navigate anyway — and drops
    an inline `style` that could name an address (`url`, `image`, `src`, `@`, or a `\` escape).
  - Images, by the same hosts as §9.8:
    - `cdn.shopify.com`: kept, with `crossorigin="anonymous"`, `referrerpolicy="no-referrer"` and
      `loading="lazy"`;
    - **the store's own address:** read by the panel — `credentials: "omit"`, through the store's
      limiter, at most 30 per description and 5 MB each, while it has access — and put into the
      frame as a `data:` address. Until then the image is a label ("reading the image…"), and one
      that can't be read stays one ("image not available");
    - anything else becomes the label "external image blocked", with its alt text (F7), and the
      panel's note says how many were blocked.
  - Shown in an `<iframe sandbox="" srcdoc="…">` with **no** sandbox permissions (no scripts, no
    same origin, no navigation) and `referrerpolicy="no-referrer"`. `showInFrame` refuses a frame
    whose `sandbox` isn't empty, and `srcdoc` is set only there — a lint rule refuses it, and
    `dangerouslySetInnerHTML`, anywhere else.
  - The frame carries its own policy, first in its `<head>`:
    `default-src 'none'; img-src https://cdn.shopify.com data:; style-src 'unsafe-inline'`. The
    store's host isn't in it: a frame with no origin may not show a `blob:` address the panel made
    (measured in Chromium, V279), so the store's images arrive as `data:` addresses and the frame
    never asks the store for anything.
  - Two layers: after the hook, a second pass removes any image whose address is neither the CDN
    nor a `data:` image; and if both miss something, the frame's policy still blocks the load.
- **SVG files (F10):**
  - **Refused before parsing** if it declares entities (`<!ENTITY` in a `<!DOCTYPE>`): entities can
    expand massively ("billion laughs") and serve no purpose in an image. Listed as "SVG refused:
    declares entities".
  - Parsed in the panel as `image/svg+xml`.
  - DOMPurify with the SVG profile and `FORBID_TAGS: ["style", "script", "foreignObject"]`, plus a
    hook that removes every `href` / `xlink:href` not starting with `#`, every `on…` attribute and
    every `url(…)` that isn't `url(#…)`.
  - **Animation elements that could put a link back** are removed too: a `<set>` or `<animate…>`
    whose `attributeName` is `href`, `xlink:href` or starts with `on` could rewrite a cleaned
    link to `javascript:` after the file opens.
  - Written back with `XMLSerializer` — **only the `<svg>` element**, not the whole document, so
    the document header (DOCTYPE, XML processing instructions such as an outside stylesheet) is
    dropped.
  - Sprite `<use>` icons are resolved into standalone files first (F10).
  - Previews show SVG only through `<img>`, where scripts never run.

### 11.4 Regex watchdog

- User URL rules (F10) run only in `regex.worker`. Patterns longer than the cap in
  `shared/limits.ts` (500 characters) are refused. The app list holds no regexes (D80).
- Before each pattern the worker posts "starting pattern i". If no result arrives within 250 ms
  (one rule on one URL) or 1 s (a batch), the panel terminates the worker, marks pattern i as timed
  out — the URL rule is switched off with a message (F10) — and starts a fresh worker. JavaScript has no other way to stop a running regex.

### 11.5 App-list signing and hosting (D7, D8, D21)

- **Format:** the published file is an envelope —
  `{"keyId": "k1", "payload": "<base64 of the list's exact JSON bytes>", "signature": "<base64 Ed25519 signature of those bytes>"}`.
  Signing the exact bytes avoids any "same JSON, different spacing" problem, and the envelope keeps
  it to one request.
- **The list itself** (V184; `core/fingerprints/list.ts`): `{version, publishedAt,
  compatibleExtensionVersions: {min, max?}, apps, themes}`. `version` is a whole number that grows
  with every published list; `publishedAt` is a day; the range holds dotted numbers, compared with
  the manifest's `version`. Each theme has `themeStoreId`,
  `schemaName` (the `schema_name` seen next to that id on a store: the evidence SRS F3 asks for),
  the official `name` and `developer`, `url` (its Theme Store page), `latestVersion` and
  `checkedAt` (the day we read that page). The bundled copy is `data/fingerprints.json`.
- **Each app** (V336; `core/fingerprints/app-entry.ts`) has `id`, `name` (as its App Store page
  titles it), `maker`, `category`, `byShopify` (left out: no), `url` (left out for a tracking service
  and for an app the store doesn't offer now), `checkedAt`, and `patterns` with at least one of:
  - `addresses` — `host/path`: `*.` before the host takes any subdomain, a path ending in `/` takes
    everything below it, a `*` stands for one whole path segment;
  - `extensions` — a theme app extension's handle without its number (and the long hash some have
    after it, V345), or one of its file names;
  - `globals` — names; `markers` — one element name with a hyphen, `#id`, `.class` or `[data-…]`.

  At most 1,000 apps, 30 patterns of a kind each, and 500 different names or markers asked of a page.
  A category this version doesn't know becomes "Other". The file and the stored copy have the same
  shape: start-up reads the stored one with the same reader, and one it couldn't read back would
  replace every update with the bundled list.
- **Matching** (`core/fingerprints/match.ts`): text compared with text. Evidence is at most 3 of a
  kind per app. "Unrecognised" lists each extension no entry knows once per uuid (one version's
  files share it), and each host outside the store and Shopify that a script comes from.
- **Files on GitHub Pages:**
  - `version.json` — small and unsigned, `{version, publishedAt}`: only a hint whether to download
    the full file. If it lies, the worst outcome is one wasted download or a missed update; it can't
    change what takes effect.
  - `fingerprints.json` — the signed envelope.
  - Pages serves the branch `app-list` of this project's public repository (free GitHub Pages needs
    a public one). The branch holds only these files, a README and a changelog (V354).
- **Checking order in the extension:**
  1. Fetch through `core/net/request.ts`, as every request: `credentials: "omit"`,
     `referrerPolicy: "no-referrer"`, `cache: "no-store"`, `redirect: "manual"`. A redirect ends the
     check (F15). First `version.json`; the full file only if it names a newer version and updates
     are still allowed.
  2. Size caps: 2 KB for the hint, 4 MB for the list.
  3. `crypto.subtle.verify("Ed25519", publicKey[keyId], signature, payload)`.
  4. Parse; version newer than the copy we have, and compatible with this extension version. Only
     these two fields are read here, so a list in a later format is "for another version", not
     broken.
  5. Schema, entry and length caps (V185): at most 2,000 themes, text at most 200 characters,
     unique Theme Store ids, versions as dotted numbers, days as real `YYYY-MM-DD` dates; anything
     else rejects the whole file (`shape`, `too-many`, `too-long`, `duplicate`). A link is kept
     only when it is `https://` on exactly `themes.shopify.com` (apps: `apps.shopify.com`) with no
     user name; any other link is dropped and its entry kept. The same reader checks the bundled
     copy at every start-up (§4.6).
  6. Store as active, in one transaction that compares the versions again: another window may have
     stored a newer one meanwhile.

  Steps 3–5 are one function, `judgeUpdate` (`core/fingerprints/update.ts`), which the publishing
  script runs too. The start of a check is stored before anything is sent, in one transaction, so of
  two windows opening at once one asks (R330).

  Any failure: the last good copy stays, and the reason goes to diagnostics and Settings (F15).
- **Keys:**
  - The package holds a small table of accepted public keys (JWK) by `keyId`, and the address, in
    `data/update-source.json` (`core/fingerprints/source.ts`). Without a good address and key there
    are no updates (R328). A private half in that file is refused.
  - The private key is created with Node's `crypto.generateKeyPairSync("ed25519")` and kept
    **offline**, never in any repository (`.gitignore` blocks `*.pem` and `keys/`), with two
    separate backups.
  - **Rotation:** ship an extension version with the new public key, then sign with it. A leaked
    key is retired by shipping a version without it.
- **Making a key:** `npm run key:fingerprints -- --out <path>` writes the private half there and adds
  the public half to `data/update-source.json`. It refuses a path inside any git repository, and
  never writes over a file.
- **Publishing** (`docs/app-list.md`): `npm run sign:fingerprints -- --key <path> --to <folder>`:
  - validates `data/fingerprints.json` with **the same checks the extension runs**;
  - refuses a version that isn't newer than the last one published;
  - writes the envelope and `version.json` into the publishing folder, and prints the
    changelog entry.

  It is hosted by the user's account `Aansamubeen456`, in this project's repository (V354).

### 11.6 Dependencies (supply chain)

- Exact versions, a committed `package-lock.json`, installs with `npm ci`.
- `.npmrc` sets `ignore-scripts=true`: no package runs install scripts on our machines.
  Playwright's browser is installed with an explicit command. Every build and test tool works
  this way (confirmed in M2 slice A, V219).
- Before any update: read the changelog, look at the size of the change, run every test.
- **Security advisories** (D64): exact pins mean nothing updates by itself, so a known
  vulnerability would stay forever. `npm audit` runs at every release (§14.4): a **high or
  critical** advisory in a runtime library blocks the release until a deliberate pin update;
  advisories in development tools are read and decided case by case.
- No new runtime dependency without a decision in §15. The runtime list is short on purpose:
  React, TanStack Virtual, idb, zip.js, DOMPurify, csv-parse.

### 11.7 Diagnostics log

`platform/diagnostics.ts` accepts only `{area, code, storeDomain?, detail?}`, where `detail` is one
of our own fixed messages or an error name — never response bodies, page content, product data,
cookies or headers (F14). It is pruned on every write to 1 MB / 7 days.

- **Page reading** (`area: 'page'`, V164): `probe.timeout` and `probe.malformed` — a code only,
  never the page's address or Chrome's refusal text, which can name the page.
- **Store checks** (`area: 'store'`, V173): `meta.changed` — `/meta.json` answered JSON with none
  of the 16 known keys (§6.7). It carries `storeDomain` as the host only, never an address.
- **Saved profiles** (`area: 'store'`, V181): `profile.read-failed`, `profile.save-failed` and
  `apps.save-failed` (V364) — history couldn't read or save a store's profile, or its apps (F13). `detail` is the error's name only, and
  `storeDomain` the host only.
- **The app and theme list** (`area: 'startup'`, V189): `fingerprints.bundled-invalid` — the
  bundled copy failed its own checks; `fingerprints.seed-failed` — start-up couldn't store it
  (`detail`: the error's name).
- **Jobs** (`area: 'startup'`, V216): `jobs.startup-failed` — start-up step 3 (§4.6) couldn't
  pause a closed panel's jobs or end those that can no longer resume; `detail` is the error's
  name.
- **Running jobs** (`area: 'jobs'`, V229): `jobs.finish-failed` — a job's end couldn't be
  recorded, e.g. its database connection closed for an upgrade (§7.3); `detail` is the error's
  name.
- **The catalog** (`area: 'catalog'`, V229): `products.format-changed` — `products.json`
  answered records without the essential fields, and the reader is off until the panel reopens
  (§6.7). `storeDomain` is the host only. `graphql.format-changed` is the same for the
  Storefront API, whose fallback is then not offered until the panel reopens (V245), and
  `collections.format-changed` for `collections.json`, whose list is then off until the panel
  reopens (V260). A collection's product page records `products.format-changed`; only collection
  loads go off (V262).
- **`storeDomain` only for Shopify store work** (F1–F8). Image jobs and screenshots run on any
  site — possibly a signed-in one — so their entries never carry a domain, address or title
  (§10.6).

### 11.8 What other extensions and pages can reach (D54, D55)

- **Other extensions:** without `externally_connectable` in the manifest, Chrome lets any
  installed extension connect to ours. So the manifest declares it with no extensions and no sites
  (`"externally_connectable": {"ids": [], "matches": []}`), and we never listen on
  `runtime.onMessageExternal` or `runtime.onConnectExternal`.
- **Every message handler checks its sender:** `sender.id` is our own extension; a message from a
  page must come from the bound tab (`sender.tab.id`) and its top frame (`sender.frameId === 0`).
  Anything else is dropped and noted in diagnostics (§4.3).
- **`chrome.storage.session` keeps its default access level** (extension pages and the service
  worker only), so our page-side scripts — and anything that might subvert them — can't read it.
  We never call `setAccessLevel`.
- **No `web_accessible_resources`** (§14.1), so a page can't detect Store Scan by loading one of
  our files.
- **Our marks in the page carry random names** (D55): the attribute that hides elements during a
  screenshot (§10.3) and our overlay's host element get a random name per session (e.g.
  `data-x7k2q`), so a page can't look for a fixed name to tell that Store Scan is installed and
  working. The undo list knows the names.

## 12. Settings and permissions

### 12.1 Settings (F14)

- `core/settings/schema.ts` is **F14's table in code**: key, default, allowed range or options,
  hard limit, owning flow. The defaults, the Settings screen, import checks and the "changed safety
  choice" notices are all generated from it, so they can't disagree.
- **Two files** (V158): `platform/settings.ts` reads and writes the stored values as they are —
  only `platform` calls `chrome.*`, and it may import only `shared` (§3); `app/settings.ts` holds
  them to the schema in `core` and runs the settings upgrades.
- Stored in `chrome.storage.local` **one key per setting** (`setting:<key>`), plus
  `settings:schemaVersion`, with upgrade steps per schema version (D45). Two windows changing
  different settings can't overwrite each other, and every panel follows `storage.onChanged` so
  it always shows the current values. A list (URL rules, selector history) is one key, read again
  just before each change is written.
- **Settings upgrades** run at panel start-up (§4.6 step 1) under the browser lock `settings`
  (§5.2), and each step is safe to run twice, so two windows opening at once can't upgrade over
  each other.
- **Lists have limits** (in `shared/limits.ts`): CSS selector history keeps the **last 50**;
  at most **100 saved URL rules** (F10's limit of 5 active per page stays).
- **Missing values take their defaults when read,** so installing writes nothing (D30, F0). Only
  values the user changes are stored.
- `clampSettings(values)` runs on every read, every import and at the start of every job: a value outside
  its range, or above a hard limit, is brought within it (F14 acceptance).
- A job keeps its own copy from its start (`jobs.settings`) and never reads live settings again.
- **Import:** size cap 256 KB; unknown keys ignored; URL rules re-checked (F10); site access, the
  chosen folder and history are never imported (F14).
- **An import never applies silently:** after the checks and `clamp`, it lists what it would
  change — **changed safety choices first** (e.g. "Status: Active — products go live when
  imported", a higher request limit), worded as F14's safety notices — and applies only after the
  user confirms.

### 12.2 Host permissions (F11)

- `platform/permissions.ts`:
  - `planOrigins(items)` runs **when the dialog opens** and works out the exact origin patterns
    we lack. Two kinds of host are left out because they need no prompt: `cdn.shopify.com`,
    which lets any page read its images (spike 15, V128), and the connected store's own site
    while the click's access lasts (§12.3).
  - `requestNow(origins)` is the **first statement** of the Start click handler, before any
    `await` — Chrome requires the click's user gesture (F11, R12). A lint rule can't prove this, so
    each dialog that asks has a test that fails if anything is awaited first.
  - **Start always requests the whole planned list,** never only "what was missing when the
    dialog opened": another window may have added or removed access since. Chrome asks only for
    sites we don't already have (F11: "only prompts if warnings change").
- **Shared access, removed only when nobody needs it** (D57). Chrome's permissions belong to the
  extension, not to a job, so two jobs can share `cdn.shopify.com`:
  - `hostGrants` records, per site, when it was granted, whether to remember it, and **which jobs
    use it**;
  - when a job ends, it leaves those lists; a site is removed (`permissions.remove`) only when
    **no running or paused job uses it** and "Remember access" wasn't ticked (F11);
  - the check and the removal happen under the browser lock `permissions` (§5.2), so two windows
    can't remove a site between each other's check and use.
- **Access removed while a job runs** — Revoke in Settings, or on Chrome's own extensions page:
  the panel listens to `permissions.onRemoved`; jobs that use that site **pause** with "Access to
  `<site>` was removed", and Resume asks again (F11: "the Resume click allows it").
- The Site access panel lists `permissions.getAll().origins`, each with Revoke.
- **activeTab is never requested in code**; only the click, the shortcut or the menu item grant it.

### 12.3 Store access during a job (D56)

The store's own address is reached through the access the user's click gave (activeTab). Chrome
ends that access when the tab goes to **another site** or **closes** — not when the user only
switches tabs (F1). A catalog scan can take many minutes, so:
- **Click access covers the panel's requests to the store** (spike 2, V129): after the click,
  any extension page can read the clicked site, and `credentials: "omit"` sends no cookies.
  Store jobs therefore don't ask for access at Start.
- **`permissions.contains` doesn't see click access:** after the click it still answered false
  for the clicked site. So it only ever answers "is there lasting access?"; whether the store can
  be reached right now comes from our own record of the click (§4.2) and whether that access has
  ended (below).
- **The panel notices the end of access itself** (`app/access.ts`, V222): it keeps a record of
  each tab it read a store page in, and that store. A tab leaves the record when it closes, when
  a finished load in it refuses the probe (S1, §4.2), or when it is read on another site. Store
  tabs in the record are read again quietly whenever a load in them finishes, even in the
  background, so a store tab left behind is noticed too. Once no tab in the record is on the
  store and the store has no lasting access (`permissions.contains`), the click access is marked
  ended for that store; a new click on it clears that. A tab moved to another window stays in the
  record — Chrome reports no close `[confirm by hand]`. Running jobs on it **pause** with: "Store Scan lost
  access to `<store>` when the tab left it." A request that fails in that state is read as "access
  ended", not retried as a network error (§5.4).
- **Two ways back:**
  - go back to the store and click the Store Scan icon, then Resume;
  - **"Give lasting access to this store"** — an optional permission for that exact site, asked
    for inside the click and removed after the job unless remembered (§12.2, F11).
- → **SRS change applied in SRS v1.2 (§16, item 10).**
- **Catalog requests outlive the click's access** (store matrix, SRS R202, V141): all 25 online
  stores in the matrix let any page read `/meta.json`, `/products.json` and `/collections.json`
  (`Access-Control-Allow-Origin: *`); the Dawn demo store doesn't for `/cart.js` (V135). So when
  the click access is marked ended, `/meta.json`, the `products.json` and `collections.json`
  readers (§6.1, with the job's pinned prefix) and `.js` products (spike 13: all 6 answers sent
  the header, V145) go on. If one of them fails in that state — a store that doesn't send the
  header — the job pauses as above. Every other request (`/cart.js`, HTML pages, sitemaps,
  Storefront GraphQL) pauses at once, as before.
- **Built with jobs in M2 slice B** (V172, V222): marking the access ended and the "access
  ended" result. M1's one `/meta.json` check has no job to pause, and a new click asks afresh.

### 12.4 Keyboard shortcut (F14)

`commands.getAll()` gives the current shortcut, or "none assigned". The button opens
`chrome://extensions/shortcuts` with `tabs.create`.

## 13. Testing

### 13.1 Layers

| Layer | Tool | Covers |
|---|---|---|
| Unit | Vitest in Node | `core`: limiter (fake timers), converters, definitions, naming, CSV writing, `report.txt`, comparison rules, settings clamp, app matching, signature check (Node supports Ed25519) |
| Browser | Vitest browser mode, Chromium through Playwright (D23) | IndexedDB schema and upgrades, including a blocked upgrade, a worker opening before start-up, and a full disk; transactions that would wait on non-database work; a delete racing a scan that reuses the same record (§7.2, §7.3); zip.js streaming and Zip64 (65,536 entries); image worker conversions; DOMPurify settings; `OffscreenCanvas` stitching; locks and shared request limits with two panel pages open at once (§5.2) |
| Contract | Vitest on recorded fixtures | Every adapter, for every matrix store type (B11) |
| End-to-end | Playwright, bundled Chromium, persistent context, headless with `channel: "chromium"` | The unpacked extension against a local fixture store, including the interruption tests (§13.6) |
| Privacy | Chrome's net-log during end-to-end runs | §13.5 |
| Export | Copied validator + the upload tool's CLI | §13.4 |
| Live check | `npm run smoke:live`, by hand before each release; `npm run live:m1`, by hand, for M1's acceptance; `npm run live:catalog`, by hand, for the catalog load; `npm run live:fallback`, by hand, for the fallback loads; `npm run live:collections`, by hand, for collections | Shopify's live answers still fit our readers; the page states on matrix stores (§13.7) |
| Performance | A generated 25,000-product store | B8's goals, measured at each milestone (§13.8) |
| Accessibility | `@axe-core/playwright` in end-to-end runs, plus a keyboard-only QA script | B8's accessibility rules (§13.9) |
| Manual | QA scripts (`docs/qa/`), clean Chrome profile | What automation can't reach (§13.10) |

- **Coverage:** at least 80 % of lines **and branches** in `core/shopify`, `core/export`, `app` and
  `db`, enforced in the Vitest configuration. B8 asks for parsers and exporters; the job engine,
  locks, resume and database code carry as much risk, and branch coverage catches untested
  state changes that line coverage misses. Measured over the unit and browser layers together.
  **Vitest merges the two** (2026-12-22, V326): over all 72 files, the statements and branches
  covered in a joint run were exactly the ones covered by either layer alone, each file listed once.
  **Enforced since 2026-12-23** (V329) by `npm run test:coverage`, which runs both layers and fails
  when any one of the four areas is below 80 % of lines or of branches, so a well-tested area can't
  hide another. Lines / branches then, rounded down: `core/shopify` 97 / 88 %, `core/export`
  99 / 90 %, `app` 98 / 92 %, `db` 99 / 95 %. Two things it can't see: code run inside the export worker, so
  `db/export.ts` and `db/placing.ts` are also tested directly on the page, and what only the
  end-to-end tests reach. Measuring makes the largest export test several times slower, so this
  command allows each test 60 s; `npm test` and `npm run test:browser` don't measure, and keep
  Vitest's own limits.
- **A full disk is a real one in the browser tests** (V329): Chrome's own storage limit, set low
  through the DevTools protocol. Vitest runs several test files in one browser profile and Chrome
  remembers a storage bucket's free space for about 30 s, so that test keeps its data in a bucket of
  its own; otherwise it passes or fails by which file ran before it.
- **Every agreed decision and acceptance criterion has a test** or a manual QA script, checked by
  `npm run check:trace` (§13.11).
- **Two Vitest projects** (V217): `unit` runs in Node with `npm test`, together with
  `check:trace`; `browser` runs with `npm run test:browser`, headless Chromium through Playwright
  with `channel: "chromium"`, as the end-to-end tests do. Locally both browser layers run from a
  normal terminal, because a sandboxed shell can't start Chromium. Their failure screenshots go
  to `.vitest/`, which git ignores.

### 13.2 End-to-end details (research, 2026-12-10)

- Branded Chrome stopped loading unpacked extensions from the command line in Chrome 137, so tests
  use Playwright's bundled Chromium.
- **A real toolbar click in tests** (V130; shown in the M0.5 spike run, `docs/spikes.md`):
  Chromium is started with `--enable-unsafe-extension-debugging`, and the test sends
  `Extensions.triggerAction` (extension id + the page's **tab** target, listed with
  `Target.getTargets({filter: [{type: "tab"}]})`) through Playwright's browser-level DevTools
  session (`browser.newBrowserCDPSession()`). Chrome runs our click handler, grants activeTab and
  opens the **real side panel**. So end-to-end tests drive the real click path: connect, store
  access, captures. The flag only exists on the test command line; it never reaches a build.
- **The panel page opened as a tab** (`chrome-extension://<id>/panel/index.html`) in the same
  window as the test pages: it follows them as the side panel would (§4.2 step 5), and tests read
  it directly; no `?tabId=` flag is needed (V165). The welcome tab (F0) is closed first, so no tab
  opens or takes the front behind a test's back. A click also opens the real side panel, which
  runs a second page watcher and asks the store again (measured 2026-12-11: two `/meta.json`
  requests per click). So the fixture turns it off with `chrome.sidePanel.setOptions({enabled:
  false})` once the panel tab is open: the service worker's `sidePanel.open` is then refused, and
  its hand-off still goes out (V174).
- **Test pages** come from a local server (`tests/e2e/server.ts`, pages in `tests/e2e/pages/`)
  under `.test` names mapped with `--host-resolver-rules`. Outside script addresses are written
  with `type="text/plain"`: the page names them, Chrome never fetches them. They include a
  booby-trapped `window.Shopify` whose traps count every call (D14). (V165)
- **Store answers** (V174): every `.test` name maps to the local server
  (`--host-resolver-rules=MAP *.test 127.0.0.1`), and each store answer has its own host
  (`STORES` in `tests/e2e/server.ts`): an online store's JSON with `Access-Control-Allow-Origin:
  *`, a Hydrogen 404 with `powered-by`, a 200 password page, a 302 to `/password`, a 403
  challenge, a 430, a 429 with `Retry-After: 600`, and a 301 to another host. The server records
  each `/meta.json` request's `Cookie` and `Referer`, so tests check that neither was sent.
- **The online store's 42 products** (`FIXTURE_PRODUCTS`) differ, so the product list's search,
  filters and sorts have something to find (V276): three vendors, two types, two tags, prices
  1000.00 to 5100.00, one in four on sale, one in four with a compare-at of `0.00`, one in six not
  available to buy, created and published days across the year, some with two variants, an
  accented title ("Café shirt") and one description naming an outside image that must never load.
  All of it is made up.
- **Pictures** (V284): products 1–4 have one each — on the store's own `/cdn/shop/files/` with
  CORS headers, without them, refused to a request that asks for images first (`Accept:
  image/…`, as a hotlink guard would; over `http:` Chrome sends no `Sec-Fetch-Dest` to tell
  them apart), and on a host that never answers. "Café shirt"'s description also names a picture
  on the store's own address. The server records each picture request's `Cookie` and `Referer`,
  but not the store page's own theme files under `/cdn/shop/t/`.
- **`.js` products** (V291): `/products/{handle}.js` answers as Shopify writes it —
  `text/javascript` with CORS headers, integer prices, `weight` in grams (which this
  `products.json` leaves out), `inventory_management` `"shopify"` on every other product — with
  a barcode on product 1 only, product 2's price changed since the list, and product 7 gone (404).
- **Profile tests** (V183): the server also answers `/` with a store home page that sets
  Shopify's object as a store writes it (JSON values), records those requests too, and can hold a
  host's `/meta.json` answers (`hold(host)`) so a test sees the saved profile while the check
  runs. That page is listed in `.prettierignore`: Prettier would rewrite its JSON into
  JavaScript, which a store never sends. Clicks in the panel tab take about 2 s each while the
  store tab is in front (Chrome throttles animation frames in background tabs, which Playwright's
  stability check waits on): a test cost, not a product delay.
- **Theme tests** (V191): a second fixture page serves a renamed development theme with no Theme
  Store id. To show "Update available" whatever day the tests run, a test stores a newer list
  checked that day and reloads the panel. It never fakes the clock: with the panel's clock set six
  days ahead, the icon click never connected the panel (measured 2026-12-14). A test that reads
  IndexedDB first waits for the connect prompt: the panel's title shows before start-up has seeded
  the list.
- **The test build's fixture host access** stays only for flows a click can't set up, such as a
  second image host. The release-build check compares the shipped manifest's permissions with
  SRS B9's list exactly, so no test-only access can ship (§14.4).
- **The fixture server** serves recorded responses on the store's paths, plus scripted trouble:
  429 with `Retry-After`, 430, 200 OK password and challenge pages, pages that shift mid-scan,
  redirects, slow responses, and the cases §4–§12 added:
  - a store that ignores `page=` (§6.4);
  - images that redirect (§9.6), arrive labelled `application/octet-stream` or as the wrong type
    (§9.1), are too large to decode (§9.5);
  - responses that **trickle**: one that keeps sending slowly past 30 s (must not time out) and one
    that stalls for over 30 s (must time out) — the "without progress" rule (§5.4). Each takes
    about 40 s, so they run in the end-to-end suite only;
  - an image host on a second local name that sends **no CORS headers** (§11.3).
- **Site access removed mid-job** (§12.2): the test build lists the second local name as an
  optional host permission, and the test removes it while a job runs. `[confirm in M2 that a test
  can grant it without Chrome's prompt; if not, the pause is tested with a faked
  permissions.onRemoved event, and the real path is in the manual QA scripts (§13.10)]`
- **Real downloads** (V299): Playwright saves each under a name of its own, in a folder of its own,
  so nothing reaches the user's Downloads. The export tests note the names our code asks Chrome for,
  and read the saved files from the paths `downloads.search` gives.

### 13.3 Fixtures

- Recorded from the matrix stores by a polite script — one request at a time, run by hand, never
  in CI — **through the same browser route as the live check** (§13.7): a page of the store in
  Playwright's Chromium, so the recordings show what a shopper's browser gets, not the harder
  limits Shopify applies to server requests.
- **Trimmed and scrubbed** before anything is written (SRS R250, V203), because they are other
  businesses' content: a few products per store, never whole catalogs, and the recorder scrubs
  them in memory. Titles, descriptions, vendors, tags, product types, option values, SKUs and
  other text become made-up text that keeps what tests need from it — the writing system,
  invisible and control characters, quotes, line breaks, HTML tags and the rough length. Image
  links keep their host and path pattern (`cdn.shopify.com/s/files/…`, the store's own
  `/cdn/shop/…`, protocol-relative `//`) with a made-up store path and file name. The JSON shape,
  key order, field types and the formats of ids, prices, dates and handles are kept. **Raw answers
  are never written to disk.** The repository stays private all the same.
- **Hand-made fixtures** for cases the matrix stores may never show (§6): GraphQL error answers
  (complexity, throttled, refused field, partial data); a store that ignores `page=`; broken XML; a
  sitemap listing another domain; handles containing `?`, `#`, `/` or `..`; ids above 2^53; a
  page whose answer changed format.

### 13.4 Export check

- Every Shopify CSV fixture passes the copied `validateFile` with no errors (unit test) and the
  upload tool's CLI `validate` (a script that needs the upload tool's folder; required before M2
  sign-off).
- The header row matches the locked admin export byte for byte (B11, V311).
- **Automated read-back** (unit test, every run): each export made from a fixture is read back
  with the copied parser and compared with its source data — titles, handles, options, variants,
  prices, image links. Quoting, line-break and part-boundary bugs show up on every run, not only
  at the manual re-import.
- A real re-import into a development store we own once per milestone that touches exports
  (manual, B11; SRS R248, V207). The analysis CSV and JSON can't be imported into Shopify: the
  automated read-back above is their check.

### 13.5 Privacy test (B8, F0, F10)

- End-to-end runs start Chromium with `--log-net-log`. A parser lists every request **the
  extension started** (the net-log records who started each request) and fails on any host outside
  the allowed set for that test.
- **Cases:**
  - fresh install → **zero** requests (F0);
  - F10 scan → zero;
  - catalog load → only the fixture store;
  - app-list updates off → nothing to the update host;
  - updates on → only `version.json` and `fingerprints.json`. `tests/e2e/updates.spec.ts` builds a
    copy with an address and a key of its own for this: `STORESCAN_UPDATE_SOURCE=<file>` takes the
    place of `data/update-source.json`, and a build into `dist/` refuses it (V350).
- **Why the net-log:** Playwright's request events don't reliably include requests from extension
  service workers and workers. The net-log records everything Chrome sends.
- **Every request counts, whoever started it.** Chrome's own downloader (the "Save image as" route,
  §9.6) and the sandboxed description frame (§11.3) may not be attributed to the extension, so
  the test doesn't rely on attribution: **every** request in the log must go to a host allowed for
  that test.
- **Chromium's own background traffic is switched off** with its command-line switches.
  Playwright already passes `--disable-background-networking`, `--disable-component-update` and
  others; the first run (M1, Windows 11, 2026-12-11) needed one more, `--no-proxy-server`,
  because Chromium's proxy auto-detection looked up the host `wpad` (V153). Where the computer's DNS server
  is one Chrome knows, such as 8.8.8.8, Chrome also asks `dns.google` as soon as it starts; the runs
  start with a profile whose secure DNS is off (V371). Both live in `tests/e2e/netlog.ts`. The fresh-install run (F0) doubles as the **baseline run** — Chromium
  with the extension loaded and nothing done but the welcome page and a first panel — and must log
  zero requests; it proves the switches are enough.
- **A control run** has an extension page fetch a local test server and checks that the log
  lists that request, so an empty log can't pass by mistake.

### 13.6 Interruption tests (resume)

Resume only proves itself when work is cut off midway: the two-step image record (D49), chunked
deletes (§7.2) and rebuilt ZIP parts (§9.3).
- **Jobs covered:** a catalog scan, an image job (ZIP and single-file routes), and a history
  delete.
- **Random points:** each run closes the panel page at 5 random points per job type, reopens it
  and resumes. The points come from a seed that the test prints, so a failure can be replayed.
- **Fixed points** at the riskiest steps, reached through pause points that exist only in the test
  build: a download started but not yet recorded as saved; a ZIP part written but not closed; a
  delete between two chunks.
- **Pass:** the result equals an uninterrupted run of the same job — the same catalog records, the
  same ZIP contents (file names and hashes), the same database counts after a delete — and **no
  item was downloaded twice** (no second download entry for an item, no `(1)` copies on disk).

### 13.7 Live check before a release (D59)

Recorded fixtures can't show that Shopify changed something yesterday (§6.7).
- `npm run smoke:live` is **run by hand before each release — never in CI, never on a schedule.**
- **Polite:** at most 5 requests per matrix store, one at a time, a few seconds apart.
- **A browser, not a server:** it opens a page of each store in Playwright's Chromium and runs our
  `core` readers there, so the requests are same-origin browser requests like a shopper's. Shopify
  limits server-side requests harder (SRS F5 facts: 429 with `Retry-After: 60`).
- **Checks:** every reader still finds its essential fields (§6.7), and the pinned Storefront API
  version still answers as itself (`X-Shopify-API-Version`, §6.3).
- **Output:** pass or fail per reader per store. Nothing it reads is saved (other businesses'
  content). A failure blocks the release until the readers and fixtures are updated.

**App detection's check** (`npm run live:apps`, `tests/live/m3-apps.spec.ts`; V344), run on
2026-12-23 for M3 slice A (`docs/qa/m3-apps-live.md`). The same rules as M1's below, plus: two pages
per store, a home page and one product page; what the panel names is compared with what Chrome saw the
page ask for, so a missed app fails; no cookie banner is accepted. `LIVE_SITES=host,host` runs a few
stores, `LIVE_PAGES=home` only home pages. The record keeps app names, script hosts and address
shapes, never page content.

**M1's acceptance check** (`npm run live:m1`, `tests/live/`; V196). Built for SRS B13 M1 — "S0–S5
shown correctly on matrix stores, S5 on a development store we own" — and run on 2026-12-14
(`docs/qa/m1-acceptance.md`):
- **By hand only, never in CI:** it builds the extension and loads it into Playwright's Chromium
  in a **visible window**. Each site gets a real toolbar click (as in §13.2), and the panel tab
  stands in for the side panel.
- **Polite:** one site at a time, 3 s apart. The extension's own requests are counted; the page's
  own loading is the visit a shopper makes.
- **Checks per site:** S1 before the click (S0 or S1 on the Web Store, whose refusal Chrome names);
  the expected state after it; no request on S0, S2 and the matrix's S5 store (its password page
  decides, D69); on S3–S4 exactly one `/meta.json` request and at most one home-page request; on
  S3 the store-reported counts, a source on every profile value, and the theme line and viewing
  currency matching the page's own `Shopify` object; on S4 the headless theme label; no console
  error in the panel.
- **What it keeps:** a line per site in `tests/live/results/` (git-ignored): the states shown, the
  extension's request addresses and statuses, and pass or fail — never a profile value, theme
  name or page content (V197). The record of a run, with no store values, goes in `docs/qa/`.
- **What it can't cover:** Chrome's real side panel (a manual check, §13.10), and S6, which no
  store shows on demand (hand-made pages in the end-to-end tests).

**The catalog load's check** (`npm run live:catalog`, `tests/live/m2-catalog.spec.ts`; V233), run
on 2026-12-15 for M2 slice B (`docs/qa/m2-catalog-live.md`). The same rules as M1's, plus:
- **Polite:** five matrix stores, each loaded once at the extension's own pace; only one gets
  the full 100 pages. `LIVE_SITES=host,host` runs a few again without the others.
- **Checks per store:** one `/cart.js`; no cookies and no referrer on any answered request; every
  request on the store's own origin and under the pinned prefix; at most 4 pages at once and never
  past page 100; the saved rows read back from the extension's database — the count, store order
  without gaps, each product once, ids as digit strings, pages in order, a record for every row,
  30 records hashed again (D43); the panel's count, status and currency lines; the expected end
  (complete, the page cap, or a list shorter than the store's count). One store is paused and
  resumed; the large one also has its tab closed mid-load (D56).
- **What it keeps:** counts, request paths and statuses, timings and pass or fail — never a
  product, price or currency code. The browser profile is a temporary one, deleted with the
  products it loaded when the run ends.

**The fallbacks' check** (`npm run live:fallback`, `tests/live/m2-fallback.spec.ts`; V258), run
on 2026-12-15 for M2 slice C (`docs/qa/m2-fallback-live.md`). The same rules as the catalog
load's, plus:
- **How the offer is reached:** no matrix store's `products.json` fails, so after a reference
  load the check loads again with `products.json` answered by the check itself with an empty
  list — the store is never asked for it — and the panel offers its fallbacks.
- **Polite:** two stores. The Storefront API way runs in full on both; the sitemap way runs in
  full on the small store and is cancelled at its question on the other (one request per
  product it would make).
- **Checks per store:** both ways' requests (kinds, statuses, cookies, origin, prefix, at most 4
  at once); a country and language named only under a prefix, and the visit's; the cost rule's
  question with the exact count; each load compared field by field with the reference, inside
  the panel: products and variants, every field, amounts as numbers, dates as moments, and the
  variant image links against D73 (none to the first image, none wrong); every blank weight
  counted.
- **What it keeps:** besides counts, each difference's shape with every digit written as `9` and
  every letter as `a` (`"9999 → 9999.99"`) — enough to see what kind of difference it is, never
  a value. This goes past V197's "pass or fail": a shape names no product, price or weight.

**The collections' check** (`npm run live:collections`, `tests/live/m2-collections.spec.ts`;
V265, V266). Built for M2 slice D and run on 2026-12-15 (`docs/qa/m2-collections-live.md`). The
same rules as the catalog load's, plus:
- **Polite:** two matrix stores; each list loaded once, and at most three collections loaded per
  store, the smallest by the store's count. The check itself reads the store's `/sitemap.xml` and
  at most two `sitemap_collections_N.xml` files, from the store's page without cookies; these are
  counted apart from the extension's requests.
- **Checks per store:** the list's requests (its pages only, no cookies, origin, prefix, one at a
  time) and one `/cart.js` per collection loaded; every collection once, in list order; the list
  compared with the store's `sitemap_collections_N.xml` (how many only the sitemap names: none on
  either store, so discovery isn't built, D75); each loaded collection's count beside the store's
  `products_count`; how many collections answer 404; the panel's lines.
- **What it keeps:** counts, request paths and statuses — never a collection's title, handle or
  description.

**M2's acceptance check** (`docs/qa/m2-acceptance.md`; V324) is by hand: three products of the Dawn
demo store go through Store Scan's Shopify CSV into our development store, and Shopify's own export of
them comes back. `npm run compare:import` (`scripts/import-compare.ts`) compares the two files: what F8's
acceptance names must be the same, everything else is listed apart. It reads two files, and writes
and sends nothing. The document also lists what else M2's sign-off waits for.

### 13.8 Performance (B8)

- **`npm run perf`** (`tests/perf/`, by hand, nothing else running; V328) does it all in about 1¼
  minutes and reaches no real store.
- **A generated store:** `tests/perf/synthetic.ts` makes 25,000 products from a fixed seed —
  made-up words, so it holds no one else's content — with a mix of variant counts (1 to 250),
  options, images, tags and collections, and a server of its own serves it. 25,000 products at 250 per
  page is exactly 100 pages, so it also tests the page cap (§6.4).
- **Measured** (B8 goals):
  - profile visible within 2 s of connecting;
  - filter, sort, search and scroll within 100 ms from input to the next frame, with all 25,000
    products loaded;
  - panel memory within 300 MB with all 25,000 loaded — the JavaScript heap read through the
    DevTools protocol (`Performance.getMetrics`) from Playwright (it can be, V328). The heap leaves
    out images, so the private memory of the browser's largest page process is read from Windows too.
- **In Chrome's real side panel** (V328): Playwright has no page for it, but the browser's own
  DevTools session can attach to it (`Target.attachToTarget`), press keys and click in it. It is on
  screen and drawn at 60 frames a second; a panel opened as a tab behind the store's isn't drawn
  (§6.5). Each input is timed from the event to the next frame, and to the frame after the list's
  last change.
- The local server is fast, so this measures our code, not the network.
- **Measured once in M2 slice E1** (2026-12-15, V274): Vitest's Chromium on the build machine,
  25,000 made-up products with 1 to 3 variants, only the list's own code timed — not input to the
  next frame, not memory. Search 2–5 ms; three filters with a price sort 3 ms; discount sort 6 ms;
  title sort 44 ms (the slowest); the filter choices 11 ms; building the rows 159 ms, once.
  Reading the 25,000 saved products from IndexedDB took 2.3 s, shown as "Reading saved
  products…", so the rows read stay in memory (D76). Since slice E2 the first read fills the list
  1,000 products at a time ("Reading the saved products… N listed so far."), so it can be used
  before the read ends (V283). The measurement above still decides B8.
- **Checked on every test run since M2 slice E2** (V283): a browser test times a search, three
  filters with the collection filter, a price sort, the collection counts and the filter choices
  together over 25,000 made-up products in 300 collections — the middle of three runs must be under
  100 ms (SRS F7 acceptance). It times the list's code, not input to the next frame.
- **When:** at M2 and every milestone after. Results — with date, machine and Chrome version — go
  into `docs/perf.md`. B8 calls these goals, not promises: a miss is recorded and discussed, never
  hidden, and doesn't fail the build.

### 13.9 Accessibility (B8, D60)

- **Automated:** `@axe-core/playwright` checks every panel view in the end-to-end tests — each page
  state S0–S6, each flow's main view, and each dialog while open — against the WCAG 2.1 A and AA
  rules. Any violation fails the test. The welcome page is checked too, and one test plants a
  button with no name to show the check still fails when it should (`tests/e2e/accessibility.spec.ts`).
- **The focus ring** (V333) is 3 px thick with a gap around the control, black on the light theme and
  white on the dark one, so it shows whatever the control's own colour. Buttons keep 8 px between
  them so a ring never runs into the next one. A product's title keeps the gap inside the button,
  or the ring would cover the line below. A formatted description is a Tab stop too, to scroll it,
  and no CSS state says that a frame has focus, so the panel notes it itself. One end-to-end test
  presses Tab through the panel in both themes: every stop has the ring, and nothing cuts it off. A
  date field's calendar button is Chrome's own part, with Chrome's own ring.
- **What axe can't check** goes to a manual QA script, `docs/qa/keyboard.md`: every flow done with
  the keyboard only; focus always visible; progress announced by a screen reader (`aria-live`).
  Started in M2 slice E1 with F7's steps; slice E2 added the gallery, "Formatted" and the collection
  filter (V285); each flow adds its steps as it's built, and M1's views are still to be added
  (V277).
- axe-core is a development tool only and never ships (§2).

### 13.10 Manual QA scripts

One script per flow in `docs/qa/`, run in a clean Chrome profile, plus these for what automation
can't reach:
- **the real side panel:** opened from the icon, the shortcut and the menu; one panel per window
  (F1);
- **permission prompts:** Allow and Deny on Chrome's real prompt, and the fallback after Deny
  (F11);
- **the tab leaving the store mid-scan,** and the tab closing (§12.3);
- **two windows at once:** two jobs on one store queue; shared request limits; Revoke in one
  window pauses the other window's job (§5.2, §12.2);
- **the screenshot tab switch:** switching tabs mid-capture pauses it, and the page is restored
  (§10.2);
- **keyboard and screen reader** (§13.9);
- **our ZIPs in other tools:** a Zip64 test part and a part with Unicode names open in 7-Zip and
  with Windows' "Extract all" (spike 16 reached Explorer's ZIP folder only through its programming
  interface, and 7-Zip wasn't installed; SRS R201).

Each script starts with a "Covers:" line naming its decisions and acceptance criteria (§13.11).

### 13.11 Every rule has a test (D58)

- Test titles carry tags for what they cover, e.g. `[D52]` or `[F9-acceptance]`, anywhere among
  the bracketed labels that open the title (`[F1] [D69] …`); a tag later in the title doesn't
  count. Manual QA scripts carry the same tags in their "Covers:" line.
- `npm run check:trace` reads §15's **agreed** decisions and every **Acceptance** item in the SRS,
  looks for their tags in `tests/` and `docs/qa/`, and **fails** when one has none. It is part of
  `npm test`, so the release checklist (§14.4) can't pass without it.
- A decision with nothing to test — a choice of tool, such as D3 (React) — is listed in
  `docs/trace-exempt.md` with a reason. An exemption without a reason fails the check.
- Proposed decisions are checked once they are agreed.
- **Phase-in by milestone** (V150): `docs/trace-milestones.json` gives each flow (whose acceptance
  items it covers) and each agreed decision the milestone that builds it, plus the milestone
  reached. Items of later milestones are reported as "not built yet (Mx)" and don't fail the
  check; once their milestone is reached, a missing tag fails it. So `check:trace` is in
  `npm test` from M1.

## 14. Build and release

### 14.1 Builds

- `vite.config.ts`: the panel, welcome and offscreen pages (HTML entries); the service worker
  (`sw.js`, an ES module); the workers, which Vite bundles from `new URL(…)`; the manifest, copied with the version
  from `package.json`; the icons from `public/icons/`.
- A build step (`licenceNotices` in `vite.config.ts`, rules in `scripts/notices.ts`) writes
  `THIRD_PARTY_NOTICES.txt` and fails on a licence outside the allowed list (§2, D31). It lists
  **every npm package whose code is in the bundle**, from the build's own module list, so a
  library's dependencies count too (React brings `scheduler`). Each needs a licence file
  (`LICENSE`, `LICENCE` or `COPYING`); a package without one fails the build. A choice of
  licences ("A OR B") passes if one of them is allowed; any other expression (AND, WITH) fails
  until a decision in §15 allows it (V218).
- `vite.inject.config.ts`: each page script as its own IIFE — one library build per file, no
  shared chunks — turned into a bare expression so the file's result is the script's value (§4.4).
  `vite.config.ts` runs it after its own build, so one `vite build` writes everything (V160).
- `csv-parse/sync` is aliased to `csv-parse/browser/esm/sync` (§8.5).
- Output: `dist/`, which loads unpacked.
- **Three build modes, one flag** (D61): development, test and release. Test-only code — the
  fixture-server host access, the tab id read from the address, the pause points (§13.2, §13.6) —
  sits behind one constant that Vite replaces at build time (`define`), so a release build removes
  it as dead code. Test-only code carries a fixed marker string.
- **Version numbers:** Chrome's manifest `version` accepts only 1–4 numbers separated by dots, so a
  semver label such as `1.0.0-beta.1` is invalid there. The build writes the numeric part to
  `version` and the full string to `version_name`, and **fails** if `package.json`'s version
  can't be converted. Labelled builds are for the team; anything uploaded to the Web Store needs a
  plain numeric version higher than the last upload.
- **Minified, never obfuscated:** the Web Store allows minified code but not obfuscated code.
  Release builds use Vite's normal minifier only. Source maps are generated as `hidden` (no link
  in the code) and kept out of the ZIP (§14.4).
- **Manifest draft:**

  ```json
  {
    "manifest_version": 3,
    "name": "Store Scan",
    "version": "0.0.0",
    "minimum_chrome_version": "142",
    "incognito": "not_allowed",
    "key": "<team public key, §14.3>",
    "action": { "default_title": "Store Scan",
                "default_icon": { "16": "icons/16.png", "32": "icons/32.png" } },
    "side_panel": { "default_path": "panel/index.html" },
    "background": { "service_worker": "sw.js", "type": "module" },
    "commands": { "_execute_action": { "suggested_key": { "default": "Alt+Shift+S" } } },
    "permissions": ["activeTab", "scripting", "sidePanel", "contextMenus",
                    "storage", "unlimitedStorage", "downloads", "offscreen"],
    "optional_host_permissions": ["https://*/*", "http://*/*"],
    "externally_connectable": { "ids": [], "matches": [] },
    "content_security_policy": { "extension_pages": "script-src 'self'; object-src 'self';" },
    "icons": { "16": "icons/16.png", "32": "icons/32.png", "48": "icons/48.png", "128": "icons/128.png" }
  }
  ```

  **The icon** (V334) is a small shop inside a scanner's corners, white on orange — our own
  drawing, with no letter and nothing from Shopify's logo, so it can't be taken for another
  extension or for Shopify's own. `npm run icons` makes the four PNGs from `scripts/icon/`; at 16
  pixels a second, simpler drawing on whole pixels is used, since the finer one blurs. The PNGs are
  kept in the project, so a build needs no browser. Chrome refuses to load an extension whose
  manifest names a missing icon. `offscreen` (SRS B9, R195) is added with the code that uses it in M5,
  together with the manifest test's list; until then the test checks B9 without it. The suggested shortcut is only a suggestion — if another extension or
  Chrome already uses it, Chrome leaves it unassigned and Settings shows "none assigned" (§12.4).
  The permissions match SRS B9 exactly, and a test enforces it (§14.4). No
  `web_accessible_resources` are needed: files injected with `executeScript` don't have to be
  web-accessible. `externally_connectable` is declared empty so no other extension or site can
  message us (§11.8).

### 14.2 Day-to-day commands

- `npm run dev`: both builds in watch mode; reload the extension after a change. There is no hot
  reload inside the extension — D2's trade-off.
- `npm run dev:ui`: the panel as a normal web page with the `platform/` fakes in place of
  `chrome.*`, with fast refresh — for UI work only.
- `npm test` (unit, contract, `check:upload-core`, `check:trace` §13.11), `npm run test:browser`,
  `npm run test:coverage` (both layers, with the limit of §13.1), `npm run e2e`, `npm run lint`, `npm run typecheck` (`tsc -b` over the four projects, §3.1).
- **Building beside a copy in use** (V341): `STORESCAN_DIST=<folder>` sends the build there, and the
  browser tests load the extension from there; without it both use `dist/`. A build empties its
  folder first, which breaks a panel that is open from it (`scripts/out-dir.ts`). A blank name
  counts as none, and the project itself, a folder that holds it, or its sources are refused (V351).
- `npm run icons`: makes the icons again after a drawing in `scripts/icon/` changes (§14.1).
- `npm run sync:upload-core`: copies the upload tool's validator again (§8.5). It refuses while
  those files have uncommitted changes there, or import a file outside the list.
- By hand only: `npm run smoke:live` before a release, `npm run live:m1` for M1's
  acceptance, `npm run live:catalog` for the catalog load, `npm run live:fallback` for the
  fallback loads and `npm run live:collections` for collections, `npm run live:apps` for app detection (§13.7); `npm run perf` at each
  milestone (§13.8).

### 14.3 Extension ID and team installs (D22)

- Chrome keeps IndexedDB and settings **per extension ID**. An unpacked extension's ID comes from its
  folder path unless the manifest has a `key`. So the manifest carries one fixed public `key`:
  every teammate gets the same ID, and moving the folder keeps the data.
- **"Reload, don't Remove":** removing an unpacked extension deletes all of its data (the F13
  warning). The team how-to says so.
- **Updating a team install:** check the ZIP's SHA-256 against `CHANGELOG.md`; **empty the
  folder**, so files the new version deleted don't linger; unzip the new release into it; press
  Reload — never Remove.
- **Web Store later:** the Store item gets its own ID. We then put the Store item's public key in
  the manifest, so team builds and Store installs share one ID `[confirm when publishing]`. Data
  never moves between IDs by itself; History export and import (F13) is the bridge.

### 14.4 Releases and repository hygiene

- Version: semver in `package.json`, copied to the manifest (§14.1); `CHANGELOG.md` per release.
- **`npm run package` is the only way to make a release ZIP** (D61):
  1. empties `dist/` and builds in release mode;
  2. fails if the output contains the test-only marker (§14.1), a source-map link or a `.map`
     file, or a `.wasm` file or a Worker script the build doesn't list as ours (zip.js's other
     entries carry both, §9.3);
  3. fails if the manifest's permissions differ in any way from SRS B9's list — a change needs a
     new decision and a changelog line, because on the Web Store a new permission warning
     disables the extension until the user accepts it;
  4. moves the source maps to `release/<version>/maps/` and writes
     `release/<version>/store-scan-<version>.zip` with its SHA-256 hash.
- **`CHANGELOG.md`** per release: the ZIP's SHA-256; any permission change; and, when a release
  upgrades the database, **"No going back to an older version without a history export"**
  (§7.3).
- Checklist:
  - all tests and the privacy test pass;
  - the **upgrade test** passes (below);
  - **`npm audit`** shows no high or critical advisory in a runtime library (§11.6);
  - the live check passes (§13.7);
  - manual QA on the matrix stores for the flows that changed;
  - the pinned Storefront API version is still supported, or moved forward with new fixtures
    (§6.3);
  - `npm run package`; a git tag; the ZIP attached to that tag's release in the repository (a
    GitHub Release, if hosted there).
- **Upgrade test** (automated, end-to-end): loads the previous release's ZIP — checked against its
  hash in `CHANGELOG.md` — creates history and changes settings, swaps in the new build in the same
  folder, relaunches with the same profile, and checks that everything survived F0's data upgrade.
  A Playwright profile does keep it (2026-12-22, V327): after a swap from 0.0.1 to 0.0.2 in one
  folder, the extension had the same ID and all of its IndexedDB, `chrome.storage` and
  `localStorage` data, a 20 MB record included.
- `.gitattributes` with `* text=auto eol=lf` ends the line-ending warnings. CSV exports set their
  own line endings in code.
- `.gitignore`: `node_modules/`, `dist/`, `release/`, `coverage/`, `test-results/`,
  `playwright-report/`, `.vitest/`, `fixtures/raw/`, `keys/`, `*.pem`, `.env*`.
- `git status` is checked before every commit.

### 14.5 Continuous integration (D63)

- **Runs on every push and pull request** in the repository (public since 2026-12-23, V354): `npm ci` with install scripts
  off (§11.6); typecheck; lint; `npm test` (including `check:trace`); browser tests; end-to-end
  tests, including the privacy and interruption tests (§13); and the release-build checks of
  `npm run package` (§14.4).
- **Never in CI:** the live check (§13.7), recording fixtures (§13.3), and signing the app list
  (§11.5).
- **Locked down:**
  - third-party actions pinned by full commit hash, not by tag;
  - the workflow token is read-only (on GitHub, `permissions: contents: read`);
  - CI holds **no secrets** — the signing key stays offline (§11.5).
- Written for GitHub Actions if the repository is hosted on GitHub; the same rules apply on any
  other host.

## 15. Decision log

| # | Decision | Why | Rejected | Status |
|---|---|---|---|---|
| D1 | Minimum Chrome 142 | Ed25519 (137); panel open/close events (141–142) | Chrome 116 with ECDSA P-256 | Agreed 2026-12-10 (SRS R170) |
| D2 | Plain Vite 8, hand-written manifest | Native worker support; adds nothing at run time | WXT (open worker bugs #2599, #2032); CRXJS (main feature unused; dev mode breaks on the newest Chrome) | Agreed 2026-12-10 |
| D3 | React 19 + TanStack Virtual | Supported pairing for 25,000 rows | Preact (no TanStack Virtual support; size barely matters from disk) | Agreed 2026-12-10 |
| D4 | `idb` | 1 KB; works in workers | Dexie (31 KB; query layer not needed) | Agreed 2026-12-10 |
| D5 | zip.js in our own worker, from its minimal entry `lib/zip-core.js` | Zip64 from 65,535 entries; streams to any writable stream | client-zip (wrong entry count above 65,535 in small archives); fflate (Zip64 support three days old) | Agreed 2026-12-10; confirmed by spike 16, which also showed parts need an entry limit (D49) (SRS R198) |
| D6 | DOMPurify + sandboxed frame | Works on Chrome 142; handles SVG with hooks | Sanitizer API (Chrome 146+; no standalone SVG) | Agreed 2026-12-10 |
| D7 | Ed25519, signed with Node | No library on either side | minisign (BLAKE2b needs a library); SSH signatures (custom parser) | Agreed 2026-12-10 |
| D8 | GitHub Pages | Sends the CORS header; free; owners see no visitor logs | raw.githubusercontent.com (rate limits); Cloudflare (keeps IPs, no stated limit; analytics) | Agreed 2026-12-10 |
| D9 | Convert to JPEG/PNG/WebP in a worker | Chrome's only encoders | AVIF via WebAssembly (needs `'wasm-unsafe-eval'`) | Agreed 2026-12-10 |
| D10 | Vitest + Playwright with bundled Chromium | Branded Chrome no longer loads unpacked extensions in tests | Puppeteer as the main tool | Agreed 2026-12-10 |
| D11 | Copy the validator's 16 files, with hashes | No change to the upload tool; reviewable; works for every teammate | Git submodule (whole repo); local folder link (needs both folders side by side) | Agreed 2026-12-10 |
| D12 | One panel per window (manifest default path); clicked tab passed by message and `storage.session` | Matches F1's "one panel per window" | A separate panel per tab | Agreed 2026-12-10 (§15–§17 check) |
| D13 | The panel opens the helper's port with `tabs.connect` | The port closes when the panel goes, so the page restores itself (F12); no other context receives it | The helper calling `runtime.connect` (every extension page and the service worker would receive it, and the port stays open while any of them listens) | Agreed 2026-12-10 (§15–§17 check) |
| D14 | Probe reads data properties through descriptors, never calls getters or page functions; Proxy traps can't be prevented, so they are bounded: the panel re-checks the result and times out at 2 s. Shopify's consent API is checked for presence only (V162) | The page controls its own JavaScript world (F2) | Trusting the probe's output | Agreed 2026-12-10 (§15–§17 check; wording corrected in V10) |
| D15 | Hand-written converters, no schema library | The upload tool has no framework dependencies; converters must be lenient and report warnings (F2) | zod, valibot | Agreed 2026-12-10 (§15–§17 check) |
| D16 | Plain React state + small stores (`useSyncExternalStore`) | Little shared state; no extra library | Redux, Zustand | Agreed 2026-12-10 (§15–§17 check) |
| D17 | Plain CSS with custom properties and CSS modules | Light and dark from one set of variables (F14); no UI kit to audit | Tailwind; component libraries | Agreed 2026-12-10 (§15–§17 check) |
| D18 | Products stored once by content hash; membership kept separately | F13 "stored once"; later snapshots cost little | One copy per snapshot | Agreed 2026-12-10 (§15–§17 check; hash scheme fixed by D43) |
| D19 | Job leases in IndexedDB | Detects "panel closed" without unload events; one runner across windows | Relying on `pagehide` or `sidePanel.onClosed` alone | Replaced by D36 |
| D20 | Store requests use `redirect: "manual"` | Never contacts a site the user didn't approve (B8) | Following redirects | Agreed 2026-12-10 (§15–§17 check), with its SRS change R173 (SRS v1.2) |
| D21 | Signed envelope + unsigned version hint | Signature over exact bytes; one request | Separate `.sig` file (two requests) | Agreed 2026-12-10 (§15–§17 check) |
| D22 | Fixed manifest `key` for a stable extension ID | Team data survives folder moves | IDs from the folder path | Agreed 2026-12-10 (§15–§17 check) |
| D23 | Vitest browser mode for browser APIs; Chrome's net-log for the privacy test | Real IndexedDB, canvas and streams; a complete request record | Fakes (fake-indexeddb); Playwright request events alone | Agreed 2026-12-10 (§15–§17 check) |
| D24 | `ImageDecoder` for decoding and animation checks; SVG rasterised in the panel | Frame counts for GIF, WebP, APNG and AVIF; SVG needs a document | Hand-written header parsing | Agreed 2026-12-10 (§15–§17 check) |
| D25 | Screenshot page changes through a constructed stylesheet | A strict page CSP can't block it; the helper can undo it alone | A `<style>` element (blocked by strict page CSP); `scripting.insertCSS` (only the panel can remove it) | Agreed 2026-12-10 (§15–§17 check; hiding method refined by D53) |
| D26 | `ignore-scripts=true` and exact version pins | Supply-chain safety | npm's defaults | Agreed 2026-12-10 (§15–§17 check) |
| D27 | An `app` layer for the job runner, scheduler and start-up tasks | Jobs must save to IndexedDB, and `core` may not import `db` | Job engine inside `core` (breaks the layering) | Agreed 2026-12-10 (review of §1–§3) |
| D28 | Code that needs a document lives only in `panel/dom/`; `core` gets a parsing function | `core` must also run in workers, which have no `DOMParser` | HTML parsing inside `core` adapters | Agreed 2026-12-10 (review of §1–§3) |
| D29 | Four TypeScript projects: page, worker, Node, shared base | DOM and worker types can't mix; the compiler then enforces D28 | One project with the upload tool's Node settings | Agreed 2026-12-10 (review of §1–§3) |
| D30 | The service worker only opens the panel, adds the menu item and opens the welcome page; settings defaults apply on read; the app list is seeded and the database upgraded at panel start-up | Keeps the service worker free of `core` and `db`; same outcome as F0 | Install tasks in the service worker | Agreed 2026-12-10 (review of §1–§3); F0 wording change applied in SRS v1.2 (§16, item 2); one exception added by D65 (2026-12-11) |
| D31 | Licence notices generated at build; build fails on a licence outside the allowed list | Notices must ship with copies; enforces "no GPL" | Credits on the About panel only | Agreed 2026-12-10 (review of §1–§3) |
| D32 | `blob:` images read by the helper in the ISOLATED world; MAIN world only as a fallback | The page can't replace `fetch` or fake the bytes there | MAIN-world reading only | Agreed 2026-12-10 (review of §4); F10 wording change applied in SRS v1.2 (§16, item 3) |
| D33 | Helpers carry the build id; an old or cut-off helper stands down and is replaced | Old helpers can linger in a page after an extension update | Reusing whatever instance is found | Agreed 2026-12-10 (review of §4) |
| D34 | At most 2 heavy jobs across all stores; fixed worker counts | Keeps the panel near B8's 300 MB goal | No global limit | Agreed 2026-12-10 (review of §4) |
| D35 | Clicking the icon always means "connect to this tab", never "close" | The click is the only way to grant access | Toggling the panel with the icon | Agreed 2026-12-10 (review of §4) |
| D36 | Web Locks for job ownership, heavy-job limits and per-host request slots; limiter waits shared over `BroadcastChannel` and `storage.session`. **Replaces D19.** | Released by Chrome when a panel closes or crashes; limits hold in total across windows | Timed leases (break under timer throttling; wrongly block a reopened panel); one limiter per panel (two windows could double the hard limit) | Agreed 2026-12-10 (review of §5) |
| D37 | Job state rules: `failed` only when nothing usable was saved; cancel keeps partial data; an expired resume window ends `completed_with_gaps` | Partial data is never silently lost (P2) | Discarding partial data on cancel or expiry | Agreed 2026-12-10 (review of §5) |
| D38 | Stored and exported values are never shortened; length caps only on probe and page signals and on display | B7 keeps long descriptions intact; P2 forbids silent gaps; §5.4 already bounds memory | Length caps on every string | Agreed 2026-12-10 (review of §6) |
| D39 | One product key (exact id string); per-field precedence; other sources only fill blanks; sources recorded | F5's fallbacks combine up to four readers | Last source wins; merging by handle | Agreed 2026-12-10 (review of §6) |
| D40 | GraphQL: one pinned version checked against `X-Shopify-API-Version`; market set with `@inContext` only when the default market's currency isn't the job's (V144), and every price's currency checked; error codes in 200 answers mapped | Tokenless complexity limit 1,000; Shopify falls forward silently; the default market may differ from the scan's | Trying versions newest first; trusting the default market | Agreed 2026-12-10 (review of §6) |
| D41 | A reader whose page has records but no essential fields turns itself off until the panel reopens | Makes B7's "a failing adapter disables only its feature" happen at run time; converters never throw | Contract tests only (build time) | Agreed 2026-12-10 (review of §6) |
| D42 | Only the panel's start-up creates or upgrades the database; workers open the exact version afterwards; every connection closes on `versionchange`; upgrade steps change only the layout | A worker opening first would create a blank database; open connections block upgrades; upgrade transactions can't wait on other work | Any context may open or upgrade | Agreed 2026-12-10 (review of §7) |
| D43 | Record key = `v1:` + SHA-256 of RFC 8785 canonical JSON | A fixed, standard form, so the same product always gets the same key, across versions | "Keys sorted" JSON, undefined beyond that | Agreed 2026-12-10 (review of §7) |
| D44 | Data past its `deleteAfter` is treated as gone on every read; physically deleted at the next panel opening | No background timer (no `alarms`, B9); the privacy promise holds on read | Adding `alarms` and database code to the service worker (breaks D30) | Agreed 2026-12-10 (review of §7); F13 wording change applied in SRS v1.2 (§16, item 5) |
| D45 | One `chrome.storage.local` key per setting | Two windows can't overwrite each other's changes | One `settings` object (last write wins) | Agreed 2026-12-10 (review of §7) |
| D46 | Exports hold a shared browser lock on their snapshot; scans writing it and deletes take it exclusively | An export reads in many steps and must never see the data change | Copying the snapshot before exporting | Agreed 2026-12-10 (review of §8) |
| D47 | One CSV writer with two profiles (Shopify, analysis) for every CSV | Five CSV exports; two had no writing rules | Rules per export | Agreed 2026-12-10 (review of §8) |
| D48 | With the semicolon setting, decimals are written with a comma (text change only) | The setting exists for Excel in regions that read `64,80` | Semicolons with decimal points | Agreed 2026-12-10 (review of §8); F14 wording change applied in SRS v1.2 (§16, item 7) |
| D49 | Image saves recorded in two steps (pending in a part → saved when the part is delivered); ZIPs split into parts on every route, at 1.9 GB or 10,000 entries | F9: only the part in progress restarts; a 2,000-image job resumes without re-downloading; the entry limit bounds zip.js's memory (spike 16) | Recording each image as saved when it enters the ZIP; one unsplit ZIP in a chosen folder; no entry limit (70,000 small entries took about 1 GB) | Agreed 2026-12-10 (review of §9); entry limit agreed 2026-12-11 (SRS R199) |
| D50 | Image memory budget: 128 MB in flight; 160 MB per decoded image, else saved unconverted; one decode per worker | Workers share the panel's process — one huge image could crash it | No budget | Agreed 2026-12-10 (review of §9) |
| D51 | The first bytes decide the image type; the declared type may be an image or generic binary type, never HTML, JSON or text | Storage services often send images as `application/octet-stream` | Requiring both to name an image type | Agreed 2026-12-10 (review of §9); F11 wording change applied in SRS v1.2 (§16, item 8) |
| D52 | The window's active tab id is checked just before and after every capture; a mismatch discards the frame and pauses | `captureVisibleTab` can't be told which tab — a frame of another (maybe signed-in) page could be stitched in | Relying on `tabs.onActivated` alone | Agreed 2026-12-10 (review of §10) |
| D53 | Elements hidden by our attribute plus our stylesheet, never by editing their style | Undo must not overwrite changes the page made during the capture | Saving and restoring each element's inline style | Agreed 2026-12-10 (review of §10) |
| D54 | `externally_connectable` declared empty; no external message listeners; every handler checks its sender; no `web_accessible_resources` | Without the key, any installed extension can connect to ours | Relying on Chrome's defaults | Agreed 2026-12-10 (review of §11) |
| D55 | Our page marks (screenshot attribute, overlay host element) get random names per session | A fixed name tells any page that Store Scan is installed and working | Fixed `data-storescan-…` names | Agreed 2026-12-10 (review of §11) |
| D56 | When the store access from the click ends, running jobs on that store pause; resume by clicking the icon on the store again or giving lasting access to that one store. Catalog JSON requests that any page may read go on (§12.3) | Chrome ends the access when the tab leaves the site or closes; scans take minutes | Asking for lasting store access on every scan (a prompt every time); letting requests fail and retry | Agreed 2026-12-10 (review of §12); F1 edge case applied in SRS v1.2 (§16, item 10); narrowed by the store matrix 2026-12-11 (SRS R202, V141) |
| D57 | Site access is removed only when no running or paused job uses it and it isn't remembered; checked and removed under a lock | Chrome's permissions are shared by all jobs | Each job removing what it was granted | Agreed 2026-12-10 (review of §12) |
| D58 | Every agreed decision and SRS acceptance item is tagged in a test or manual QA script; `check:trace` fails `npm test` otherwise, once the item's milestone is reached (V150) | Rules could ship untested without anyone noticing | A review-time checklist | Agreed 2026-12-10 (review of §13) |
| D59 | A live check against the matrix stores, by hand before each release, from a browser page; never in CI or on a schedule | Recorded fixtures can't show Shopify's changes; automated runs would hit other businesses' stores repeatedly | A scheduled live check in CI | Agreed 2026-12-10 (review of §13) |
| D60 | `@axe-core/playwright` for automated accessibility checks, tests only | B8's accessibility rules need a repeatable check; it never ships | Manual checks only | Agreed 2026-12-10 (review of §13) |
| D61 | Release ZIPs come only from `npm run package`: empty `dist/`, release mode, test code removed by one build flag, output checked (test marker, source maps, permissions equal to B9) | Test-only access and stale files must never ship | Building by hand from a reused `dist/` | Agreed 2026-12-10 (review of §14) |
| D62 | An older version finding newer data shows a message, starts nothing and deletes nothing; this handling ships from the first release | Going back after a database upgrade fails with `VersionError`; older code can only handle what it already knows | Leaving the error unhandled | Agreed 2026-12-10 (review of §14); F0 edge case applied in SRS v1.2 (§16, item 11) |
| D63 | CI on every push and pull request; actions pinned by commit hash; read-only token; no secrets; no live requests | Catches breakage early without widening the supply-chain surface | No CI; actions pinned by tag | Agreed 2026-12-10 (review of §14) |
| D64 | `npm audit` at every release; a high or critical advisory in a runtime library blocks it | Exact pins never update by themselves | Automatic dependency updates | Agreed 2026-12-10 (review of §14) |
| D65 | "Capture at full width" runs in the service worker; an offscreen document runs the image worker and makes each part's `blob:` address; parts are saved to Downloads at once; the result reaches the panel through `storage.session` | Closing the panel is the only way to capture at full width, a service worker can't start Workers or make `blob:` addresses, and no screenshot may be stored (F12, §10.6) | Parts in IndexedDB until the next click (V126: broke §10.6 and D30); parts held in service-worker memory until the next click (lost if the user never clicks); stitching in the service worker's own `OffscreenCanvas` and saving `data:` addresses (works — spike 20 saved up to 89 MB — but about 3 times slower per part, a third larger in memory as text, its own stitching code, and the largest 4K part, about 195 MB as text, untested; kept as the fallback) | Agreed 2026-12-11 (SRS R195); confirmed by spike 20 and kept by the user over the service-worker-only route (SRS R197) |
| D66 | HTML pages are requested under the prefix of the page the user is viewing, not the job's; redirects are still never followed | Stores redirect other markets' pages to the visitor's own (6 of 12 product pages from the panel), and a followed redirect can lead to another site | `redirect: "follow"`, discarding answers that end on another site (that site still receives a request) | Agreed 2026-12-11 (spikes 8–14) |
| D67 | The viewing prefix is the page's `Shopify.routes.root` when it has a prefix's shape; otherwise the page address's first segment when it looks like a market or language; otherwise `/` (§6.1) | A page whose `Shopify` object can't be read gives no `routes.root`, yet its address already carries the visitor's market; 3 online stores in the store matrix redirect `/` to a market path for a visitor in Pakistan, and redirects are never followed | Always `/` (redirected on those stores, so nothing read); the page's own address (account or checkout links can carry tokens) | Agreed 2026-12-11 (M1 slice D) |
| D68 | F3's theme labels are worked out when shown, from the raw `Shopify.theme` a snapshot keeps and the list in use; a snapshot records only `fingerprintVersion` | A list update must never look like a store change (SRS F15), and a label's wording may change between versions | Storing the labels with each snapshot: a list update or new wording would show as a theme change | Agreed 2026-12-14 (M1 slice E) |
| D69 | The store's password page decides S5 from the probe alone, before any request, and the result isn't kept for its origin | A closed store may still answer `/meta.json` with its details (our development store: 200 JSON while closed, 2026-12-14), so that answer can't tell S5 and must not be read from a closed store; the next page must be checked afresh once the store is unlocked | Asking `/meta.json` and reading S5 from its answer (it said S3); keeping the page's S5 for the origin (an unlocked store would still show S5) | Agreed 2026-12-14 (M1 acceptance, SRS R246) |
| D70 | Each job type's cursor carries a format number. On resume, an older format ends the job with gaps ("Start fresh" only, partial data kept and labelled); a newer one is left untouched; job types that start again anyway ignore an older cursor | A release may change what a saved place means; reading an old cursor as a new one could skip or repeat pages without saying so (P2). A newer cursor belongs to a release the user went back from (D62) | Converting old cursors (code kept for every old format, each a new way to resume wrongly); deleting the job and its data (loses what was saved) | Agreed 2026-12-15 (M2 slice A, SRS R252) |
| D71 | A catalog page still failing after its retries is reported and the next page is tried; two failed pages in a row stop the load, and so does a failed first page, which leaves nothing saved and ends the job `failed` | One failed page among many is worth going past — the report lists it (P2) — but failures in a row mean the store or the network is failing, and asking for the rest only adds load (P4); without page 1 there is nothing to plan from | Stopping at the first failed page (one glitch loses the rest of a large store); trying every page to the cap regardless (up to 99 useless requests to a failing store) | Agreed 2026-12-15 (M2 slice B, SRS R259) |
| D72 | In the sitemap load, a product whose `.js` answers 404 is counted as unread and the next is tried, without counting toward a stop; two other failures in a row stop the load, and with nothing saved yet the job fails `catalog-unavailable` | A sitemap names products that may have gone since it was written, so a 404 says nothing about the store; other failures in a row mean the store or the network is failing (P4), as in D71 | Treating a 404 like any failure (two gone products in a row would end a healthy load); never stopping on failures (one request per product to a failing store) | Agreed 2026-12-15 (M2 slice C, SRS R265) |
| D73 | The Storefront API load leaves a variant's link to the product's first image blank, and keeps every other link | Shopify's `ProductVariant.image` falls back to the first image when a variant has none, and the API has no other variant image field, so such a link can't be told from the fallback; keeping it invented links for 52 of 510 variants on one live store (P1). A shopper sees the first image either way | Keeping every link (invents links); blanking only when every variant of a product links to the first image (lost fewer real links live — 0 and 21 against 65 and 41 — but keeps invented links on a product whose variants mix their own images and none); one `.js` request per product to check (one more request per product, P4) | Agreed 2026-12-15 (M2 slice C live check, SRS R267) |
| D74 | A single collection's load is a snapshot of its own (`kind: "collection"`), compared only with the same collection; it never adds to or changes a catalog snapshot. Its products share records with every other snapshot (D18) | A partial set added to a full catalog makes its "complete" untrue, and a collection's order belongs to the collection; shared records keep the cost to one row per product. The store's count can't stand in for a load: live, it was too high for 3 of 6 collections and never too low (`docs/qa/m2-collections-live.md`, V267) | Merging into the newest catalog snapshot (changes a finished snapshot, mixes times and sources); membership rows only (no product data without a full catalog load first, which F6 says isn't needed) | Agreed 2026-12-15 (M2 slice D, SRS R271) |
| D75 | In v1 a store's collections come from `collections.json` alone; collections named only by a menu link or `sitemap_collections_N.xml` aren't looked for. Reopened if a store shows a collection only there | In the live check (2026-12-15) each store's collections sitemap named exactly the collections of its list (14 of 14, 7 of 7), and the list matched the store's own count; each discovery path costs requests and code for collections no store has shown | Building menu and sitemap discovery now (nothing seen to find); measuring more stores first (offered, not chosen) | Agreed 2026-12-15 (M2 slice D live check, SRS R275) |
| D76 | The product selection, the list's view (search, filters, sort, filters unfolded, open product, scroll) and the list rows already read are kept in the panel page's memory, per store, while it is open; nothing is written to disk. Rows are kept for the last 3 stores used | Switching to another tab and back re-reads the page and rebuilds the store's view (F1), which wiped the list (found by the accessibility check, which opens a tab); reading 25,000 saved products again took 2.3 s each time. SRS F7 asks the selection to survive filter changes and rescans, not a closed panel | Component state only (lost on every tab switch); an IndexedDB table (survives a closed panel, but adds a table, a schema change and saved choices of products that may have gone from the store) | Agreed 2026-12-16 (M2 slice E1, SRS R277) |
| D77 | F6 step 4's product → collections map is **membership rows only**: a `membership` job reads the collection list again, then each collection's products, and saves which products each holds, in collection order, on its own collection-list snapshot — no product data. What uses it (the collection filter and "Collection order", later export by collection) works over the loaded catalog, and counts what a collection lists that isn't loaded | The filter and the order need only ids and positions; copying every collection's products would write a second, partial copy of the catalog and need a `/cart.js` for its currency (R276), and a store with 300 collections would cost the same requests either way. Without product data the run needs no currency and no tab (D56) | A collection snapshot per collection (D74) for every collection (the same requests, many snapshots, a currency each); filling the map from F5's load (`products.json` doesn't say which collections a product is in) | Agreed 2026-12-21 (M2 slice E2, SRS R282) |
| D78 | F5's barcode and weight enrichment **fills the catalog snapshot it was run on**: each product it reads gets a new record with the blanks filled (barcode, weight, stock tracking — never a value the list gave, never a price) and its `snapshotProducts` row records `enriched` (source, time, fields); the header gains an `enrichment` report; the load keeps its `finishedAt`, status and report | What the user browses and exports is one load; enrichment completes it, so the list, the detail view and the exports (F8) read one product, not a merge. Records stay content-addressed and shared (D18): the row moves to the new record, and the old one goes only when nothing else names it. The comparison (F13, M6) leaves enriched fields out unless both snapshots enriched the product (SRS R290) | A new snapshot copying the load with the enriched products (a second copy of 25,000 rows for 1,000 barcodes, and two loads of one moment in History); separate enrichment rows read beside each record (schema version 2, and every reader merges) | Agreed 2026-12-21 by the user (M2 slice F, SRS R286) |
| D79 | The Shopify CSV **keeps the planned columns that public data never fills**, blank: cost, SEO title and description, category, tax code, stock tracker, gift card. The dialog and the report say what an overwriting import would empty | The user's choice; SRS F8 already planned them blank. The cost is that an import with "Overwrite products with matching handles" ticked empties those values, so the warning must name them all | Leaving the columns out (offered, not chosen): should keep a matching product's values | Agreed 2026-12-22 (SRS R308) |
| D80 | App-list patterns are **plain text matched piece by piece** — host, path segments, handle, name, one simple selector — never regular expressions | A regex from a file that can be updated needs a worker, a watchdog and a way to say a pattern was skipped, and one bad pattern slows every store page. All 17 first entries fit plain text. It also keeps F15's file further from "remote code" | Bounded regexes in `regex.worker` (the plan until now): more an entry can say, at that cost. Reopened if an app can't be told apart without one | Proposed 2026-12-23 |
| D81 | The app reader is **handed to Chrome as a function with arguments**, apart from the probe | Its names come from the list in use, which can be newer than the package (F15); a file takes no arguments. Apart from the probe, the first look at a page stays small, and no site that isn't a store is searched for app names | Names built into the probe's file: an updated list would look for old names. The whole probe as a function: larger, and it runs on every site | Proposed 2026-12-23 |
| D82 | An accepted app list is used **from the next time a panel opens** | A list that changed under an open page would restart its reading, ask the store for `/meta.json` again and change the result on screen halfway | Taking it at once: a visible restart for the rare new list | Proposed 2026-12-23 (M3 slice B) |
| D83 | A store's other pages are read for apps **only when the user presses a button**, and kept for that store while the panel is open | Opening the panel goes on asking a store for `/meta.json` alone, and the user decides when it is asked for more (P4). The line beside the button says that some apps load only on other pages | Reading them by itself after the first look (proposed first, turned down by the user): a fuller first result, for three to five requests to every store opened | Agreed 2026-12-23 (M3 slice C) |
| D84 | The "Unrecognised" file is **JSON without the store's name**, with pixels only counted | It is made to be sent to us, and what an app-list entry needs is the app's handle or host and one address. Leaving the store out means the user gives away nothing by default about whose apps they looked at | The list as the panel shows it, store included: simpler, but then every file sent says which store uses which app · a CSV: opens in a spreadsheet, for a list of a few lines that ours reads by script | Agreed 2026-12-23 (M3 slice D) |

## 16. Design findings that changed the SRS (applied in SRS v1.2)

1. **A redirect's target can't be shown without contacting it** (D20, §5.5). F2 and B7 say: "show
   the target domain and offer one-click access to it". With `redirect: "manual"`, Chrome hides the
   target. Following the redirect would send a request to a site the user never approved, which B8
   forbids, and often still wouldn't reveal it. **Proposed wording for F2 and B7:** "Never follow
   silently: say that the store sends our requests to another address, and ask the user to open
   the store at the address they want and click the icon there." Applied in SRS v1.2 as R173.
2. **F0's install steps happen at first panel start** (D30). F0's Steps say that installing sets
   default settings and seeds the app list into IndexedDB. In this design, defaults apply whenever
   settings are read, and the list is seeded (and the database upgraded) when a panel first opens,
   before anything uses them. What the user sees is the same, and F0's acceptance ("a fresh
   install makes zero network requests") still holds. **Proposed F0 wording:** "Steps: open the
   local welcome page …; default settings apply until changed; the bundled app list is stored, and
   any IndexedDB upgrade runs, the first time the panel opens." Applied in SRS v1.2 as R174.
3. **`blob:` images are read from our helper's private world, not the page's** (D32). F10's edge
   cases say "`blob:` images read via the MAIN-world probe at save time". In the page's own world
   (MAIN) the page can replace `fetch` and hand us other bytes; our helper's ISOLATED world is out
   of its reach. **Proposed F10 wording:** "`blob:` images are read in the page at save time by our
   page helper (the page's own JavaScript world only as a fallback), max 20 MB each — …" (rest
   unchanged). Applied in SRS v1.2 as R175.
4. **The 30 s timeout means 30 s without progress** (§5.4, V24). B7 says "Timeout 30 s per
   request" and F11 repeats it for image saves. Read literally, a 100 MB image on a slow connection
   would always fail. **Proposed B7 wording:** "Timeout: 30 s without progress (no answer, or no
   new data while downloading), then retry; show slow-store note." F11 keeps "30 s timeout (B7)".
   Applied in SRS v1.2 as R176.
5. **Data kept while history is off is deleted at the next opening after 24 h** (D44). F13 says
   "Loaded catalog data is deleted 24 h after its last use". Clean-up can only run while a panel
   is open, and the extension has no background timer (no `alarms` permission, B9), so if the
   user doesn't reopen the panel, the data stays on disk until they do. From the 24 h mark it is
   never shown, exported or resumed. **Proposed F13 wording:** "Loaded catalog data is no longer
   used 24 h after its last use, and is deleted the next time Store Scan opens — long enough to
   finish, export and resume a job (F5's resume window)." Applied in SRS v1.2 as R177.
6. **Each export's report takes the CSV's name** (§8.6). F8 says "plus `report.txt`". A fixed
   name becomes `report (1).txt` next to a second export and loses its link to its CSV.
   **Proposed F8 wording:** "Files named `<domain>_<scope>_<currency or "currency-unconfirmed">_
   <date>-<time>_partN.csv` (`_partN` only when there are several parts), plus a report with the
   same name ending `_report.txt`." The other mentions of `report.txt` in the SRS then mean "the
   export's report". Applied in SRS v1.2 as R178.
7. **The semicolon setting also writes decimal commas** (§8.4, D48). F14 lists "Analysis CSV
   separator: Comma / Semicolon (Excel in some regions)". Excel in those regions reads `64,80`,
   and may misread `64.80`. **Proposed F14 wording:** "Semicolon, with decimal commas (Excel in
   some regions)"; F8's analysis CSV adds "with semicolons, prices and discount % use a decimal
   comma — text only, never recalculated". Applied in SRS v1.2 as R179.
8. **The first bytes decide whether a file is an image** (§9.1 step 4, D51). F11 says "the
   response's type **and** its first bytes must be an image format". Storage services such as
   Amazon S3 often send images as `application/octet-stream`, so a valid photo would be refused.
   **Proposed F11 wording:** "Only images are saved: the file's first bytes must be an image
   format (JPEG, PNG, GIF, WebP, AVIF, SVG, BMP, ICO, TIFF, HEIC), and the server's declared type
   must be an image type or a generic binary type — never HTML, JSON or text. SVG must be declared
   as SVG and read as valid SVG. Anything else — e.g. an HTML error page behind a `.jpg` URL — is
   **not saved** …" (rest unchanged). Applied in SRS v1.2 as R180.
9. **ZIPs are split into parts in a chosen folder too** (§9.3, D49; found after the §9 review).
   F11 says the chosen folder needs "no 2 GB split" and that parts are "not needed when writing
   to a chosen folder". But parts are what let a resume keep finished work (F9: "only the part in
   progress restarts"), so D49 splits there as well. **Proposed F11 wording:** "Files and ZIPs are
   written straight to disk — no in-memory ZIP, no download entry per file; ZIPs are still split
   into parts below ~2 GB so a resume only redoes the part in progress", and in the ZIP rules
   "parts below ~2 GB on every route". Applied in SRS v1.2 as R181.
10. **A running job pauses when the store access from the click ends** (§12.3, D56). F1's edge
    cases say a job continues when the user switches tabs (true: the access stays), but not what
    happens when the tab **goes to another site or closes** — Chrome then ends the access, and the
    job's requests to the store would fail. **Proposed new F1 edge case:** "Tab goes to another
    site or closes while a job on the store runs | The access from the click ends: the job pauses —
    'Store Scan lost access to <store> when the tab left it.' Resume after clicking the icon on the
    store again, or give lasting access to that one store (F11 rules: exact site, removed after the
    job unless remembered)." Applied in SRS v1.2 as R182.
11. **An older version opening newer data** (§7.3, D62). F0's edge cases cover an upgrade that
    fails, but not going back to an earlier release after an upgrade succeeded. **Proposed new F0
    edge case:** "An older Store Scan finds data from a newer version → 'This data was made by a
    newer Store Scan (version X). Install that version or newer.' No jobs start; nothing is
    deleted." Applied in SRS v1.2 as R183.

## 17. Open technical checks (not SRS spikes)

| Check | Section | When |
|---|---|---|
| The copied validator files compile unchanged under our TypeScript settings | §3.1 | M2 |
| `tabs.connect` port closes on the page side when the panel closes, crashes or reloads | §4.3 | M0.5 test harness, with spike 18 |
| The ISOLATED world can read a `blob:` URL the page created, and a ~27 MB base64 message passes over the port | §4.3, §4.4 | M4 |
| Chrome's cap on one extension message is 64 MiB | §4.3 | M4 |
| A helper from an older build is detected and stands down after an extension update | §4.4 | M4 |
| A side panel's Web Locks are released at once when it closes or crashes (measured in M2 slice A for a closed extension page and a removed frame, V219; the real side panel still to check by hand in branded Chrome) | §5.2 | M2, side-panel QA |
| `JSON.parse`'s source-text reviver gives the exact digits of large ids | §6.2 | M2 |
| Whether Excel set to German or French regional settings misreads `64.80` when the separator is a semicolon (D48) | §8.4 | M2 |
| Width and height can be read from AVIF, HEIC and TIFF file headers before decoding | §9.5 | M4 |
| Chrome's `createImageBitmap` can't decode SVG (so SVG rasterises in the panel) | §9.5 | M4 |
| `ImageDecoder` frame counts for GIF, WebP, APNG and AVIF | §9.5 | M4 |
| Cropping to the content width removes the scrollbar, including macOS overlay scrollbars | §10.2 | M5 |
| Constructed stylesheets aren't blocked by a strict page CSP, and the ISOLATED world can add one next to the page's own | §10.3 | M5 |
| A sandboxed description frame can show a `blob:` image the panel created (else `data:`) | §11.3 | M2 |
| An empty `externally_connectable` blocks every other extension | §11.8 | M6 |
| A test can grant and remove an optional host permission without Chrome's prompt | §13.2 | M2 |
| Sharing one ID between team builds and the Web Store item | §14.3 | Before publishing |
| A Playwright profile keeps the extension's data when its folder is swapped for a new build | §14.4 | M2 |

## 18. Revision log

Changes made during and after review (§1). Numbered V1, V2, … so they don't mix with the SRS's
R numbers.

| # | Found in | Change made |
|---|---|---|
| V1 | Review of §1–§3: the job engine must save to IndexedDB, but `core` may not import `db` | New `app` layer (D27); §3 layout and import rules; §5 intro. |
| V2 | Review of §1–§3: the service worker was given install tasks that need `core` and `db` | Service worker only opens the panel, adds the menu item, opens the welcome page; start-up tasks in the panel; defaults on read (D30). **Also changed §4.1, §4.6, §7.2, §7.3, §12.1; §16 item 2 proposes R174.** |
| V3 | Review of §1–§3: HTML parsing was placed in `core`, which must also run in workers | Document-only code moved to `panel/dom/` (D28). **Also changed §6, §9.5, §11.3.** |
| V4 | Review of §1–§3: "same compiler options as the upload tool" — those target Node | Four TypeScript projects (§3.1, D29). **Also changed §2, §14.2.** |
| V5 | Review of §1–§3: development tools list incomplete | Full list in §2; `dangerouslySetInnerHTML` banned with ESLint's built-in rule. **Also changed §11.2.** |
| V6 | Review of §1–§3: licence notices not shipped | `THIRD_PARTY_NOTICES.txt` and a licence allow-list at build (D31). **Also changed §14.1.** |
| V7 | Review of §1–§3: no rule for changing an agreed decision | Decisions are replaced, never edited; this log (§1). |
| V8 | Review of §1–§3: welcome page missing from the import rules; no icons folder | Both added to §3. |
| V9 | Review of §4: `blob:` images were read in the page's own world, where the page can fake them | Read by the helper in the ISOLATED world; MAIN world only as a fallback (D32). **Also changed §4.1, §4.3, §17; §16 item 3 proposes R175.** |
| V10 | Review of §4: "the probe never runs page code" isn't true — Proxy traps run on descriptor reads | Wording corrected; the time limit and re-checks bound it (D14). **Also changed §15.** |
| V11 | Review of §4: an old helper could linger after an extension update and be reused | Build id and liveness check; old helpers stand down (D33). **Also changed §17.** |
| V12 | Review of §4: clicking the icon with the panel open was undefined | Always "connect to this tab", never "close"; messaging errors ignored (D35). |
| V13 | Review of §4: a panel opened from Chrome's own menu or restored after a restart has no hand-off | Binds to the active tab, tries the probe, else S1 (§4.2). |
| V14 | Review of §4: nothing said what happens when the helper's port drops | "Page changed — rescan"; tab-bound jobs pause or cancel per B7; tab moved to another window counts as gone (§4.3). |
| V15 | Review of §4: no limit on workers or parallel heavy jobs | Worker counts; at most 2 heavy jobs across stores (D34). **Also changed §5.1.** |
| V16 | Review of §4: a crashed worker wasn't handled | Job pauses with the reason; worker replaced; only unfinished work redone (§4.5). |
| V17 | Review of §4: message format and size limits unstated | JSON only, 64 MiB cap, fixed batch sizes, base64 only for `blob:` images (§4.3). **Also changed §17.** |
| V18 | Review of §5: timed leases can expire under background timer throttling (two panels writing one job) and wrongly block a panel reopened within 15 s | Web Locks for job ownership, released by Chrome on close or crash (D36 replaces D19). **Also changed §3, §4.6, §13.1, §17.** |
| V19 | Review of §5: two windows meant two limiters — up to twice F5's hard limit | Per-host request slots and heavy-job limits as locks; 429 waits shared across windows (§5.2, D36). **Also changed §4.5.** |
| V20 | Review of §5: job state changes undefined | Transition table; failed only when nothing usable was saved; partial data kept (§5.6, D37). |
| V21 | Review of §5: queue behaviour undefined | First in, first out; auto-start only while the panel is open and no new permission is needed; nothing starts by itself after reopening (§5.7). |
| V22 | Review of §5: a long `Retry-After` could hold a job open indefinitely | Over 5 min, or 3 × 429 at a target of 1 → pause; one automatic retry while the panel is open (§5.4). |
| V23 | Review of §5: offline not handled | Offline failures don't use up retries; jobs pause and resume when back online (§5.4). |
| V24 | Review of §5: a 30 s total timeout would abort large downloads on slow connections | 30 s without progress, not total time; identical for small JSON pages (§5.4). **§16 item 4 proposes R176** (B7 wording). |
| V25 | Review of §5: response table missing cases | Rows for JSON of the wrong shape, 403 without challenge, 410/other 4xx, other 5xx, oversized bodies (§5.4). |
| V26 | Review of §5: no response size limits | 20 MB JSON, 10 MB HTML, 50 MB sitemap, images per F10 (§5.4). |
| V27 | Review of §5: the job record's error list could grow without limit | Results per item; the record keeps counts and the first 50 messages (§5.1). |
| V28 | Review of §6: length caps would cut long descriptions in exports, silently | Stored and exported data never shortened; caps only on probe/page signals and display (D38). **Also changed §11.2.** |
| V29 | Review of §6: GraphQL could answer in the store's default market, mixing currencies | `@inContext` with the pinned country and language; every price's currency checked; mismatches kept out and reported (§6.3, D40). |
| V30 | Review of §6: GraphQL reports errors inside 200 answers | Complexity → smaller pages; throttled → like 429; token-only field → blank; partial data kept (§6.3, D40). **Also changed §5.4.** |
| V31 | Review of §6: "versions tried newest first" wasted requests; fall-forward went unnoticed | One pinned version per release, checked against `X-Shopify-API-Version` (§6.3, D40). **Also changed §14.4.** |
| V32 | Review of §6: no rule for merging one product from several readers; large ids could lose digits | Exact id string as the key; per-field precedence; sources recorded (§6.2, D39). **Also changed §17.** |
| V33 | Review of §6: a store that ignores `page=` would loop to the cap and look complete | Paging table per reader; a page adding no new ids ends the job with gaps (§6.4). |
| V34 | Review of §6: broken XML read as empty; no safe reader for data in page scripts; UI-thread parsing cost | `parsererror` check; bounded scanner + `JSON.parse`, never run; one page at a time, measured in M2 (§6.5). **Also changed §11.2.** |
| V35 | Review of §6: sitemaps can list other domains | Only the connected origin's addresses used; others counted; prefixes stripped; 50,000 per file (§6.6). **Also changed §11.2.** |
| V36 | Review of §6: store handles went into request addresses unescaped | `URL` API, encoded parts, origin and prefix checked (§6.4). **Also changed §11.2.** |
| V37 | Review of §6: a failing reader was only caught by build-time tests | Essential fields per reader; a page with none turns the reader off (§6.7, D41); warnings counted by kind. **Also changed §13.3** (hand-made fixtures for all §6 cases). |
| V38 | Review of §7: a worker opening the database before start-up would create a blank one | Workers open only after start-up, at the exact version; never upgrade (§7.3, D42). **Also changed §4.6.** |
| V39 | Review of §7: upgrades could be blocked by open connections; read-only mode couldn't read the old layout | Connections close on `versionchange`; "close other windows" message; read-only export is a plain dump of every table (§7.3, D42). |
| V40 | Review of §7: transactions commit early when code waits on other work (hashing, data migrations) | Prepare first, then one transaction with database requests only; upgrades change layout only, data steps run after and resume (§7.2, §7.3). **Also changed §13.1.** |
| V41 | Review of §7: a delete could remove a record a scan in another window was about to reuse; half-done deletes left orphans | Record written with its reference in one transaction; deletes marked first, run in chunks, finished at start-up (§7.2). **Also changed §4.6, §13.1.** |
| V42 | Review of §7: the record hash's JSON form was undefined | RFC 8785 with a `v1:` scheme prefix (§7.2, D43). **Also changed §15 (D18 status).** |
| V43 | Review of §7: "deleted 24 h after last use" can't be kept without a background timer | Expired data gone on read; deleted at the next panel opening (§7.4, D44). **§16 item 5 proposes R177.** |
| V44 | Review of §7: a full disk during a database write wasn't handled; the 80 % warning's basis unclear | Rolled back whole; job pauses with a message and clean-up offer; `estimate()` checked in M1 (§7.4). **Also changed §5.6, §17.** |
| V45 | Review of §7: two windows could clean up at once, or delete data a running job uses | `cleanup` lock; stores with a running job skipped (§7.4). **Also changed §5.2.** |
| V46 | Review of §7: settings in one key — the last window to save wins | One key per setting; panels follow `storage.onChanged` (§7.1, D45). **Also changed §12.1.** |
| V47 | Review of §7: history import/export — colliding ids, whole-file reads, contents unstated | UUID ids; line-by-line import in a worker; the export leaves out settings, permissions, folder, jobs and diagnostics (§7.2, §7.5). |
| V48 | Review of §8: an export could read a snapshot that changes under it | Shared `snapshot:<id>` lock; a paused scan exports only what was saved before (§8.1, D46). **Also changed §5.2, §7.2.** |
| V49 | Review of §8: "15 MB" unit unclear; characters ≠ bytes; one oversized product had no rule | Encoded bytes, split below 15,000,000; an oversized product alone in its part, flagged; chunks of 500 products or ~5 MB (§8.1). |
| V50 | Review of §8: the validator's result had no effect defined; a crash could look like a pass; repeated handles across parts missed | Errors need confirmation; a crash = "couldn't be checked"; a whole-export handle check; validator commit in the report (§8.5). |
| V51 | Review of §8: a cancelled or failed export left parts that looked complete | Temporary copies until complete; the report says "Export incomplete" (§8.1). |
| V52 | Review of §8: every report was `report.txt`; same-day exports collided | Report takes the CSV's name; time in the name; domain cleaned; `_partN` only for several parts (§8.6). **§16 item 6 proposes R178.** |
| V53 | Review of §8: broken characters and control characters could change or break files silently | Counted and listed in the report; control characters kept (§8.7). |
| V54 | Review of §8: the collections list and comparison export had no writing rules | One CSV writer, two profiles (§8.2, D47). |
| V55 | Review of §8: Excel can garble the analysis CSV | Decimal commas with semicolons (D48); a dialog note on SKUs and barcodes (§8.4). **§16 item 7 proposes R179.** |
| V56 | Review of §8: the only full export check was a manual re-import | Automated read-back of every fixture export (§13.4). |
| V57 | Review of §8: store text could fake lines in the report | One value per line; escaping; direction characters neutralised (§8.6). **Also changed §11.2.** |
| V58 | Review of §9: images were recorded as saved before their ZIP part was delivered | Two-step record: pending in part N, saved when the part is delivered (§9.1 step 8, D49). **Also changed §7.2.** |
| V59 | Review of §9: a ZIP in a chosen folder had no parts, so resume started over | Parts on every route (§9.3, §9.4, D49). **§16 item 9 proposes R181** (added during the §12 review: F11's wording had been missed). |
| V60 | Review of §9: downloads still running when the panel closed dropped out of our records | Download ids stored; looked up on Resume (§9.6). **Also changed §7.2.** |
| V61 | Review of §9: images that redirect always failed | Listed as moved; offered through Chrome's own downloader with the user's OK (§9.1 step 3, §9.6). |
| V62 | Review of §9: no memory budget for images | 128 MB in flight; 160 MB decoded, else unconverted; one decode per worker (§9.1, §9.5, D50). **Also changed §17.** |
| V63 | Review of §9: "saved exactly as received" contradicted SVG cleaning | SVGs always cleaned, and the report says so (§9.5). |
| V64 | Review of §9: images sent as generic binary were refused | First bytes decide; generic binary allowed, never HTML/JSON/text (§9.1 step 4, D51). **§16 item 8 proposes R180.** |
| V65 | Review of §9: thumbnails bypassed the request limiter | Loaded after scrolling pauses, through a queue that obeys the host's limits (§9.8). **Also changed §5.4.** |
| V66 | Review of §9: names differing only in capitals or Unicode form collided on Windows and macOS | Duplicates found on a folded name (lower case + NFC) (§9.1 step 6). |
| V67 | Review of §9: the image manifest CSV had no writing rules | Analysis profile, with formula protection (§9.1 step 9). **Also changed §8.2.** |
| V68 | Review of §10: a frame could come from another tab | Active tab id checked before and after each capture (§10.2, D52). |
| V69 | Review of §10: our own scrolling looked like user input | Only trusted wheel, pointer, touch and key events stop a capture (§10.4). |
| V70 | Review of §10: undo could overwrite changes the page made during the capture | Hide by our attribute + our stylesheet, added next to the page's sheets (§10.3, D53). **Also changed §15 (D25 status), §17.** |
| V71 | Review of §10: scrollbars would be stitched into full-page images | Frames cropped to the content width (§10.2). **Also changed §17.** |
| V72 | Review of §10: "wait for lazy images" undefined | Two redraws, then images on screen, at most 1.5 s; unloaded ones counted (§10.2). |
| V73 | Review of §10: no stop rule for pages that keep growing | Aim for the starting height; follow growth below up to the cap, with a message; F12's restart rule above (§10.4). |
| V74 | Review of §10: a scale change mid-capture would leave seams | Restart once, then stop with a message (§10.2). |
| V75 | Review of §10: element and area modes undesigned; clipboard write could be refused after the click | Area in page pixels, one frame; element re-measured each frame; clipboard item created inside the click (§10.5). |
| V76 | Review of §10: a stopped or cancelled capture didn't say what was kept | Saved parts stay; a last `_incomplete` part; the reason given (§10.4). |
| V77 | Review of §10: screenshot privacy not designed | Frames only in memory; no page address or title in the job record; diagnostics without addresses, titles or images (§10.6). |
| V78 | Review of §11: other extensions could message us; senders unchecked | Empty `externally_connectable`; no external listeners; sender checks; `storage.session` access unchanged; no `web_accessible_resources` (§11.8, D54). **Also changed §4.3, §14.1, §17.** |
| V79 | Review of §11: fixed names for our page marks revealed the extension | Random names per session (§11.8, D55). **Also changed §4.4, §10.3.** |
| V80 | Review of §11: SVG animation elements could put a cleaned link back | `<set>` / `<animate…>` targeting `href`, `xlink:href` or `on…` removed (§11.3). |
| V81 | Review of §11: SVG entities and processing instructions | SVGs declaring entities refused before parsing; only the `<svg>` element written back (§11.3). |
| V82 | Review of §11: a history import ZIP could be a zip bomb | Limits on unpacked size, entries and ratio, checked while unpacking (§7.5). **Also changed §11.2.** |
| V83 | Review of §11: the `blob:` fallback for description images may not work in a sandboxed frame | Confirm in M2; `data:` addresses otherwise; store host in the policy taken from `URL` (§11.3). **Also changed §17.** |
| V84 | Review of §11: diagnostics could record any site's domain | `storeDomain` only for Shopify store work (§11.7). |
| V85 | Review of §11: only `dangerouslySetInnerHTML` was banned | All raw-HTML sinks banned outside the sanitiser (§11.2). |
| V86 | Review of §11: the untrusted-input table missed three inputs | Rows for history ZIPs, messages, and Chrome's reported download name and type (§11.2). |
| V87 | Review of §12: a running scan lost store access when the tab left the store | The panel marks the access ended and pauses the job; two ways back (§12.3, D56). **Also changed §5.4, §5.6; §16 item 10 proposes R182.** |
| V88 | Review of §12: finishing one job could remove access another job still used | Per-site list of jobs; removed only when unused and not remembered; under the `permissions` lock (§12.2, D57). **Also changed §5.2, §7.2.** |
| V89 | Review of §12: access removed mid-job wasn't handled | `permissions.onRemoved` pauses the jobs using that site (§12.2). **Also changed §5.6.** |
| V90 | Review of §12: the list of sites to ask for could go stale before Start | Start requests the whole planned list (§12.2). |
| V91 | Review of §12: two windows could upgrade settings at once | Under the `settings` lock; steps safe to run twice (§12.1). **Also changed §4.6, §5.2.** |
| V92 | Review of §12: saved lists grew without limit | Selector history: last 50; saved URL rules: 100 (§12.1). |
| V93 | Review of §12: a settings import applied silently | Lists the changes, safety choices first, and asks before applying (§12.1). |
| V94 | Review of §13: nothing linked decisions and acceptance criteria to tests | Tags in test titles and QA scripts; `check:trace` in `npm test`; exemptions with reasons (§13.11, D58). **Also changed §3, §14.2.** |
| V95 | Review of §13: coverage target missed the job engine, locks and database | 80 % lines and branches in `core/shopify`, `core/export`, `app`, `db` (§13.1). **Also changed §17.** |
| V96 | Review of §13: resume never tested by interrupting a job | Interruption tests at random and fixed points (§13.6). |
| V97 | Review of §13: the fixture server couldn't simulate cases §4–§12 added | Ignored `page=`, redirecting, mislabelled, oversized and trickling images, no-CORS host, access removed mid-job (§13.2). **Also changed §17.** |
| V98 | Review of §13: rules only a person can check weren't in the manual list | Manual QA scripts named (§13.10). |
| V99 | Review of §13: changes to Shopify's live answers caught only by chance | `smoke:live` by hand before each release, from a browser page (§13.7, D59). **Also changed §14.2, §14.4.** |
| V100 | Review of §13: the privacy test relied on request attribution | Every request counts; background traffic switched off; baseline run (§13.5). **Also changed §17.** |
| V101 | Review of §13: B8's performance goals had no harness | Generated 25,000-product store; measured each milestone into `docs/perf.md` (§13.8). **Also changed §3, §14.2, §17.** |
| V102 | Review of §13: accessibility had no test | axe-core on every panel view; keyboard and screen-reader QA script (§13.9, D60). **Also changed §2** (new tool row; the Node.js row moved back inside the table). |
| V103 | Review of §14: test-only code and stale files could ship | One build flag; `npm run package` from an empty `dist/` with output checks (§14.1, §14.4, D61). |
| V104 | Review of §14: semver labels are invalid as a manifest version | Numeric part to `version`, full string to `version_name`; build fails otherwise (§14.1). |
| V105 | Review of §14: permissions could change unnoticed | Shipped permissions compared with B9 exactly; changes need a decision and a changelog line (§14.4). **Also changed §13.2.** |
| V106 | Review of §14: Web Store code rules not set | Minified, never obfuscated; hidden source maps kept out of the ZIP (§14.1, §14.4). |
| V107 | Review of §14: team updates could leave stale files; ZIPs unverifiable | Empty the folder, unzip, Reload; SHA-256 in `CHANGELOG.md`; ZIP attached to the tag's release (§14.3, §14.4). |
| V108 | Review of §14: no upgrade test from the previous release | Automated upgrade test in the release checklist (§14.4). **Also changed §17.** |
| V109 | Review of §14: going back to an older version after a database upgrade was unhandled | Message, no jobs, nothing deleted; ships from the first release (§7.3, D62). **§16 item 11 proposes R183.** |
| V110 | Review of §14: CI not designed | §14.5 (D63). |
| V111 | Review of §14: pinned libraries never got security fixes | `npm audit` at every release; high or critical in a runtime library blocks it (§11.6, D64). |
| V112 | Review of §14 (carried from §13): the recording script could make server requests that Shopify limits harder | Recordings use the browser route of the live check (§13.3). |
| V113 | Consistency check: two `[confirm]` tags had no §17 row; the redirect one pointed at spike 2, whose question is different | Rows added for §5.5 and §8.4; the §5.5 tag now says "while running spike 2 (§17)". |
| V114 | Consistency check: §17 was in review order | Sorted by section. |
| V115 | Consistency check: D12–D18 and D20–D26 still proposed, though every section relying on them was agreed | Marked agreed, keeping the refinement notes on D14, D18 and D25; D20 agreed with R173. |
| V116 | Consistency check: 11 SRS changes waiting in §16 | Applied as SRS v1.2 (R173–R183); §16 and every "proposed in §16" pointer now say "applied". |
| V117 | Consistency check: the document was still a draft | Version 1.0 (reviewed), implementing SRS v1.2; §1's decision note and §11.4's "500 characters proposed" brought in line. |
| V118 | M1 skeleton: four development packages the "complete list" didn't name | §2 rows for `@eslint/js`, `@types/react`, `@types/react-dom`, `@types/node`; tools marked "pinned at M1" now show their versions. |
| V119 | M1 skeleton: `platform` and `shared` were in neither TypeScript project; tests in none | §3.1: both checked by the page and worker projects; tests in the node project. |
| V120 | M1 skeleton: the service worker and page scripts must call chrome.* directly | §3: they are the exceptions to "only `platform` calls chrome.*"; lint enforces the rule everywhere else. |
| V121 | M1 skeleton: the shortcut and icons in the manifest draft | §14.1: `Alt+Shift+S` suggested; `icons` added once the files exist. |
| V122 | Spike 17: a plain `<img>` sends the user's cookies from extension pages | §9.8: previews use `crossorigin="anonymous"`, then our own cookie-less fetch where we have access, else a placeholder; lint rule and privacy-test check. **SRS R184.** |
| V123 | Spike 3: the downloads API needs no access and sends `SameSite=None` and `Lax` cookies | §9.1 step 3 and §9.6 say exactly what Chrome sends. **SRS R185.** |
| V124 | Spike 7: Chrome doesn't refuse the probe in a PDF tab | §4.2 step 4: the probe's `document.contentType` `application/pdf` → S0. **SRS R186.** |
| V125 | Spike 6: plain `http://` isn't blocked from extension pages | §9.1 step 3: fetched like any other address, marked in the manifest. **SRS R187.** |
| V126 | Spike 18: the service worker can close the panel and capture at full width | §10.1 and §10.5: "Capture at full width" runs in the service worker, stitches in its own `OffscreenCanvas`, keeps parts in IndexedDB until the next click `[confirm in M5: data: address route]`. **SRS R188.** |
| V127 | Spike 4: blob downloads finish after the panel closes; one unexplained failed run | §9.6: an interrupted blob part is retried once with a fresh URL. **SRS R189.** |
| V128 | Spike 15: `cdn.shopify.com` sends `Access-Control-Allow-Origin: *` | §11.3 confirmed; §12.2 `planOrigins` leaves out the CDN and the clicked store. **SRS R190.** |
| V129 | Spike 2: click access covers the panel's store requests, but `permissions.contains` doesn't see it | §12.3: store jobs don't ask at Start; `permissions.contains` only answers "lasting access?". |
| V130 | Spike run: `Extensions.triggerAction` gives tests a real toolbar click and the real side panel | §13.2: end-to-end tests drive the real click; the fixture host access stays only for flows a click can't set up. |
| V131 | Spike answers for the remaining design tags | §9.4: files written in the worker (spike 5), picker still manual check M2; §10.5 part height cites spike 19. Header: implements SRS v1.3. |
| V132 | Checks by hand in branded Chrome 157: spike 5 (pickers from the real panel) and spike 19 (every size) passed | §9.4's `[confirm in manual check M2]` resolved; §10.5's part height cites both runs. **SRS R192, R193.** |
| V133 | Spike 18, run 2: two frames refused for missing access, cause unknown | §10.2: a refused frame waits 0.5 s and retries once; §10.4: a second refusal stops with "access ended". **SRS R194.** |
| V134 | V126 kept full-width parts in IndexedDB, breaking §10.6 and F12 ("saved straight to a file"), and gave the service worker work D30 forbids | §10.5 rewritten: an offscreen document runs the image worker and makes `blob:` addresses, parts saved to Downloads at once, the result passed through `storage.session`; D65 added, D30 notes the exception; §3, §3.1, §4.1, §10.1 and §14.1 updated. **SRS R195.** |
| V135 | Spike 2 in branded Chrome: the Dawn demo store lets any page read its JSON | §12.3 note and a §17 check on the matrix stores. **SRS R196.** |
| V136 | Spike 20: the offscreen route works up to 256 MB; the service worker alone can also save `data:` addresses (up to 89 MB), against the reason given for D65 | §10.5's `[confirm in spike 20]` resolved with the timings; D65 keeps the offscreen document (the user's choice) and lists the service-worker-only route as the tested fallback. **SRS R197.** |
| V137 | Spike 16: zip.js's minimal entry starts no Worker and no WebAssembly; its other entries embed both | §9.3 names `lib/zip-core.js` and resolves `[confirm in spike 16]`; §14.4 release check rejects a `.wasm` file or an unlisted Worker script; D5 confirmed. **SRS R198.** |
| V138 | Spike 16: zip.js keeps 2.4–2.7 KB per entry until the part closes | §9.3 and D49: a part also closes at 10,000 entries (estimate near 140 MB, to measure in M4); Zip64 becomes a safety net. **SRS R199.** |
| V139 | Spike 16: writing to a file is 2–5 times slower because of zip.js's many small writes | §9.4: writes collected into 4 MB (tested); §9.3 chosen-folder line points to it. **SRS R200.** |
| V140 | Spike 16 couldn't try 7-Zip or Explorer's "Extract all" by hand | §13.10: manual QA opens a Zip64 part and a Unicode-named part in both. **SRS R201.** |
| V141 | Store matrix: all 25 online stores let any page read their `/meta.json`, `/products.json` and `/collections.json` | §12.3: those requests go on when the click's access ends, and a failure then pauses the job as before; D56 narrowed; the §17 row is closed. **SRS R202.** |
| V142 | Store matrix: none of 75 JSON requests to online stores was redirected (server-side) | §5.5: result recorded, `redirect: "manual"` kept; its `[confirm]` and the §17 row move to spikes 8–14, from the panel. No SRS change. |
| V143 | Store matrix written (`docs/MATRIX.md`) | §3 folder tree. SRS R203–R207 (F2 count and country label, F5 empty-list message, spikes 10–11 notes, JPY example) change no design text. |
| V144 | Spike 9: tokenless GraphQL works from the panel on online stores and answers in the default market without a country; tags came back without a token; Hydrogen failed on 2 of 2 | §6.3: a country only when the default currency isn't the job's; its `[confirm]` tags resolved or moved to M2; §6.1 `storefrontGraphql` row; §6.2 tags row; D40 narrowed. **SRS R209.** |
| V145 | Spike 13: `.js` prices are 100 × the `products.json` price in every currency, and every `.js` answer let any page read it | §6.1 `productJs` row; §6.2 conversion rule and price row; the price-confirmed flag removed from `snapshotProducts` (§7.2); §12.3: `.js` requests go on. **SRS R213.** |
| V146 | Spike 12: `products.json`'s `updated_at` is the time of the response | §6.2: updated date only from GraphQL, `[confirm in M2]`. **SRS R212.** |
| V147 | Spikes 8–14: no JSON request from the panel was redirected; 6 of 12 product pages were, to the visitor's own market | §5.5 result recorded; D66 added; §6.1 `pageHtml` row; the §17 row is closed. **SRS R216.** |
| V148 | Spikes 8, 10, 11 and 14, and the correction of R205 | SRS R208, R210, R211, R214 and R215 change no design text. |
| V149 | M1 planning: the matrix has no password-protected store and no store that challenges on demand | §5.4: password markers from a development store we own, challenge markers from Cloudflare's challenge answer, both in the live check. **SRS R217.** |
| V150 | M1 planning: `check:trace` would fail on every later milestone's items | §13.11: phase-in by milestone (`docs/trace-milestones.json`); D58 narrowed. |
| V151 | M1 planning: 6 of the 13 §17 checks due in M1 concern later features | §17 and their `[confirm]` tags: 4 move to M2, 2 to M4. |
| V152 | M1 planning: theme roles, the theme list and M1's scope | SRS R218–R220 change no design text; the job engine (§5) is built in M2. |
| V153 | M1 slice A: the privacy test's first run listed `wpad`, Chromium's proxy auto-detection | §13.5: `--no-proxy-server` added and the `[confirm]` resolved; the fresh-install run doubles as the baseline; a control run proves the log catches an extension's own request. |
| V154 | M1 slice A: `VersionError` can't say which version made the data | §7.3: "version X" comes from `data:madeBy` in `chrome.storage.local`, written whenever the database is created or upgraded; §7.1 lists it. |
| V155 | M1 slice A: clean-up's once-an-hour rule needs its last run time where every panel can read it | §7.1: `cleanup:lastRunAt` in `chrome.storage.session`. |
| V156 | M1 slice A: end-to-end tests run code in the page, and unit tests import `app` | §3.1: the node project adds the DOM type libraries. |
| V157 | M1 slice A: §7.2's table said "auto id" for diagnostics against its own UUID rule, and named no indexes | §7.2: diagnostics keyed by `id` (a UUID); index names listed; `pinned` stored as 0 or 1. |
| V158 | M1 slice A: `platform` may import only `shared`, so it can't hold settings to the schema in `core` | §12.1: `platform/settings.ts` stores raw values, `app/settings.ts` clamps them and runs the upgrades; `clamp` is named `clampSettings`. |
| V159 | M1 slice B: §4.4 named no Shopify signals, nor how strong each is | §4.4: what the panel makes of a reading — the signals, their grades and the special cases (SRS R222–R224). |
| V160 | M1 slice B: `executeScript({files})` takes no arguments, yet §4.4 had F4's keys arrive as arguments; a page script needs its own sibling files | §4.4: the file's result is its last value, F4's keys `[decide in M3]`; §3: `inject` may import its own files; §14.1: `vite.config.ts` runs the page-script build. |
| V161 | M1 slice B: Chrome refuses a blank tab in generic words; a stored hand-off can arrive after a newer message | §4.2 steps 3–4: the refusal patterns, the after-click rule, only a newer hand-off counts (SRS R225). |
| V162 | M1 slice B: the consent API on `window.Shopify` holds visitor tokens | §4.4 and D14: presence only (SRS R226). |
| V163 | M1 slice B: measured activeTab while a page loads; a missed "complete" event would leave "Waiting for page…" up | §4.2 step 5: the once-a-second status check, "Scan anyway", the early click that loses its access (SRS R228). |
| V164 | M1 slice B: the probe's new limits and the diagnostics codes weren't written down | §4.4: the 1 s budget, the myshopify names, the inline-script caps; §11.7: the `page` codes. |
| V165 | M1 slice B: §13.2 kept a `?tabId=` flag the tests don't need, and didn't say how test pages are served | §13.2: the panel tab in the same window, the welcome tab closed first, the local `.test` server, outside scripts that are never fetched. |
| V166 | M1 slice C: the store check would be asked again on every page of a store | §4.2 step 4: up to 20 kept checks per origin; what asks afresh; a check that couldn't be made is never kept; a new reading cancels the check in flight (SRS R229). |
| V167 | M1 slice C: the S3/S4 split for a missing or bad `/meta.json` wasn't written down | §4.2 step 4: on a `Shopify.shop` page it stays S3 with the reason; on weaker signals it is S4, confirmed or possible (SRS R230). |
| V168 | M1 slice C: an opaque redirect hides `/password` | §5.4: the 401 row; §5.5: the tab's own `/password` path → S5, otherwise the "another address" message, or S4 on a headless page (SRS R231). |
| V169 | M1 slice C: the marker table named no concrete markers | §5.4: the `storefront_password` form input; `cf-mitigated: challenge` at any status, the body never read; both still to confirm. |
| V170 | M1 slice C, measured: under the click's access the panel reads `powered-by` on a 404 with no CORS header | §4.2 step 4: the header confirms a weak-signal page as headless. |
| V171 | M1 slice C: waiting, offline and retrying weren't defined for the store check | §4.2 step 4: the wait note, the recheck on `online`, "Try again" (SRS R232). |
| V172 | M1 slice C: following settings changes and "access ended" aren't needed before jobs | §5.4: the ceiling is read when a host's limiter is made; §12.3: "access ended" is built with jobs in M2. |
| V173 | M1 slice C: a new diagnostics code | §11.7: area `store`, code `meta.changed`, host only. |
| V174 | M1 slice C, measured: a test click also opens Chrome's real side panel, which checks the store a second time | §13.2: the fixture turns it off; the test server's store hosts and request log; §17's `triggerExtensionAction` row closed (the DevTools command it wraps opens the side panel). |
| V175 | M1 slice D: F2's home-page fallback was tied to headless stores (SRS R233) | §6.1 `pageHtml`: the home page is read only when `/meta.json` shows an online store and the page gave no `Shopify.shop`. |
| V176 | M1 slice D: D66 didn't say how the viewing prefix is found when `routes.root` can't be read | §6.1: `viewingRoot` and its shape checks; D67 added. |
| V177 | M1 slice D: identical revisits would pile up profile snapshots (SRS R236) | §7.2: an unchanged profile moves the newest snapshot's `lastSeenAt`. |
| V178 | M1 slice D: what M1 writes to a profile snapshot wasn't stated | §7.2: the fields M1 writes; `rawSignals` (M3) and `fingerprintVersion` (slice E) later. |
| V179 | M1 slice D: "Delete all history" ships before the locked delete (SRS R238) | §7.2: M1 clears six tables in one transaction; M2 must use the chunked delete. |
| V180 | M1 slice D: §5.4 had no answer for an HTML page that was asked for | §5.4: a 200 HTML page is the answer when HTML was asked for; password and challenge pages still win. |
| V181 | M1 slice D: two new diagnostics codes | §11.7: `profile.read-failed`, `profile.save-failed` — error name and host only. |
| V182 | M1 slice D: "2 MB" for already decoded text was ambiguous | §6.5: 2,000,000 characters; F2's fallback reads Shopify's JSON assignments the same way. |
| V183 | M1 slice D, measured: Prettier rewrote the home-page fixture's JSON into JavaScript; panel-tab clicks are slow behind the store tab | §13.2: the home page, `hold(host)`, the `.prettierignore` entry and the 2 s click cost. |
| V184 | M1 slice E: the list's own format wasn't defined | §11.5: the list's fields; the bundled copy is `data/fingerprints.json`. |
| V185 | M1 slice E: the content checks named no numbers | §11.5 step 5: the caps, the four reasons a file is rejected, the link rule; the bundled copy is checked too. |
| V186 | M1 slice E: start-up step 2 named only the app list and no failure paths | §4.6 step 2: when the stored copy is kept; a failed write; a bundled copy that fails its own checks. |
| V187 | M1 slice E: the `fingerprints` row had no shape | §7.2: `{list, source, storedAt}`; `lastCheck` comes in M3. |
| V188 | M1 slice E: whether snapshots store theme labels wasn't decided (SRS F15: a list update must not look like a store change) | §7.2: labels worked out when shown; `fingerprintVersion` on new snapshots; D68 added. |
| V189 | M1 slice E: two new diagnostics codes | §11.7: `fingerprints.bundled-invalid`, `fingerprints.seed-failed`. |
| V190 | M1 slice E: the import rules didn't cover `data/` | §3: imported only by `app` and the tests, always read through `core`'s checks. |
| V191 | M1 slice E, measured: a faked panel clock stopped the icon click from connecting the panel; a database read raced start-up | §13.2: the theme tests store a newer list instead, and wait for the connect prompt. |
| V192 | M1 slice D left D67 without a milestone in `docs/trace-milestones.json`, so the trace check failed | `docs/trace-milestones.json`: D67 → M1 (and D68 → M1). |
| V193 | M1 live acceptance check: Shopify's generic password page has no `window.Shopify`, so the panel showed S2 on our closed development store (SRS R244) | §4.4: the probe reads the page's password form and Shopify's meta tags; a new "password page" signal, also "store". |
| V194 | M1 live acceptance check: that store answered `/meta.json` with 200 JSON while closed (SRS R246) | §4.2 step 4: the password page is S5 with no request and isn't kept; D69 added. |
| V195 | M1 live acceptance check: the redirect rule for S5 wasn't confirmed — the development store didn't redirect | §5.5: the rule stays as the fallback for a password page without Shopify's marks. |
| V196 | M1 live acceptance check: §13.7 described only the release check, not the one run for M1 | §13.7: `npm run live:m1` and its rules; §13.1 and §14.2 name it. |
| V197 | M1 live acceptance check: its first runs saved profile values and theme labels, more than §13.7's "pass or fail" | §13.7: a site's record keeps states, request addresses and pass or fail only; the harness was trimmed. |
| V198 | M1 live acceptance check: D69 needs a milestone for the trace check | `docs/trace-milestones.json`: D69 → M1. |
| V199 | M1 trace check: `check:trace` read a tag only straight after a title's opening quote, so titles such as `[F1] [D69] …` counted nothing | §13.11: a tag may sit anywhere among the bracketed labels that open a title; `scripts/trace.ts` reads them all. |
| V200 | M1 trace check: D44 acts only on data kept while history is off, and no M1 code keeps any; loaded catalogs come in M2 | `docs/trace-milestones.json`: D44 → M2. |
| V201 | M1 trace check: D60 had no test, and `@axe-core/playwright` wasn't installed | §2: pinned at 4.14.1, with axe-core 4.14.1. §13.9: the welcome page is checked too, and a planted fault shows the check can fail. |
| V202 | M1's side-panel check passed in branded Chrome 157 (steps 1–15; the optional steps weren't reported), the last item of M1's acceptance | `docs/trace-milestones.json`: reached → M1, so an untagged M1 item now fails `check:trace` (§13.11). |
| V203 | M2 planning: recorded fixtures would put other businesses' text and image links in our repository (SRS R250) | §13.3: the recorder scrubs answers in memory before writing them; raw answers never reach the disk. |
| V204 | M2 planning: the build already ships React (MIT) and idb (ISC) without their notices, and M2 adds three more runtime libraries | `docs/trace-milestones.json`: D31 (licence notices and the licence gate) → M2. |
| V205 | M2 planning: §17 still dated five checks M1; one was answered in V153 | §17: the baseline-switches row closed (V153); the storage quota, install scripts, coverage merge and build-swap checks → M2, with their `[confirm]` tags; the empty `externally_connectable` check → M6, with the Web Store work. |
| V206 | M2 planning: the copied validator files measure 3,308 lines, not 3,324 (one line per file fewer); and Prettier could rewrite them | §8.5: the count; `vendor/` goes in `.prettierignore` and ESLint's ignores. |
| V207 | M2 planning: the round trip can't start from our password-protected development store, and only the Shopify CSV can be imported (SRS R248) | §13.4: the re-import is on a development store we own; the read-back tests check the analysis CSV and JSON. |
| V208 | M2 slice A: listing the held locks and then writing let another window start a job in between and see it marked paused while running | §5.2: start-up takes each running job's `job:<id>` lock with `ifAvailable` and marks the job paused while holding it. |
| V209 | M2 slice A: nothing said when "Not resumed in time" happens, with no timer to trigger it | §5.3: the window is checked when jobs are read (start-up, Resume click), like D44; a job paused before its first checkpoint counts from its start. §4.6 step 3 ends such jobs. |
| V210 | M2 slice A: resuming a job paused under an older version had no rule (SRS R220) | D70; §5.1: the record lists the cursor's format number, `extensionVersion` and `checkpointAt`; §5.3: cursor formats; §5.6: the older-format move. SRS R252. |
| V211 | M2 slice A: an unexpected error in a running job had no end state | §5.6: gaps if a checkpoint was written, else failed; never left running. |
| V212 | M2 slice A: a pause or cancel from another window was noticed only at the next checkpoint | §5.7: every state change sends "jobs changed" on `storescan:jobs`; each panel stops its runs whose record is no longer running. |
| V213 | M2 slice A: a strict first-in, first-out queue held a light job behind a blocked heavy job on another store | §5.7: waiting jobs are tried in start order, but one whose locks are free isn't held back. |
| V214 | M2 slice A: "Delete all history" said nothing about jobs, and §7.2 still described M1's single transaction | §7.2: the locked, chunked delete of what existed at the confirm, waiting for a running scan or export; queued or paused jobs on deleted data are cancelled (`data-deleted`); §5.6's cancelled row. SRS R253. |
| V215 | M2 slice A: finished jobs have no resume window, and clean-up's skip rule named locks it doesn't need | §7.4: finished jobs go 24 h after they finish; clean-up skips stores with a heavy job running and snapshots in use. |
| V216 | M2 slice A: start-up step 3 could fail with nothing logged | §11.7: `jobs.startup-failed`; §4.6 step 3: start-up goes on and the next one tries again. |
| V217 | M2 slice A: the browser test layer needed its provider and a way to run | §2: `@vitest/browser-playwright` 5.1.0 pinned; §13.1: the `unit` and `browser` projects, run locally from a normal terminal; §14.4: `.vitest/` ignored. |
| V218 | M2 slice A: the licence step had no rule for a library's own dependencies, a missing licence file or licence expressions | §14.1: every package in the bundle is listed; a licence file is required; "A OR B" passes if one is allowed, AND and WITH need a decision. |
| V219 | M2 slice A: two §17 checks could be answered | §17: lock release measured for a closed extension page and a removed frame, the real side panel left to the side-panel QA; the install-scripts check closed (every tool works with install scripts off), and §11.6's `[confirm]` tag removed. |
| V220 | M2 slice A: a lowered request limit had to wait for the next job, although lowering only makes jobs gentler (SRS R254) | §5.4: a host's ceiling is the lowest of the current setting and the settings pinned by its running jobs; a lowered setting applies at once, a raised one after the earlier jobs finish. |
| V221 | M2 slice A: a waiting job could miss its turn: a "jobs changed" message heard while a panel was trying its queue was dropped, and a finishing job announced itself before Chrome had freed its locks | §5.7: the panel tries the queue again after a message heard mid-pass; a finishing job announces only once its locks are freed (`HeldLock.freed()`). |
| V222 | M2 slice B: §12.3 didn't say how the panel tells that a store's click access ended when it watches more than one tab | §12.3: a record of the tabs read on each store; a tab leaves it on close, on a refused probe or on another site; background store tabs are read again after each load; the access ends when no tab is left on the store and there is no lasting access. SRS R256. |
| V223 | M2 slice B: a redirected `products.json` page or `/cart.js` had no rule inside a load | §5.5: never followed; a redirected page is a failed page, a redirected `/cart.js` leaves the currency not confirmed. |
| V224 | M2 slice B: §7.2 said a catalog snapshot exists from the start, but writing a header before any page leaves an empty "in progress" snapshot when the first page fails | §7.2: the snapshot is written with the first saved page; a load that ends before that leaves none, its job record says why; an in-progress snapshot's `finishedAt` is its last save; a deleted snapshot fails the job `data-deleted`. |
| V225 | M2 slice B: no rule for a page still failing after its retries | §6.4: the failed-page rule (D71). SRS R259. |
| V226 | M2 slice B: a cancelled or expired load left its snapshot "in progress" for good | §5.6: a job that ends without finishing its run marks its catalog snapshot incomplete in the same transaction. |
| V227 | M2 slice B: parallel pages could save out of order, so store order and duplicates would depend on timing and on where a load was cut off | §5.3: pages are requested ahead but saved strictly in page order; at most 3 requests past the stop page are wasted. |
| V228 | M2 slice B: §5.4 still said the ceiling is read once per panel, though V220 made it follow the setting | §5.4: the panel follows the setting; each running job pins the one it started with. |
| V229 | M2 slice B: new job reasons and diagnostic codes weren't listed | §5.6: `catalog-unavailable` and `format-changed` in the failed row; §11.7: `jobs.finish-failed` and `products.format-changed`. |
| V230 | M2 slice B: §5.6 and §7.3 said a job pauses briefly for another window's database upgrade, but a closed connection can't record a pause | §7.3, §5.6: the run ends, the failed finish is logged, and a later start-up pauses the job as a closed panel's. |
| V231 | M2 slice B live check: Shopify serves `/cart.js` as `text/javascript`, which the response table read as an unexpected answer, so no load ever confirmed its currency | §5.4: JSON served as JavaScript is read from Shopify's `.js` addresses only (`expect: "ajax"`). The test store now answers the same way. |
| V232 | M2 slice B live check: the first measurement against B8's 100 ms goal | §6.5: up to 122 ms on a 25,000-product load; a worker if M2's sign-off measurement agrees. |
| V233 | M2 slice B live check: the catalog load's first run on live stores had no record | `docs/qa/m2-catalog-live.md`, and `npm run live:catalog` (`tests/live/m2-catalog.spec.ts`, §13.7). |
| V234 | M2 slice C: the sitemap index also lists each market's own product files, and §6.6 didn't say which to read | §6.6: the load's prefix's own files, else the root's; other addresses counted, not read. |
| V235 | M2 slice C: `.js` and GraphQL give image alt text, which the source table didn't list | §6.2: an "Image alt text" row — `products.json` (variant's `featured_image`) → `.js` `media` → GraphQL. |
| V236 | M2 slice C: where `.js` gives each value wasn't written down | §6.1 `productJs`: `text/javascript`; `weight` in grams; images from `media` (images only) or plain addresses; image ids only from the variants' `featured_image`. |
| V237 | M2 slice C: GraphQL's page size had no starting numbers | §6.3: the measured costs; 10 products with 100 variants and 250 images to start, then sized from each answer's cost to 900 points, at most doubling; more variants by the product's own cursor. |
| V238 | M2 slice C: the weight row skipped GraphQL, which gives a weight and its unit | §6.2: grams and kilograms by shifting digits; pounds and ounces blank (P1). |
| V239 | M2 slice C: a refused tag field can't come back blank on its own — the schema declares tags always present | §6.3: until a real refusal's code is seen, such an answer is "unexpected"; the open check stays. |
| V240 | M2 slice C: §5.4's table had no row for XML | §5.4: XML only where a sitemap was asked for (`expect: "xml"`); otherwise "unexpected". |
| V241 | M2 slice C: §5.4 described GET requests only | §5.4: the GraphQL query is the one POST, with a JSON body and the same options. |
| V242 | M2 slice C: the job table had no way to say which reader a catalog job uses | §5.1: a fallback is a `catalog` job whose scope names its `reader`, with its own snapshot and cursor; one shared runner. |
| V243 | M2 slice C: §6.3 named the visit's market only after a first answer in the wrong currency, and pinned the currency from `/cart.js` | §6.3: `@inContext` from the start for the viewed prefix (not `/`), the language mapping, and the currency of the first priced answer; other currencies left out and counted. |
| V244 | M2 slice C: the fallback cost rule had no mechanism | §5.3: the question saved in the cursor, a `needs-approval` pause, Continue as a resume; how each load estimates and when it asks again. |
| V245 | M2 slice C: the fallbacks' ends had no reasons, and the API's format change no code | §5.6: `needs-approval`, `graphql-unavailable`, `sitemap-unavailable`; §11.7: `graphql.format-changed`. |
| V246 | M2 slice C: the report had no counts for what the fallbacks couldn't read | §6.4: `failedProducts`, `otherCurrency`, `variantsUnread`, `listed`; complete only when the first three are zero; the `product-too-large` stop. |
| V247 | M2 slice C: D71's failed-page rule doesn't fit a cursor or one request per product | §6.4: GraphQL stops at its first failing page; `.js` 404s counted without stopping (D72). |
| V248 | M2 slice C: §6.6 didn't say how a sitemap load runs or where its handles are kept | §6.6, §7.2: handles saved as job items; one `.js` each, up to 4 asked at once, saved in order; `page` = item number + 1. |
| V249 | M2 slice C: a sitemap load saves nothing for many requests before its first product, so "written with the first page" would leave an empty snapshot in progress | §7.2: the header is written with the first saved product, or at the end; until then the cursor and items only. |
| V250 | M2 slice C: GraphQL's cursor can't follow the store's own order | §6.3: id order, said in the panel. |
| V251 | M2 slice C: the sitemap load never has a `products.json` page to learn decimals from | §6.2: it always writes two decimals, the same amount, and the panel says so. |
| V252 | M2 slice C live check: GraphQL linked variants without an image of their own to the first image (52 of 510 on one store) | §6.2: a variant image row; a link to the first image is left blank (D73). |
| V253 | M2 slice C live check: GraphQL amounts come as `"120.0"`, `"1500.0"` | §6.2: two decimals, zeros only added; the panel says so. |
| V254 | M2 slice C live check: 450 of 510 weights on one store came in part grams and were left blank without a word, or would have been counted as "not in the expected format" | §6.2 weight row: part grams blank too; counted `weight-not-grams` on its own panel line; 0 is 0 g in any unit. |
| V255 | M2 slice C live check: GraphQL dates are in UTC where `products.json` gives the store's offset | §6.3: kept as received, compared as moments. |
| V256 | M2 slice C live check: neither fallback gives a variant's position | §6.2: a variant position row, `products.json` only. |
| V257 | M2 slice C live check: the pinned currency matched `products.json`'s on both stores; tags came without a token; no field was refused | §6.3: the currency's confirm tag closed; the tags row and the refused-field row say so. |
| V258 | M2 slice C live check: §13.7 had no fallbacks' check, and the check keeps difference shapes, more than V197's "pass or fail" | §13.1, §13.7: `npm run live:fallback`, how it reaches the offer, its checks, and the shapes it keeps. |
| V259 | M2 slice D: §5.1 didn't say how a single collection or the list is read | §5.1: a `collection` job is the page load with the collection in its scope; `collections-list` reads one page at a time with D71's rules; one runner picks the load by job type. |
| V260 | M2 slice D: new job reasons and a diagnostic code weren't listed, and the end of a job marked only catalog snapshots incomplete | §5.6: `collections-unavailable`, `collection-unavailable`, `collection-not-published`; a collection's and a list's snapshots are marked incomplete when their job ends, as a catalog's; §11.7: `collections.format-changed`. |
| V261 | M2 slice D: §6.1's collection readers had no converter notes | §6.1: essential fields, the store's count as a hint, `updated_at` left out; a collection's products read as `products.json`, and its 404. |
| V262 | M2 slice D: one converter serves two readers, and §6.7 didn't say which goes off | §6.7, §11.7: each reader goes off on its own; a collection's page changing never turns off the product list. |
| V263 | M2 slice D: §7.2 had no collection-list snapshot and no fields for a saved collection (D74) | §7.2: both snapshot kinds, the `collections` row's fields, and how they are written. |
| V264 | M2 slice D: the membership map isn't built yet (SRS F6 step 4) | §7.2: `memberships` written from slice E, with the collection filter (F7). |
| V265 | M2 slice D: no live check for collections, and menu and sitemap discovery had no evidence either way (the Dawn demo's sitemap named the same 14 collections as its list) | §13.7: the collections' check, planned; it measures what only the sitemap names before discovery is built. |
| V266 | M2 slice D live check: §13.7 still called the collections' check planned, and §13.1 and §14.2 didn't name it (§14.2 also left out `live:fallback`) | §13.7: built and run, with the check's own sitemap requests and the `/cart.js` count; §13.1 and §14.2 name `live:collections` (and `live:fallback`). |
| V267 | M2 slice D live check: the store's product count for a collection was too high for 3 of 6 collections loaded, never too low | D74's reason records it. |
| V268 | M2 slice D live check: each collection load asks `/cart.js`, so slice E's run over every collection would ask once per collection | §5.1: one `/cart.js` per collection job; slice E's run asks once at its start and pins the currency (SRS R276). |
| V269 | M2 slice D live check: no matrix store is known to list more than 250 collections, so the list's paging past page 1 has run only on test data | `docs/MATRIX.md` v1.5: row 16, a gap. **Also:** D75 (SRS R275) — the sitemap reader and the `collections` row say v1 reads the list alone. |
| V270 | M2 slice E1: where the selection and the list's view live wasn't decided, and a tab switch wiped the list (SRS R277) | §7.1: a row for them; D76. |
| V271 | M2 slice E1: the plain-text description had no rules | §11.3: `htmlToText` and its rules. |
| V272 | M2 slice E1: slice E is built in two parts | E1 (built): the definitions, search, filters but the collection filter, sorts but collection order, the detail view without its gallery, the plain-text description, the selection and the partial-results banner. E2: thumbnails (§9.8), the gallery, "Formatted" (§11.3), the membership rows and the collection filter and order (§7.2), and the run's single `/cart.js` (§5.1). F7's acceptance is tagged once E2 is built. |
| V273 | M2 slice E1: §2 named `@tanstack/react-virtual` 3.14.33; 3.15.0 was installed with the user's approval, and DOMPurify 3.5.1 too (bundled once E2 uses it) | §2: the row says 3.15.0 and the core package it bundles. |
| V274 | M2 slice E1: the list's speed at 25,000 products was unknown | §13.8: the one-off figures; the first read takes 2.3 s. |
| V275 | M2 slice E1: the panel's collections note still said menus and the sitemap "aren't read yet", though D75 settles that v1 reads the list alone | The note says the list holds only the collections the store lists, not those linked only from its menus or sitemap. |
| V276 | M2 slice E1: the end-to-end store's 42 products were all the same, so nothing could test a filter | §13.2: what the products vary in. |
| V277 | M2 slice E1: §13.9 named `docs/qa/keyboard.md`, which didn't exist | The script, with F7's steps; §13.9 says the rest is still to add. |
| V278 | M2 slice E2: how the product → collections map is read and kept wasn't decided, and V268 planned a `/cart.js` for a run that copies no prices | D77; §5.1: the `membership` job (heavy, resumed within 24 h, no tab) and its paging rules; §7.2: its rows (`position`) and the header's `membership` report. No `/cart.js` (SRS R282). |
| V279 | M2 slice E2: §11.3 asked whether a frame with no permissions may show a `blob:` address the panel made `[confirm in M2]` | Measured in Chromium (browser test): it may not; a `data:` address shows. The store's images go into the frame as `data:` addresses, and the store's host left the frame's policy. |
| V280 | M2 slice E2: §9.8 relied on `crossorigin="anonymous"` to keep cookies off, but with the click's access Chrome sent the store's cookie with it, and showed the image without CORS headers (end-to-end test, 2026-12-21) | §9.8: only `cdn.shopify.com` is an `<img>`; the store's own pictures are read by the panel and shown from their bytes; anything else is a placeholder (SRS R284, R285). The lint rule also asks for `referrerPolicy`. |
| V281 | M2 slice E2: the image queue, the image sizes and an image answer had no rules beyond §9.8's outline | §9.8: the queue as built (`core/images/queue.ts`), the limiters it follows, 96 and 480 pixels by `width`, the gallery's first 12; §5.4: `expect: "image"` (at most 20 MB). Whether both Shopify hosts honour `width` is still to confirm in the store matrix. |
| V282 | M2 slice E2: §11.3's "Formatted" named DOMPurify's profile and one hook, not what each removes | §11.3: the tags and attributes left out, links taken off, styles that could name an address dropped, the image labels, the second pass, and the one place `srcdoc` is set. |
| V283 | M2 slice E2: F7's "within 100 ms" had no check that runs, and the first read of 25,000 saved products showed nothing for 2.3 s | §13.8: a browser test times the list's code over 25,000 products on every run; the first read fills the list 1,000 at a time. |
| V284 | M2 slice E2: the end-to-end store had no pictures | §13.2: four, one per way a picture can answer, and one in a description; picture requests recorded with their cookie and referrer. |
| V285 | M2 slice E2: the keyboard script had no steps for the gallery, "Formatted" or the collection filter | `docs/qa/keyboard.md`: steps 12–16. |
| V286 | M2 slice F: the `enrich` job had a row in §5.1's table and nothing else — no scope, items, cursor, paging or question | D78; §5.1: its scope, its items written with the job (`addJob` takes items), its cursor, the 4 at once settled in order, the question in products, what stops it; §7.2 `jobItems`. SRS R287, R289. |
| V287 | M2 slice F: the question's time "at the current pace" has no pace before the first request | §5.1: the enrichment question comes before any request and gives the count; its time is worked out from the requests made, as the other questions do, so at the start it says none (SRS R287). |
| V288 | M2 slice F: §6.2 had no row for stock tracking, didn't say an empty barcode isn't one, or how `.js` variants are matched | §6.1 `productJs` row; §6.2: the stock-tracking row, the empty barcode, variants matched by id (`changed`), another product behind the handle (`replaced`), the price compared on the list's writing. The `.js` reader keeps `inventory_management` (`core/shopify/product-js.ts`). SRS R288. |
| V289 | M2 slice F: where enrichment writes, and what happens to the record a row used before, wasn't decided | D78; §7.2: one transaction per product (`db/enrich.ts`), the old record deleted only when no row names it, the header's `enrichment` report, the load's place kept; the comparison leaves enriched fields out (SRS R290). |
| V290 | M2 slice F: the panel had no place to start enrichment or see what it did | `ProductBrowser`'s enrich block: the selection, else the products shown; the count and the setting said before it starts; off while the store's catalog or an enrichment runs, waits or is paused, and while the load is in progress. The latest load shows the enrichment report; the detail view a Barcode column once one is filled, and when the product's `.js` was read. |
| V291 | M2 slice F: the end-to-end store answered no `.js` | §13.2: `.js` products, with one barcode, one price changed and one product gone. |
| V292 | M2 slice F: the keyboard script had no steps for enrichment | `docs/qa/keyboard.md`: steps 17–18. |
| V293 | M2 slice G1: whether the copied validator compiles and runs here was open (§3.1) | Measured: the 16 files compile unchanged under our strictness, and `validateFile` runs in Chromium with `csv-parse`'s browser build (browser test). `vite.config.ts` and the browser tests share the one alias. |
| V294 | M2 slice G1: `csv.worker` is the first worker, and Vite builds workers apart, so what they bundle would have been missing from the licence notices | §4.5: one worker per export and its messages; the notices collect every worker's packages. |
| V295 | M2 slice G1: "exports run one after another" had no lock behind it: two stores' exports can run in two heavy slots | §5.2: the `csv-worker` lock. |
| V296 | M2 slice G1: §5.1 gave exports a row and nothing else, and §8.1 describes parts, which only the Shopify CSV has | §5.1: the job's scope, item and cursor; §8.1: what is built so far, and Blobs per chunk. SRS R291, R294, R295. |
| V297 | M2 slice G1: the report must list every warning the dialog showed, but the panel wrote its own | §8.6: one list of lines, one set of warnings, called by all three. SRS R292, R296. |
| V298 | M2 slice G1: §9.6 is written for image jobs that resume; an export starts again | §9.6: an export's files, and what isn't tried again. Closing the panel never cancels a started download. |
| V299 | M2 slice G1, measured: Playwright saves every download under a name of its own | §13.2: names are checked as asked for, contents from the saved files. |
| V300 | M2 slice G1: the accessibility test of S3 grew past its 30 seconds with the export dialog | Two tests: the product list with its export dialog, and collections with History. |
| V301 | M2 slice G1: the keyboard script had no steps for exports | `docs/qa/keyboard.md`: steps 19–21. |
| V302 | M2 slice G2: §8.3's lock needs a real aansa-dev export, which isn't here; the user chose the CSVs in `docs/` for now | §8.3: a provisional lock from them, said in the dialog and the report, and how a real export replaces it. SRS R297. |
| V303 | M2 slice G2: the sample and Shopify's template order and repeat things differently, and some blank cells are import errors | §8.3: the rows. SRS R298, R299. |
| V304 | M2 slice G2: §8.1 described parts, G1 built one file | §8.1: parts in the worker, every file built before the first is saved, so the total is always known. |
| V305 | M2 slice G2: "shown in the dialog" can't hold: the check runs in the job, long after the dialog's button | §5.1, §8.5: an `import-errors` pause in the export's row, its question in the cursor, "Save anyway" as the resume. SRS R301. |
| V306 | M2 slice G2: cancelling between the last file and the report left files without one | §8.1: the report has its own signal. Only a closing panel stops it. |
| V307 | M2 slice G2: which of F8's limits the copied validator checks, and which it doesn't, wasn't written down | §8.5: it checks handles, tags, picture count and addresses; four notes are our own. |
| V308 | M2 slice G2: importing the validator where its results are shown added about 47 kB to the panel | §8.5: two files; only the worker loads it. |
| V309 | M2 slice G2: the keyboard script and the accessibility test had nothing for the Shopify CSV | `docs/qa/keyboard.md`: steps 22–24; an accessibility test of its own covers the export dialog, its choices and the "Save anyway" row. |
| V310 | M2 slice G2: switching to another tab and back closed an open export dialog, while the list kept its view; the target store's currency is looked up in another tab | §7.1: the dialog keeps whether it is open, its products and its file, per load, in the panel page's memory. "Export anyway" is asked again. |
| V311 | The user's admin export of all products arrived (2026-12-22) | §8.3: the lock is made from it; the `provisional` flag and its warning are gone. SRS R304. |
| V312 | The real export's rows and spellings, compared cell by cell with ours made from the same 100 products: the same 237 rows in the same order. What differs is meant: draft and unpublished, whole grams, no apostrophes, unknown cells blank | §8.3: picture n on variant n's row. SRS R305–R307. A gift card is written as an ordinary product: public data doesn't say it is one. |
| V313 | The copied validator reads the real export's own weights (`0.0`, `118.0`) as errors and keeps the apostrophe as part of a SKU | Nothing here: our files have neither. For the upload tool to fix, then `sync:upload-core`. |
| V314 | The overwrite warning named cost, SEO, category and stock tracking, but tax codes are blank too, and so is any barcode, weight or alt text the load doesn't have (`products.json` never gives a barcode; enrichment does) | §8.3: the blank columns, and a test that names them; the dialog's and the report's line. Gift card is blank too, but not in the warning: whether an import changes it on an existing product isn't known. SRS R308, D79. |
| V315 | M2 slice G3: §4.5 gave the collections export to `csv.worker`, but its descriptions are exported as plain text and only the panel has a DOM (§6.5) | §4.5, §8.1: built in the panel, in chunks; timed at the largest list. The products' exports stay in the worker. |
| V316 | M2 slice G3: nothing kept or worked out how many products each collection really lists, across its own load and the membership run | §8.4: `db/readings.ts`, read when the export runs; nothing new is stored. SRS R309. |
| V317 | M2 slice G3: what a collection list and a membership run say was written in the panel's view, so a report would have needed a second copy | §8.6: `listLines` and `membershipLines` in `core/catalog/lines.ts`, used by the panel, the dialog and the report. |
| V318 | M2 slice G3: the membership lines name collections by handle, so a handle with a line break could have faked a line in the report; a test found it | §8.6: the report escapes those lines like all store text. |
| V319 | M2 slice G3: the keyboard script and the accessibility test had nothing for the list's export | `docs/qa/keyboard.md`: steps 25–26; an accessibility test of its own. |
| V320 | M2 slice G4: the "Collection" column (SRS F6) had a setting and no design; Shopify's help page (2026-12-22) says it can stand anywhere, is read on the first row only and is never exported | §8.3: added last, outside the lock; no column at all for "None". SRS R313, R316. |
| V321 | M2 slice G4: an export that fills it depends on a second snapshot, which may be deleted or replaced while the job waits | §5.1: the scope names the run; it is read in one transaction with its header, and a deleted run ends the job instead of leaving cells blank. |
| V322 | M2 slice G4: "most specific" from a collection with pages missing could choose it because it looks small | §8.3: its size is the larger of what was read and the store's own count; the dialog, the gate and the report say the run is partial. SRS R314, R315. |
| V323 | M2 slice G4: `db/readings.ts` counted a run's members in code of its own, which the column needed too | `readRun` in `db/membership.ts`, used by both; `newestMembership` takes a market. |
| V324 | M2 acceptance: "recreates the same titles, handles, options, variants, prices and images" was to be judged by eye, and what else M2 waits for was spread over §13 and §17 | §13.7: `compare:import` and `docs/qa/m2-acceptance.md`, which carries no `Covers:` line until it has passed. Found while writing it: nothing in M2 asks for lasting site access, so D57 can't be tested yet; moving it to M4 waits for the user. SRS R317. |
| V325 | M2 check: what `navigator.storage.estimate()` reports was open (§7.4, §17) | §7.4: with `unlimitedStorage`, the disk's free space plus our own use. So 80 % alone warns far too late; F13's meter also needs a floor in free space, to be agreed when it is built. |
| V326 | M2 check: whether Vitest merges coverage from its two projects was open (§13.1, §17) | §13.1: it does, exactly. The 80 % goal isn't enforced yet: `app` (branches) and `db` are below it, partly because code in the export worker and code only the end-to-end tests reach isn't counted. |
| V327 | M2 check: whether a Playwright profile keeps the extension's data when the build is swapped was open (§14.4) | §14.4: it does, so the upgrade test can work as designed. |
| V328 | M2 check: B8 was to be measured at M2's sign-off, with memory read through the DevTools protocol (§13.8, §17), and to decide on a worker for reading pages (§6.5) | §13.8: `npm run perf` in the real side panel; every goal met (`docs/perf.md`). §6.5: reading pages stays on the main thread. The store is made in memory, not written by `fixtures:synthetic`. |
| V329 | The 80 % coverage limit wasn't enforced: `app` and `db` were below it (V326) | §13.1: tests written for the paths that had none, then `npm run test:coverage` with the limit on each of the four areas; `@vitest/coverage-v8` added (§2, §14.2). How the browser tests get a full disk is written down. |
| V330 | Those tests found that a sitemap load counted product files it couldn't read but never reported them: a catalog missing all their products was labelled "Complete", and exported without the "Export anyway" question | §6.4: `failedFiles` joins the report and is named in the panel and the export's report; such a load isn't complete, and is never called "no products". → SRS R318. |
| V331 | Those tests found that a failed database upgrade was logged as "AbortError", whatever stopped it, and raised a second, unhandled error; so did a save refused by a full disk or a deleted snapshot | §7.3: the real error is logged; each failure is reported once. |
| V332 | Those tests found two ways to leave things half-done: a job that couldn't be saved as running kept its locks, blocking its store until the panel closed; a membership page could be saved over a list already being deleted, which cancelled the delete (§7.2) | §5.2: the locks are given back at once. A members page is refused once its list is being deleted. |
| V333 | First run of `docs/qa/keyboard.md`: the user couldn't tell which button had focus, and asked for a black ring with a gap | §13.9: 3 px with a gap, black or white by theme, instead of 2 px blue; room between buttons; tested by pressing Tab through the panel. That test found the formatted description had no ring at all. |
| V334 | First run of `docs/qa/keyboard.md`: without an icon Chrome showed only an "S" tile, and another extension with an "S" was opened instead | §14.1: Store Scan's own icon in four sizes, its drawings and `npm run icons`; the manifest test checks the files. |
| V335 | M3 slice A: how F4's names reach the page was open (`[decide in M3]`, V160) | §4.4, D81: a reader of its own, given to Chrome with its input; §3: `app` may import it. `platform` can't: it is also checked without a DOM (§3.1). |
| V336 | M3 slice A: an app entry's format wasn't defined, and regexes in it would have needed `regex.worker` in M3 | §11.5: the fields and four kinds of pattern; §4.5, §11.4, D80: no regexes in the list. SRS R323. |
| V337 | M3 slice A, looked up at Shopify: an extension's uuid changes with every uploaded version | §11.5: handles and file names; the list's reader refuses a uuid. SRS R319. |
| V338 | M3 slice A, found while building: with the file's patterns in one shape and the stored copy's in another, start-up would have rejected its own stored list every time, and with it every later update | §11.5: one shape; a test reads the bundled list back from its own result. |
| V339 | M3 slice A: a script on the page and in Shopify's list counted as two signals | §11.5: one. SRS R320. |
| V340 | M3 slice A: the panel reads out what changes in it (§13.9), which would have been every address of every app | The section reads out only its count; "Scan again" keeps its focus while a look runs. |
| V341 | M3 slice A: a test build emptied `dist/` while the user was testing the extension loaded from it | §14.2: `STORESCAN_DIST`. |
| V342 | M3 slice A's tests: 22 unit tests (list, matching, reading, timing), 6 in a real page, 3 in the built extension — one checks that the panel's only request was the store's `/meta.json`, and the accessibility rules | `tests/unit/apps.test.ts`, `tests/browser/apps.test.ts`, `tests/e2e/apps.spec.ts`. |
| V343 | M3 slice A: not checked on a real store — every page in these tests is made up, from what each maker documents | Open until a live check: which entries match, what stays unrecognised, and what a pixel frame's address looks like (SRS F4 signal 6). |
| V344 | M3 slice A's open point V343: nothing had run on a real store | §13.7: `live:apps`. Six stores, 12 pages, no app of the list missed. The changes it led to haven't been run live: the user ended the run. |
| V345 | That check: the handle of an extension whose version ends in a hash was read with the hash; an app's second host stood under "Unrecognised" | §11.5: the hash goes too; the entries of six apps hold the addresses seen. SRS R326. |
| V346 | That check: the shape of the pixel sandbox's addresses, and Resource Timing's 250 entries | SRS R325 for signal 6, still to be built. The two stores measured raise the 250 themselves; one that doesn't is still to be found. |
| V347 | M3 slice B: app-list updates | §4.6 step 5, §7.2, §11.5; `app/updates.ts`, `core/fingerprints/update.ts` and `source.ts`; the "App list" section and the welcome page's question. SRS R328–R332. |
| V348 | The same slice: §11.5 said `redirect: "error"`, which can't be told from no connection | `redirect: "manual"`, as every other request (D20): never followed. |
| V349 | The same slice: a list for a later version could be called broken, if its format had changed | §11.5 step 4: version and range are read before the content. |
| V350 | The same slice: the package has no address to test against | §13.5: a build of the tests' own, never into `dist/`. Its key is made fresh each run, so no private key is in the repository. |
| V351 | The same slice: a blank `STORESCAN_DIST` meant the project folder, which a build would have emptied. Seen before it was ever run | §14.2: `scripts/out-dir.ts` refuses it, with a test that builds nothing. |
| V352 | The same slice's open points | The account that hosts the list and the signing key are the user's to choose and make (`docs/app-list.md`). GitHub Pages itself hasn't been tried: the tests answer as it does, with its CORS header (D8). |
| V353 | The user chose the account of V352 (2026-12-23) | `data/update-source.json` holds `https://aansamubeen456.github.io/store-scan-list/`. Nothing answered there that day and nothing redirects. The key, the repository and the first publication are still the user's to make (`docs/app-list.md`). |
| V354 | The user chose this project's own repository instead of a separate one (2026-12-23) | `data/update-source.json` holds `https://aansamubeen456.github.io/Store-scan-chrome-extension/`. §11.5: Pages serves the branch `app-list`, which shares no history with `main` and holds the list, `version.json`, a changelog and a README; `app-list/` is its checkout, ignored on `main`. The repository must stay public. What had been pushed was searched for private keys, tokens and product files: none. |
| V355 | The list was published for the first time (2026-12-23), so V352's open point about GitHub Pages can be checked | Version 2, signed by the user with `k1`, from the branch `app-list`. Fetched from Node with the options of §11.5: both files answer 200 with `access-control-allow-origin: *`, no cookie and no redirect; `judgeUpdate` accepts the list for a copy with an older one and calls it `older` for a copy with version 2. Files of `main` that were tried answer 404. Not yet seen: the extension itself taking a newer list from there. |
| V356 | App list version 3 (SRS R335, R336) | `data/fingerprints.json`: 69 entries, with no new kind of pattern and no change to the code that reads or matches them. The end-to-end tests read the bundled version from that file, so the next version needs no change there; the unit test now checks each category in the file itself, since the reader turns a mistyped one into "other" without a word. |
| V357 | Version 3 was published (2026-12-23) | Signed by the user with `k1`; its content is the tested file. Fetched from Node: both files answer 200 with `access-control-allow-origin: *` and no cookie. `judgeUpdate` accepts it for a copy with version 2 and calls it `older` for one with version 3. Not yet seen: the extension itself taking it (V355). |
| V358 | M3 slice C: pixel frames (SRS F4 signal 6, R337) | §4.4, `core/fingerprints/match.ts`: read from the frames and files signals 1 and 1b already give, on the store's own host only. The end of a frame's address is cut before it is shown. |
| V359 | The same slice: the store's other pages (signal 7, R338–R340) | §4.4 "The store's other pages", D83. No reader was written twice: the function handed to Chrome takes a parsed document as well. |
| V360 | The same slice: a parsed document has the panel's address, and a theme can write `products/tee` without a slash | `panel/dom/page.ts` sets the `<base>`, the page's own one respected; the reader looks for `products/`, not `/products/`. The second was found by a browser test. |
| V361 | The same slice: the pages were first read by themselves, as D83 was proposed. The user chose a button | Rebuilt the same day. The end-to-end tests that count a store's requests are as they were: opening a store asks for `/meta.json` only, checked over both looks and "Scan again". |
| V362 | The same slice: where F2 needed the home page (§6.1), the button asks for it a second time | Left so: it happens only where a page's own `Shopify` object can't be read, and the two reads keep different things. |
| V363 | The same slice's open points | Not run on a live store: whether the page can see Shopify's pixel frames as the test page's, whether `/collections/all` answers everywhere, how much three pages add. Two update tests reloaded the panel while its check still ran, which cuts it off for a week (SRS R330); under load they failed, and now they wait for it to end. |
| V364 | M3 slice D: when the apps go into history, and into which snapshot | §4.4 "Kept in history", §7.2: with the visit's own snapshot, after each look that worked. The profile is saved before any look ends, so the visit is a record the page state carries. |
| V365 | The same slice: an unchanged profile adds no snapshot (R236), so the apps of an earlier visit would have been overwritten | §7.2: a page that shows other High or Medium apps than on an earlier visit starts a new snapshot (SRS R343). |
| V366 | The same slice: a new app list asks for names the earlier reading wasn't asked for, which would read as apps added | §7.2: what a page was asked for is kept with its reading, and only names both were asked for are compared. |
| V367 | The same slice: a file meant for us could name the store through an address, an extension's handle or its own file name | §4.4 "The "Unrecognised" file", D84. What we can't recognise as the store's is left to the user, and the panel says so. |
| V368 | The same slice: a test found that the "couldn't be saved" line stayed after a later save worked | The section is drawn again whenever that changes. |
| V369 | The same slice, on rereading the code: a page left before its second look would have made a late app read as added on the next visit | §7.2: each reading says whether that look was over. |
| V370 | The same slice's open points | How large a real store's row is hasn't been measured. The file has no address to be sent to yet (SRS R346). |
| V371 | The same slice's full run: a net-log test found a request to `dns.google`. It was Chrome's own, sent since this computer's network uses 8.8.8.8; nothing of ours asked for it | §13.5: the net-log runs start with a profile whose secure DNS is off. Checked beside a run without it, which still asks. |
| V372 | The same run, under load: the focus ring's test ended early. A frame given a new document (its first one, or the one with the pictures) could drop the keyboard's focus to nowhere, or keep its ring after focus had moved on | §11.3, §13.9: the formatted description takes the focus back when its document arrives, and its ring follows focus on the panel's own controls too. Event order recorded with and without the fix; a test holds the pictures back until the frame has focus. |
