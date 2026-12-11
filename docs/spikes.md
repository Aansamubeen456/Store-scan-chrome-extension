# M0.5 spike results

Answers to the SRS §B13 spike list, with the evidence for each. Raw results:
`spikes/results/automated.json` (git-ignored; re-create with `npm run spikes`). The harness is
throwaway code in `spikes/` and never ships.

**Run 1 — 2026-12-10.** Windows 11. Playwright 1.65.2 with its Chromium 159.0.8154.6, headless,
launched with the spike extension. Branded Chrome checks by hand are listed at the end. Research
behind the answers came from Chrome's documentation and Chromium's source at `main`; the sources
are cited per spike.

**Run 2 — 2026-12-10, by hand in branded Chrome** (Windows 11, 1,920 px wide window, scale 100 %;
the log didn't record Chrome's version). Only M5 and M6 came back: the log lived on the panel page,
so M5's "close the panel" step wiped M1–M4. The lab now keeps its log in `storage.session`, starts
it with the browser's version, and has Copy and Clear buttons.

**Run 3 — 2026-12-11, headless:** spike 18 again with the diagnostics added after run 2 (below).

**Run 4 — 2026-12-11, by hand in branded Chrome 157.0.8103.79:** M1, M2 and M3 done. M4's probe ran
on the store's tab instead of a PDF, so M4 is still to do; M5 wasn't in the log.

**Run 5 — 2026-12-11, by hand in branded Chrome 157:** M5 only. The extension wasn't reloaded, so
the panel page was new but the service worker still ran run 2's capture code: 3 frames from 1.5 s,
none of the new diagnostics, and the new control button went unanswered. Chrome keeps an unpacked
extension's service worker on its old code until the extension is reloaded. Then M4, on a PDF.
A third close ran, still on the old code; its result wasn't shown.

**Run 6 — 2026-12-11, headless:** spike 20 (DESIGN D65), run twice; the second run added larger
`data:` addresses and a service-worker-only part. Both runs agreed.

**Run 7 — 2026-12-11, headless:** spike 16 (zip.js 2.25.1, DESIGN D5), in three parts: 16 (three
archives saved and opened with Windows' own tools), 16b (where the memory goes), 16c (the file
route with batched writes).

**Applied** (agreed by the user): SRS v1.3, R184–R191, and DESIGN v1.1, V122–V131 (2026-12-10);
SRS v1.4, R192–R196, and DESIGN v1.2, V132–V135 (2026-12-11); SRS v1.5, R197, and DESIGN v1.3,
V136 — the offscreen route of D65 kept over the service-worker-only one (2026-12-11); SRS v1.6,
R198–R201, and DESIGN v1.4, V137–V140 — spike 16 (2026-12-11).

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
| 1 | `permissions.request` from the side panel | **Yes**, also after a 50 ms wait or a storage call first | High | — |
| 2 | `fetch` to the clicked site under activeTab, without cookies | **Yes**, also on a real Shopify store in branded Chrome | High | Shopify's own response to cookie-less requests: spike 8 |
| 3 | Downloads API without host access; cookies? | **Yes, no access needed. Chrome's downloader sends the user's `SameSite=None` and `Lax` cookies, not `Strict`** | High | — |
| 4 | 1 GB ZIP from a blob URL | **Yes**, about 9 s; also when the address is revoked, or the page closes, right after the start | High | One unexplained failure (below) |
| 5 | File pickers from the panel; Worker writes | **Yes**: both pickers open from the real side panel; 1 GB written in the panel and in a Worker | High | — |
| 6 | Does Chrome block `http://` images from the panel? | **No** — fetch, image and download all work, in branded Chrome too | High | — |
| 7 | Is the PDF viewer refused like other restricted pages? | **No.** The probe runs in the PDF tab's top document, which reports `document.contentType` `application/pdf`; the same in branded Chrome | High | — |
| 15 | Shopify CDN images without host access | **Yes** for `cdn.shopify.com`: it sends `Access-Control-Allow-Origin: *` | High | The store's own `/cdn/shop/…` address: matrix |
| 17 | Previews without cookies | **Yes, but not with a plain `<img>`** (details below) | High | — |
| 18 | Capture with the side panel closed | Full width: **yes** in both. Access after the close: **yes** headless (8 of 8); branded Chrome **3 of 3** in run 5, but **1 of 3** in run 2, unexplained (below) | High (headless) / Medium (branded) | M5 with the new diagnostics |
| 19 | 16,384 px parts at 2× in a Worker canvas | **Yes**, up to 126 MP, headless and in branded Chrome | High | — |
| 20 | Service worker saves a `blob:` address made by an offscreen document | **Yes**, up to 256 MB, even when the address is revoked or the document closed right after the start. Also: a `data:` address from the service worker alone saved up to 89 MB | High (headless) | Optional: the lab's spike 20 button in branded Chrome |
| 16 | zip.js: memory for 5,000 images; Zip64 in Windows Explorer and 7-Zip; no extra workers or WebAssembly | **No workers, no WebAssembly.** 5,000 images (1 GB): fine. **But memory grows by about 2.5 KB per entry** until the part closes, and writing to a file is 2–5 times slower unless writes are batched. Explorer opens all three archives, Zip64 included | High (headless; Windows tools on this PC) | 7-Zip and "Extract all" by hand: M4 manual QA (R201) |
| 8–14 | Shopify data spikes | Not run yet. The store matrix is ready: `docs/MATRIX.md` names the stores for each | — | — |

### 1 — `permissions.request` from the panel

- Run 4, branded Chrome, on Shopify's Dawn demo store: the request was granted when it was the
  first call in the click, after a 50 ms wait, and after a `storage.session` call. Access was
  removed between tries, so each one went through Chrome's prompt.
- So a short `await` before the call doesn't lose the click, as Chromium's source says (the click
  counts as a gesture for about 5 s). DESIGN §12.2's rule "request first, before any `await`"
  stays: it costs nothing and doesn't depend on that time limit.

### 2 — fetch under activeTab

- Before the click, a fetch to `nohost.test` failed (CORS). After the click on a `nohost.test`
  tab, any extension page — not only the panel — could fetch from that site, with CORS bypassed
  (response type `basic`). `permissions.contains` still answered **false**: activeTab access
  doesn't show there, so code must not use it to decide whether the store can be reached.
- `credentials: "omit"`: no cookies left the browser. `credentials: "include"`: every cookie
  went, `Strict` included. P9's explicit `omit` is therefore required, not just tidy.
- Another site, still without access, stayed blocked.
- **Run 4, branded Chrome, real store** (`theme-dawn-demo.myshopify.com`): after the click,
  `/meta.json` (559 bytes), `/products.json?limit=1` and `/cart.js` all answered 200 with
  `credentials: "omit"`; `permissions.contains` was again false.
- **Worth checking on the matrix stores:** this store sends `Access-Control-Allow-Origin: *` on
  `/meta.json` and `/products.json`, but not on `/cart.js`. If most stores do, the JSON endpoints
  can be read without any access, so a catalog scan wouldn't have to pause when the click's access
  ends (DESIGN §12.3). One store isn't enough to change the design.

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
- **Run 4, branded Chrome:** both pickers opened from the real side panel. Writing 1 GB into the
  chosen folder took 13.4 s from the panel and 12.0 s from a Worker (about 80–90 MB/s, all three
  writes running at once); the save-file picker wrote 64 MB.

### 6 — plain `http://`

- With host access: fetch, `<img>` (readable) and download all worked.
- Without access: a CORS-enabled fetch, an `<img>` (shown but not readable) and a download all
  worked.
- No console warnings, and no attempt to switch to `https://`. Playwright turns Chrome's
  HTTPS-Upgrades off, but Chromium's source agrees: mixed-content rules apply only to `https:`
  pages, and insecure-download blocking never applies to downloads started by the extension API.
- **Run 4, branded Chrome, `http://neverssl.com/`:** first try — access granted, the fetch
  answered 200 (3,961 bytes), and the download completed (`danger: "safe"`), though it took 18 s.
  A second try failed in both: the fetch with "Failed to fetch", the download with
  `NETWORK_FAILED` after 21 s. Both failing together, with nothing blocked the first time, points
  to the site or the network, not Chrome: 21 s is Windows' usual time-out for a connection that
  never answers. Chrome showed no sign of blocking plain http.
- **For the product:** a slow or unreachable image host is normal; F11's 30 s time-out and the
  failure report cover it.

### 7 — PDF tabs

- With access to the PDF's site, `executeScript` (all frames) injected into the top document:
  address = the PDF's address, `document.contentType` = `application/pdf`. The viewer's own inner
  frames were skipped silently.
- Research agrees: the viewer sits inside the top document, in frames no extension can reach.
- So injection is **not refused**, and S0's "refusal is the signal" doesn't cover PDFs. The probe
  has to check the content type.
- Run 4 didn't test it: the probe ran on the store's tab (`text/html`), because the icon wasn't
  clicked on the PDF's tab first.
- **Run 5, branded Chrome,** W3C's test PDF (`www.w3.org/…/dummy.pdf`): injected, one frame,
  the top document, `contentType` `application/pdf`. The viewer's inner frames weren't listed,
  as in run 1.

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

**Run 2, branded Chrome (M5):**

- With the panel open (360 px wide), the capture came back **1,534 × 937**; after the close,
  **1,920 × 945**. Full width works.
- But of the three frames from the service worker after the close (from 1.5 s, at 2 a second), the
  **first two were refused**: "Either the '<all_urls>' or 'activeTab' permission is required."
  The third worked.
- Chrome only grants activeTab on a click, the shortcut or the menu item, so a refusal followed by
  a success can't be explained by the close alone. The run recorded too little to tell why.
  Possible causes:
  - the close ends the click's access in branded Chrome, and an early click on the icon granted
    it again before the third frame;
  - a different tab was active for the first frames;
  - capturing from the service worker is refused for a moment for some other reason.
- **Why it matters:** `captureVisibleTab` needs activeTab or `<all_urls>`; access to one site
  isn't enough. If the close ends the click's access, "Capture at full width" (SRS F12, R188;
  DESIGN §10.5, V126) can't work as written.

**Diagnostics added after run 2:** each frame records its time after the close, the active tab's
id and the connected tab's id; icon clicks during the run are recorded; 8 frames from 0.3 s to
about 5 s; and a control button captures from the service worker with the panel left open.

**Run 3, headless, with the diagnostics:** all **8 of 8** frames worked, from 0.3 s to 4.9 s after
the close, all from the connected tab, with no clicks. Headless Chromium keeps access; branded
Chrome is still to be shown.

**Run 5, branded Chrome, run 2's code** (the extension wasn't reloaded): panel open **1,534 × 937**
again; after the close, **all 3 frames worked, 1,920 × 945**, from 1.5 s, with the user touching
nothing. The close ran twice; only the second result was kept.

- So in branded Chrome the click's access **did** survive the close this time, at the same timings
  where run 2 was refused. Run 2's refusals are still unexplained; an early click or a tab switch
  during that run fits, but wasn't recorded.
- **Either way the product must not trust it blindly:** a frame refused for access should be
  retried once, and a second refusal should stop the capture with a plain message and keep the
  frames already taken. That covers run 2's case whatever caused it.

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

**Run 2, branded Chrome (M6):** every size worked, with no bad frames.

| Size | Megapixels | Draw | PNG | PNG size | JPEG | JPEG size |
|---|---|---|---|---|---|---|
| 2,560 × 8,192 | 21 | 0.2 s | 0.6 s | 26 MB | 0.1 s | 1.8 MB |
| 2,560 × 16,384 | 42 | 0.2 s | 1.1 s | 51 MB | 0.2 s | 3.5 MB |
| 3,840 × 16,384 | 63 | 0.4 s | 1.6 s | 73 MB | 0.3 s | 3.8 MB |
| 2,560 × 32,768 | 84 | 0.5 s | 2.3 s | 102 MB | 0.4 s | 7.1 MB |
| 3,840 × 32,768 | 126 | 0.7 s | 3.2 s | 146 MB | 0.6 s | 7.6 MB |

- Chrome doesn't report whether it drew a canvas on the GPU or in software, and the tallest sizes
  are above most GPUs' texture limit. So this shows the sizes work in the user's real Chrome,
  whichever path Chrome picked. **16,384 px parts are confirmed.**

### 20 — saving from the offscreen document (D65)

The service worker opened an offscreen document (reasons `WORKERS` and `BLOBS`); the document made
each file and its `blob:` address; the service worker passed the address to
`chrome.downloads.download`.

| Case | Made in the document | Saved |
|---|---|---|
| 64 MB of bytes | 0.02 s | complete, 1.1 s |
| A real screenshot part, 2,560 × 16,384, from the image worker inside the document | 1.5 s (PNG encode), 45 MB | complete, 0.4–0.6 s, `image/png` |
| 256 MB, address revoked right after the start | 0.06 s | complete, 2.6–3.4 s |
| 256 MB, document closed right after the start | 0.06 s | complete, 1.4–1.8 s |

- **Frames to the document:** a worst-case frame (1,920 × 1,080 of random pixels, a 9.5 MB `data:`
  address) went from the service worker to the document and was decoded in about 180 ms, round
  trip. Real page frames are far smaller; at 2 captures a second this fits.
- **The service worker can stitch on its own:** it has `OffscreenCanvas` (it made the test frame
  itself), though it can't start Workers or make `blob:` addresses.
- **`data:` addresses are not capped near 2 MB,** as assumed when D65 was proposed. From the
  service worker, `data:` downloads of 1, 3, 16 and 64 MB (addresses up to 89 MB) all completed.
  The same 2,560 × 16,384 part stitched in the service worker (1.4 s), turned into a 60 MB
  `data:` address (1.7 s) and saved in 3.0 s — about 6 s in all, against about 2 s through the
  offscreen document.
- **Untested:** the largest part (3,840 × 16,384 at 2×; spike 19 saw a 146 MB PNG) as a `data:`
  address, about 195 MB; and branded Chrome (the lab has a spike 20 button).

### 16 — zip.js 2.25.1 in a Worker (D5)

zip.js was loaded from `@zip.js/zip.js/lib/zip-core.js` into a module worker under the spike's page
rules (`script-src 'self'`, no `wasm-unsafe-eval`), with `useWebWorkers: false` and `level: 0`. The
"images" were random bytes (they don't compress, like JPEGs) of 50–350 KB, four per product folder,
with five Unicode folder names (accents, Arabic, Cyrillic, Japanese, an emoji).

**Workers and WebAssembly.** The worker counted every attempt to start a Worker or compile
WebAssembly: none, in all 7 archives. Note: the package's main entry and its `dist/` bundles embed a
worker and a WebAssembly module (its own notes say so); `lib/zip-core.js` is the entry that didn't
use them.

**Speed and memory** (memory: private memory of the whole test browser, all processes):

| Archive | Route | Time | Test browser: before → peak |
|---|---|---|---|
| 5,000 images, 1 GB | in memory (`BlobWriter`, the Downloads route) | 15.8 s (62 MB/s) | 224 → 407 MB |
| 5,000 images, 1 GB | to a file (`createWritable`, the chosen-folder route) | 31.1 s (31 MB/s) | 336 → 411 MB |
| 5,000 images, 1 GB | to a file, writes collected into 4 MB | 15.0 s (65 MB/s) | no rise |
| 70,000 entries of 1–2 KB, 113 MB | in memory | 52–55 s | 336 → 1,271 MB |
| 70,000 entries | to a file | **263 s** | 276 → 1,080 MB |
| 70,000 entries | to a file, writes collected into 4 MB | 52 s | 251 → 1,286 MB |

- **A 1 GB part doesn't stay in memory.** The archive's bytes go to Chrome's blob store or the file;
  the browser process stayed under 200 MB throughout.
- **What grows is zip.js's record of each entry**, kept until the part closes, in the extension's
  own process (the browser process stayed under 200 MB). On a page, where Chrome reports the
  JavaScript heap: 5,000 entries peaked at 69 MB and kept 12 MB after the archive closed; 70,000
  peaked at 595 MB and kept 183 MB — 2.4–2.7 KB kept, and 8–14 KB passing through, per entry.
  The extension process gave the memory back to Windows only some seconds after the worker ended.
- **Writing to a file costs a round trip per write.** zip.js writes each header, each piece of
  data and each descriptor separately; collecting them into 4 MB writes made the file route as fast
  as the in-memory one (263 s → 52 s for 70,000 entries).

**The archives** (checked on this PC, Windows 11):

| Check | 5,000 images (both routes) | 70,000 entries |
|---|---|---|
| End record | classic, 5,000 entries | **Zip64**: classic count 65,535, Zip64 count 70,000 |
| Windows Explorer's ZIP folder (`Shell.Application`) | opens in 0.4–0.6 s; 1,250 folders; Unicode names right; a folder extracted with the right sizes | opens in 5.4 s; 17,500 folders; the last folder and the emoji folder extracted |
| .NET `ZipFile` | 5,000 entries, names right | 70,000 entries |
| Python `zipfile`, every CRC | all correct | all correct |
| Windows' `tar.exe` (libarchive) | lists 4,984: skips the 16 names its code page can't show (Arabic, Cyrillic, Japanese, emoji) | 69,984, same 16 skipped |
| 7-Zip | not installed on this PC: **untested** | untested |

- Entries are stored (method 0), each with a data descriptor (the archive is streamed); the UTF-8
  name flag is set on the 20 entries with non-ASCII names only.
- The `tar.exe` skips are its own console limit, not the archive's: Explorer, .NET and Python read
  the same names correctly.
- The test archives (about 3.3 GB) are in `spikes/results/zips/` (git-ignored).

## Checks by hand in branded Chrome (about 15 minutes)

Setup: `chrome://extensions` → Developer mode → **Load unpacked** → `spikes/ext`. **After any
change to the lab, press the extension's reload arrow:** the panel page reloads by itself, but the
service worker keeps its old code until then (run 5). Pin the "Store Scan spikes" icon. Each check
prints to the log at the bottom of the panel, which is kept when the panel closes. Press **Clear
log** before starting and **Copy log** when done.

Status: all six done — M1, M2, M3 (run 4), M4, M5 (run 5), M6 (run 2). Optional: one M5 run with
the diagnostics (reload the extension first) might explain run 2's refused frames.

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
  - Press **Capture now (panel open)**.
  - Press **Capture from the service worker (panel stays open)** and wait for OK on the icon.
  - Press **Close panel, then capture**. Touch nothing — no click, no tab switch — until the
    icon's badge has counted 1/8 to 8/8 and says OK (about 6 s).
  - Click the icon and press **Show the service-worker results**.
- **M6 · spike 19:** press **Run the canvas sizes**. Done in run 2.
