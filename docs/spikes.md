# M0.5 spike results

Answers to the SRS §B13 spike list, with the evidence for each. Raw results:
`spikes/results/automated.json` (git-ignored; re-create with `npm run spikes`). The harness is
throwaway code in `spikes/` and never ships.

**Run 1 — 2026-12-10.** Windows 11. Playwright 1.65.2 with its Chromium 159.0.8154.6, headless,
launched with the spike extension. Branded Chrome checks by hand are listed at the end. Research
behind the answers came from Chrome's documentation and Chromium's source at `main`; the sources
are cited per spike.

**Applied** (agreed by the user 2026-12-10): SRS v1.3, R184–R191; DESIGN v1.1, V122–V131.

## How the harness works

- `spikes/ext/` is a separate extension with the product's permissions (SRS B9) and page rules.
  One test-only addition: host access to `http://fixture.test/*`, a name that exists only inside
  the test browser.
- `spikes/server.mjs` is a local server that records what Chrome sends with each request
  (cookies, `Sec-Fetch-*`), so a spike can see whether cookies went out without reading them.
- The test browser maps two made-up names, `fixture.test` (we have access) and `nohost.test` (we
  don't), to the local server. They are plain `http://` names that aren't `localhost`, so Chrome
  treats them as insecure, as it would a real site.
- **A real toolbar click in tests:** Chrome's DevTools protocol command `Extensions.triggerAction`,
  sent through Playwright's browser-level session to the page's *tab* target, with Chromium
  started with `--enable-unsafe-extension-debugging`. It runs the extension's own click handler,
  grants activeTab, and opens the real side panel. This answers DESIGN §13.2's
  `[confirm in M1: … a real toolbar click — worth one try]`.

## Answers

| # | Question (short) | Answer | Confidence | Still open |
|---|---|---|---|---|
| S0 | How is a chrome:// page refused? | Injection fails with "Cannot access a chrome:// URL" | High | — |
| 1 | `permissions.request` from the side panel | Not run yet. Source: works; the click counts as a gesture for 5 s, so a short `await` before the call is fine | Medium | Manual check M1 |
| 2 | `fetch` to the clicked site under activeTab, without cookies | **Yes** | High | Shopify's own response to cookie-less requests: spike 8 |
| 3 | Downloads API without host access; cookies? | **Yes, no access needed. Chrome's downloader sends the user's `SameSite=None` and `Lax` cookies, not `Strict`** | High | — |
| 4 | 1 GB ZIP from a blob URL | **Yes**, about 9 s; also when the address is revoked, or the page closes, right after the start | High | One unexplained failure (below) |
| 5 | File pickers from the panel; Worker writes | Worker writes: **yes**. Pickers: present, not yet opened from the real panel | High / — | Manual check M2 |
| 6 | Does Chrome block `http://` images from the panel? | **No** — fetch, image and download all work | High | Branded Chrome check M3 |
| 7 | Is the PDF viewer refused like other restricted pages? | **No.** The probe runs in the PDF tab's top document, which reports `document.contentType` `application/pdf` | Medium-high | Branded Chrome check M4 |
| 15 | Shopify CDN images without host access | **Yes** for `cdn.shopify.com`: it sends `Access-Control-Allow-Origin: *` | High | The store's own `/cdn/shop/…` address: matrix |
| 17 | Previews without cookies | **Yes, but not with a plain `<img>`** (details below) | High | — |
| 18 | Capture with the side panel closed | **Yes** — full width, activeTab survives the panel closing | High (headless) | Branded Chrome check M5 |
| 19 | 16,384 px parts at 2× in a Worker canvas | **Yes** on the software path, up to 126 MP | High / GPU: — | GPU check M6 |
| 8–14, 16 | Shopify data spikes; zip.js | Not run: 8–14 need the store matrix; 16 needs zip.js installed | — | — |

### 2 — fetch under activeTab

- Before the click, a fetch to `nohost.test` failed (CORS). After the click on a `nohost.test`
  tab, any extension page — not only the panel — could fetch from that site, with CORS bypassed
  (response type `basic`). `permissions.contains` still answered **false**: activeTab access
  doesn't show there, so code must not use it to decide whether the store can be reached.
- `credentials: "omit"`: no cookies left the browser. `credentials: "include"`: every cookie
  went, `Strict` included. P9's explicit `omit` is therefore required, not just tidy.
- Another site, still without access, stayed blocked.

### 3 — downloads API

- A cross-origin `http://localhost` file downloaded with no host access.
- The server saw `ss_none`, `ss_lax` and `ss_default` but not `ss_strict`, with
  `Sec-Fetch-Mode: navigate`: Chrome treats it like following a link from another site. The
  documentation's "all cookies currently set for its hostname" is not quite right. No host-access
  check exists in `downloads_api.cc`.

### 4 — blob downloads

- 1, 16, 64, 256, 512 and 1,024 MB all completed through `chrome.downloads.download`; 1 GB took
  about 9 s. A link-click control (`<a download>`) also saved 1 GB.
- Revoking the blob's address right after the download started, or closing the page that made
  it, did not stop the download: Chrome resolves the blob when the download starts (a 2019
  Chromium fix, issue 41439098).
- **One unexplained failure:** in the first run, all three blob downloads failed at once
  (`interrupted`, `NETWORK_FAILED`, 0 bytes). Three later runs, including the same order and the
  same immediate start on 1 GB, all completed. The cause is unknown; it may be the test setup
  (Playwright takes over downloads). It isn't seen as proof that the product is safe from it.

### 5 — File System Access

- `showDirectoryPicker` and `showSaveFilePicker` exist in extension pages.
- A Worker wrote 1 MB with `createWritable()` to the origin-private file system and read it back.
- Blink's interface definition exposes file handles to Window and Worker and marks them
  serializable, so a handle picked in the panel can be posted to a Worker.
- Not yet shown: the pickers opening from the real side panel, and a 1 GB write to a chosen
  folder (check M2).

### 6 — plain `http://`

- With host access: fetch, `<img>` (readable) and download all worked.
- Without access: a CORS-enabled fetch, an `<img>` (shown but not readable) and a download all
  worked.
- No console warnings, and no attempt to switch to `https://`. Playwright turns Chrome's
  HTTPS-Upgrades off, but Chromium's source agrees: mixed-content rules apply only to `https:`
  pages, and insecure-download blocking never applies to downloads started by the extension API.

### 7 — PDF tabs

- With access to the PDF's site, `executeScript` (all frames) injected into the top document:
  address = the PDF's address, `document.contentType` = `application/pdf`. The viewer's own inner
  frames were skipped silently.
- Research agrees: the viewer sits inside the top document, in frames no extension can reach.
- So injection is **not refused**, and S0's "refusal is the signal" doesn't cover PDFs. The probe
  has to check the content type.

### 15 — Shopify's image CDN

- `fetch(…, {credentials: "omit"})` with no host access: 200, readable, `Access-Control-Allow-Origin: *`
  (also `Access-Control-Expose-Headers: *`, `Timing-Allow-Origin: *`).
- `<img crossorigin="anonymous">` loaded and could be drawn and read.
- **New finding:** the CDN picks the image format from the request's `Accept` header
  (`Vary: Accept`). A `.png` address came back as `image/jpeg` to a fetch, and an `<img>` asks for
  AVIF or WebP first. Whether any request returns the file exactly as the merchant uploaded it
  is now a matrix check (F9 "original quality").
- Not yet checked: images on the store's own domain (`/cdn/shop/…`). A request from the command
  line got Shopify's bot check (403, "Verifying your connection"), as DESIGN §13.3 expects.

### 17 — cookies on previews

| How the panel loads the image | Our access to the site | Cookies sent |
|---|---|---|
| Plain `<img>` | none | **`SameSite=None` ones** |
| Plain `<img>` | yes | **all, `Strict` included** |
| `<img crossorigin="anonymous">` (host sends CORS) | none | none |
| `fetch`, `credentials: "omit"` (host sends CORS) | none | none |
| `fetch`, `credentials: "omit"` | yes | none |
| `fetch`, `credentials: "include"` | yes | all, `Strict` included |

Chromium's source explains both bold rows. An extension page counts as the top-level site, and
third-party-cookie blocking never applies to it (`profile_network_context_service.cc`;
documented). With host access, every SameSite cookie is attached (`ShouldForceIgnoreSiteForCookies`).
So a cookie-less preview is possible only through CORS (`crossorigin="anonymous"`) or through
our own fetch with `omit`. Without either, the only cookie-less choice is no preview.

### 18 — capture with the panel closed

- After the real click, a capture from the panel's side came back **878 × 617**: the open panel
  takes the rest of the 1,264 px window.
- The service worker then called `chrome.sidePanel.close()` (Chrome 141+). Three captures at
  2 per second came back **1,264 × 625**, full width. The activeTab grant survived the panel
  closing.
- The panel can't reopen itself: `sidePanel.open()` needs a click, so the user clicks the icon to
  see the result.

### 19 — tall canvas in a Worker

Frames 1,600 px high were drawn into one `OffscreenCanvas`, every frame checked, then encoded.
The content was a gradient with text, harder to compress than most pages, so the PNG sizes are
pessimistic.

| Size | Megapixels | Draw | PNG | PNG size | JPEG | JPEG size |
|---|---|---|---|---|---|---|
| 2,560 × 8,192 | 21 | 0.1 s | 0.7 s | 23 MB | 0.3 s | 1.7 MB |
| 2,560 × 16,384 | 42 | 0.1 s | 1.3 s | 45 MB | 0.4 s | 3.5 MB |
| 3,840 × 16,384 | 63 | 0.2 s | 1.9 s | 63 MB | 0.6 s | 3.8 MB |
| 2,560 × 32,768 | 84 | 0.7 s | 1.9 s | 91 MB | 0.4 s | 7.1 MB |
| 3,840 × 32,768 | 126 | 1.1 s | 2.7 s | 126 MB | 0.5 s | 7.6 MB |

- Every frame landed correctly at every size. Headless Chromium draws in software.
- Chromium's limits: area ≤ 268,435,456 px, each side ≤ 65,535. Above the GPU's texture size,
  Chrome falls back to a software canvas rather than failing.
- Not yet run on the machine's GPU (check M6).

## Checks by hand in branded Chrome (about 15 minutes)

Setup: `chrome://extensions` → Developer mode → **Load unpacked** → `spikes/ext`. Pin the
"Store Scan spikes" icon. Each check prints to the log at the bottom of the panel. Copy the log
when done.

- **M1 · spike 1:** open `https://theme-dawn-demo.myshopify.com` (Shopify's own demo store) and
  click the spike icon.
  - Press **Request (no await first)**, allow, then **Remove access**.
  - Repeat with **Request after a 50 ms wait** and **Request after a storage call**.
  - Note whether each one showed Chrome's prompt.
- **M2 · spike 5:**
  - Press **Pick folder, write in the panel** and choose a new empty folder, for example
    `Documents\StoreScan-spike`. It writes a 1 GB file.
  - Then **Pick folder, write in a Worker**, then **Save-file picker**.
  - Delete the files afterwards.
- **M3 · spike 6:**
  - Press **Fetch, show and download it** with `http://neverssl.com/`, a public site made for
    testing plain http, and allow access.
  - Afterwards put `http://neverssl.com/*` in the first box and press **Remove access**.
- **M4 · spike 7:** open any PDF on the web, click the spike icon, press **Probe the connected
  tab**.
- **M5 · spike 18:** on any ordinary page, click the icon.
  - Press **Capture now (panel open)**, then **Close panel, then capture**.
  - When the icon's badge says OK, click the icon and press **Show the closed-panel result**.
- **M6 · spike 19:** press **Run the canvas sizes**. This is the GPU path.
