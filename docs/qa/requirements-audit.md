# Does the extension do what the requirements say? — 2026-12-30

**Result: mostly yes.** About 1,270 statements of the SRS (v1.58) were compared with the code of commit
`0ff089b`. About 1,170 match (roughly 92 %). The rest are listed here. The counts are approximate: they
depend on how a sentence is split.

**How:** five reviewers read the code against one part of the SRS each, without being told what to
expect. Nothing was changed, and no store was asked for anything. **✔** means the finding was then
confirmed a second time, in the code or by running it. The others rest on one reviewer's reading.

| Part | Checked | Match |
| --- | --- | --- |
| Page states, F0–F4, F15 | about 230 | about 210 |
| F5 catalog, F6 collections | about 150 | about 128 |
| F7 browse, F8 export | about 270 | about 250 |
| F9–F12 images and screenshots | about 326 | about 306 |
| F13, F14, quality, permissions, data | about 300 | about 275 |

No breach was found of the local-first, permission or no-cookies rules (P3, P5, P9). The permissions
match §B9 exactly, and every setting has the default and range F14 gives it.

## 1. Faults: the panel says or does something wrong

**All ten were fixed on 2026-12-30**, each with a test, in SRS v1.59 (R480–R489) and DESIGN v1.73
(V551–V558). The table shows how they were in `0ff089b`.

| # | What happens | Requirement | Where |
| --- | --- | --- | --- |
| 1 ✔ | **"Discount at least N %" hides products that are exactly N % off.** $8.00 → $6.40 is 20 % but is worked out as 19.999…%. Of all prices up to 500.00 with an exact discount, it hides 40 % at N = 10, 29 % at 20, 40 % at 25, none at 50. An export of "Products shown" lacks them too. | F7 filters | `src/core/model/browse.ts:186` |
| 2 ✔ | **Saved products can't be reached when the store doesn't answer normally.** With a password page, a block, no internet or a redirect, the Products and Collections tabs go, and with them browsing, export, and the Pause and Cancel buttons of running jobs. The products are still on the computer. | B5 (S6 "keep partial data"), P6 | `src/panel/views/PageView.tsx:236` |
| 3 ✔ | **A second load with gaps takes products out of the selection** and says they "are no longer in the store's list", when they just weren't reached. | F7 selection, P2 | `src/panel/views/ProductBrowser.tsx:569` |
| 4 ✔ | **With history off, loaded products go a day after loading,** not after their last use. The panel says "unless you use it". | F13 history off | `src/app/snapshot-load.ts:368`, `src/app/collections.ts:267` |
| 5 ✔ | **The "Unrecognised" file can still hold part of the store's name.** For a made-up store `acme-tees`, an extension called `acme-bundle` stayed in, though the panel says the name is left out. | F4 (R345) | `src/core/fingerprints/unrecognised-file.ts:29` |
| 6 ✔ | **An export's report doesn't give the store's own product count** for a whole catalog. An unfinished load of 500 out of 12,000 says 500 and "not finished", without the 12,000. The JSON file lacks it too. | P2, F8 report | `src/core/export/report.ts:204` |
| 7 ✔ | **Failed pages are named without the reason,** although the reason is saved. | P2, F5 acceptance | `src/core/catalog/lines.ts:27` |
| 8 ✔ | **Three warnings appear only in the report, after saving:** pictures over 5000 px, more than 3 options, and the validator's own warnings. | F8 "checked before export" | `src/core/export/import-check.ts:66` |
| 9 | The report says a currency was "confirmed by the store's cart" also for loads through the Storefront API, which never ask the cart. | P1, F8 report | `src/core/export/report.ts:222` |
| 10 | A Storefront API load under a market prefix sends no market when the visit's country is unknown, so the prices could be the default market's. Rare. | P8 | `src/panel/views/CatalogSection.tsx:303` |

## 2. Required, but not built

**Items 16, 18 and 21 were built on 2026-12-30**, in SRS v1.60 (R490–R492) and DESIGN v1.74 (V559–V561),
and **items 11, 12, 13 and 15** the same day, in SRS v1.61 (R493–R500) and DESIGN v1.75 (V562–V570). These
four were tried on made-up stores only, not on a real one. **Item 14** was built on 2026-12-31, in SRS v1.62
(R501–R505) and DESIGN v1.77 (V572–V578), and tried on made-up stores only as well. The table shows how it was in `0ff089b`.

| # | What is missing | Requirement | Put off by a decision? |
| --- | --- | --- | --- |
| 11 ✔ | **Built.** **Headless stores have no catalog:** no Products or Collections tab, so neither the Storefront API nor the sitemap can be used there. | B5 (S4), F5 fallbacks | R266 said "later"; it never came |
| 12 ✔ | **Built.** **Stores with more than 25,000 products stop at 25,000.** The panel says the other ways "come in a later build". | F5 "Page cap reached" | No |
| 13 ✔ | **Built.** **A product with 250 variants or more** is marked as maybe cut off, but the rest isn't fetched, except in a full load through the Storefront API. | F5 step 2b | No |
| 14 ✔ | **Built.** **The check against the store's sitemap** ("possibly missed: N") after a load. | F5 step 7 (optional) | No |
| 15 ✔ | **Built.** **The other ways to load a store aren't offered after a plain refusal (403).** | F5 fallbacks | No |
| 16 ✔ | **Built.** **"Oldest product date"** on the store's card. | F2 output | No |
| 17 ✔ | **Shopify's own apps "by Shopify":** the label exists, but no entry in the app list uses it. The list also has no page builders, and one currency entry. | F4 | R336 for one builder |
| 18 ✔ | **Built.** **A note that a store is slow.** During waits and retries of a product load, the panel says nothing. | B7 | No |
| 19 ✔ | **Page images on Shopify's image server are saved at the largest size the page names.** If a page names only a 600 px one, that is what is saved, without a hint. | F9 "Size label" | R386, for the presets |
| 20 ✔ | **"Export your history" after a failed database upgrade** has no export behind it. It can't happen while the database is at version 1, but has to exist before version 2. | F0 | R450 |
| 21 | **Built.** Products found through a collection but missing from the catalog are counted, not listed. | F5 step 7 | No |
| 22 | "Rescan changed pages" after the store changed during a load. | F5 fallbacks | No |
| 23 | A rescan after the user accepts a cookie notice. The panel only says to scan again. | F4 | No |
| 24 | A collection can't be browsed by itself in its own order; that needs the whole catalog and the run over all collections. | F6 | No |
| 25 | Choosing to keep screenshots in history. | F12 | No |

## 3. Built, but not proven

| What | State |
| --- | --- |
| **M2:** an exported CSV imported into the development store (F5, F6 and F8 acceptance) | Written, never run: [m2-acceptance.md](m2-acceptance.md) |
| **M4:** images checked by hand on real sites | No script and no record |
| **M5:** full-page screenshots on five real sites, without seams (F12 acceptance) | No script and no record; made-up pages only |
| Keyboard-only check | Not finished: [keyboard.md](keyboard.md) |
| Two image questions due before M4 (R190) | Open in [MATRIX.md](../MATRIX.md) |
| Recorded answers of 10 or more kinds of real stores as test data (B7, B8, B11) | None exists; tests use made-up stores |
| Privacy test with Chrome's own network log (B8) | Covers a new install, page images and app-list updates. Catalog, collections, exports and screenshots are checked with the test server's list or the browser's events, though DESIGN §13.5 says otherwise |
| Choosing between the market being viewed and the store's default before a load | No test found |
| A job keeping its request limit when the setting is raised | Tested only apart from the jobs; barcode loading doesn't do it ✔ |

**The trace check hides this.** `npm run check:trace` enforces only milestones up to `"reached"`, which is
still M1. It passes while the acceptance items of F5, F6, F8 and F12 have no proof. **F11 has no acceptance
line in the SRS at all,** so nothing asks for one.

## 4. The SRS text is out of date or contradicts itself

The code looks right in these; the text should follow it.

- **F10 and F14:** a file over 100 MB "asks first". It isn't saved with the others and is offered at the end
  (R353). The setting's name says "Ask before", too. ✔
- **F13, P8, B10:** every load is labelled with its language. R432 says a load keeps none.
- **B10:** field names and tables differ from the database: `lastUsedAt`, `errorSummary`, the
  `collection-list` kind, `memberships`, and "SavedFile", which is part of the job.
- **F7:** "Load catalog" with a request estimate (the button is "Load all products", which never asks), and
  "grid/table" (it is a list).
- **F8:** "every format is built in a Web Worker" (the collections list isn't); no floating point in
  exports (the discount column); up to 1,000 links are named, not all of them.
- **F1:** lasting access to one store after losing the tab (V401: not built).
- **F2:** the probe reads `ShopifyAnalytics.meta` (it doesn't).
- **F4, F15, B14:** the app list starts from the Apache-2.0 list (R464: nothing was taken from it).
- **F4:** "meta tags" as a sign of an app; a leftover app is "Medium" in one place and "Low" in another.
- **F5:** a refused tag field "is left blank" (V239: the whole answer fails).
- **F10:** requests start only on saving or measuring (previews load too); every canvas, not only those
  from other sites, can't be saved.
- **F11:** files never go outside the chosen folder (images that Chrome saves itself go to Downloads).
- **F12:** closing the panel during a screenshot loses the part not yet saved (D87 agreed).
- **F13, F14:** where the uninstall warning is; how often old data is cleaned up; what the error log holds.
- **DESIGN §13.3:** "the repository stays private". It has been public since 2026-12-23. ✔

## 5. Smaller differences

- Barcodes: raising the request limit during a run counts at once, never above the hard limit. ✔
- "Its tab was closed" is written but never shown: a page scan or a screenshot just ends. ✔
- The table under "Products created per month" leaves out months without products. ✔
- The price filter's boxes don't name the currency.
- The day an app-list entry was checked shows only when the mouse rests on it.
- A store's name in the panel's head doesn't say when it comes from an earlier visit.
- Shopify's plain password page is known in the tab, but not as an answer to a request.
- A click while a page is still loading uses the store check already made, not a new one.
- Loading one collection says "incomplete" without why; the reason is only in its export dialog.
- A redirect during a load is only a failed page; the panel doesn't say "another address".
- A job's report lists some of its settings, not all.
- Nothing is shown about space before a load when the store gives no product count.
- Chrome remembers a page's first 250 files. The app section doesn't say so.
- The gallery says "Preview not available"; the list shows an empty box.

## 6. In the extension, but not in the SRS

- **Importing over existing products:** the CSV says draft and not published, so ticking "Overwrite" could take
  live products offline. The dialog warns about emptied fields and says products arrive as drafts, but doesn't
  put the two together. What Shopify really does there hasn't been tried.
- Only the newest load can be browsed or exported, so a load with gaps hides a complete older one.
- Images that redirect are never followed; Chrome can save them if the user says so.
- A backup over 4 GB is refused as "not a backup".
- Finished jobs leave the list after 24 hours.
