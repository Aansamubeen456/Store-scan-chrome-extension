# M2 acceptance check

**Result: not run yet.** Written 2026-12-22. When it has passed, it covers F5's, F6's and F8's
acceptance items; the "Covers:" line that says so to `npm run check:trace` is added then, not
before.

**What M2 needs** (SRS B13, R248): the Shopify CSV passes the upload tool's validator — the copy
inside Store Scan and the tool's own `validate` command — and re-imports on a development store we
own; the analysis CSV and JSON pass read-back tests.

**Why by hand:** only Shopify can say what its import does with our file, and only a person can
sign in to the development store's admin.

## What is proved already

Run on 2026-12-23 against made-up stores: 402 unit, 223 browser and 72 end-to-end tests.

| Acceptance item | Proof |
| --- | --- |
| F5: "N of N", or exactly what failed and why | Tests; five live stores (`m2-catalog-live.md`), two through the fallbacks (`m2-fallback-live.md`) |
| F5: never a currency that wasn't confirmed; a password or challenge page is never "0 products" | Tests |
| F6: a collection's count is what was loaded, with the store's own count beside it | Tests; two live stores (`m2-collections-live.md`) |
| F6: no "Collection" column unless a rule was chosen | Tests |
| F7 | Tests (tagged `F7-acceptance`) |
| F8: no export of incomplete data without "Export anyway"; the report lists every warning shown | Tests |
| F8: the analysis CSV and JSON read back | Tests |
| F8: the Shopify CSV passes the copied validator | Tests, and in the extension before every save |
| F8: it passes the upload tool's own command | **Step 9** |
| F8: it re-imports with the same titles, handles, options, variants, prices and pictures | **Steps 10–15** |

## Before you start

- **The source store is Shopify's own Dawn demo**, `https://theme-dawn-demo.myshopify.com` (MATRIX
  row 1; about 32 products and 14 collections). Our development store can't be the source: it is
  password-protected, so Store Scan rightly won't scan it (SRS R248, R317).
- **The target is our development store**, `aansa-dev`. Never import this file into a store that sells.
- **Requests to the Dawn store:** about 20 — its details, currency, product list and collection
  list, one page for each collection, and one `.js` for each of the three products chosen — plus
  the pictures Store Scan shows.
- **Build, Chrome, profile and load:** as in `docs/qa/m1-side-panel.md` ("Before you start"). If
  Store Scan is loaded already, build, then press the reload arrow on its card.
- **Don't open the CSVs in Excel and save them.** Excel changes long numbers and can separate
  pictures from their products.
- **Record only** pass or fail and Store Scan's or Shopify's own words. Copy nothing else of a
  store into this file.

## Steps

**In the development store's admin**

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| 1 | **Products → Export → All products → Plain CSV file.** Keep the file: it is your backup. | Shopify downloads or emails it. | Not run |
| 2 | Open **Products → Collections** and note the names there. | You can tell later which ones the import made. | Not run |

**In Store Scan, on the Dawn store**

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| 3 | Open the Dawn store, click the Store Scan icon, open the "Products" tab, then "Load all products". | "N of N", "Complete: every page was read." and a confirmed currency. | Not run |
| 4 | In the "Collections" tab, choose "Read which products each collection holds". **While it runs, close the side panel** with Chrome's own button, then click the icon again. Press "Resume". | The job says "Paused" and "The panel was closed." as soon as the panel is back. After Resume: "Finished", and every collection's products were read. If it finished before you could close the panel, run it again. | Not run |
| 5 | Back in the "Products" tab, sort by "Most variants" and tick three products: **one with several variants, one with a single variant, and one with more pictures than variants.** | "3 products selected." | Not run |
| 6 | Choose "Add barcodes and weights to the 3 selected products". | It says 3 requests first, and finishes. | Not run |
| 7 | "Export…" → "Selected products (3)" → "Shopify import CSV". Set older names, Draft, and "Most specific" for the collection. Type the development store's currency. Read the notes, then "Export". | The notes name the collection rule and compare the two currencies. The job ends "Finished" with two saved files. If it says "The import check found…", copy its words into the Record and choose other products. | Not run |
| 8 | Open the report in `Downloads\StoreScan\theme-dawn-demo.myshopify.com\`. | 3 products written, "No errors found.", every note the dialog showed, and "Collection of each product" with the names used. | Not run |

**The upload tool's own check**

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| 9 | In PowerShell, run the first command below with the CSV from step 7. | "3 product(s)… 0 error(s)". | Not run |

```powershell
npm --prefix "D:\Personal projects\shopify-upload-tool" run cli -- validate "PATH-TO-STORE-SCAN.csv"
```

**The import, in the development store's admin**

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| 10 | Search Products for each of the three titles. | None is there. If one is, go back to step 5 and choose another: step 18 deletes these products. | Not run |
| 11 | **Products → Import → Add file**, the CSV from step 7. Untick "Publish new products to all sales channels". **Leave "Overwrite products with matching handles" unticked.** Continue, read Shopify's summary, then import. | Three products, no error. Shopify emails when it is done. | Not run |
| 12 | Open the three products. | Each is a draft. Its pictures are there, and each variant shows the picture it shows on the Dawn store. | Not run |
| 13 | Look at each product's collections. | The one the report names (step 8), or none if the report says so. A collection the import made has no conditions. | Not run |
| 14 | In Products, tick the three, then **Export → Selected products → Plain CSV file.** | A file with these three products. | Not run |
| 15 | In PowerShell, in this project's folder, run the second command below: Store Scan's CSV first, Shopify's second. | "PASS: handles, titles, options, variants, prices and pictures are the same." Copy any "Also different" lines' column names into the Record: they don't fail the check, but show what an import changes. | Not run |

```powershell
npm run compare:import -- "PATH-TO-STORE-SCAN.csv" "PATH-TO-SHOPIFY-EXPORT.csv"
```

**Optional: what overwriting does** (SRS R300, R313: read on Shopify's page, never tried)

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| 16 | Make a collection "Store Scan test" without conditions. Put one imported product that has a collection in it, and give that product's variant a cost of 1. | The product is in two collections. | Not run |
| 17 | Import the same CSV again, this time **with "Overwrite products with matching handles" ticked.** Only these three products are in the file, so nothing else changes. | The product is out of "Store Scan test" but still in the file's collection, and its cost is empty. That is what the dialog warns of. | Not run |

**Clean up**

| # | Do | Expect | Result |
| --- | --- | --- | --- |
| 18 | Delete the three products, "Store Scan test", and only those collections that weren't on step 2's list. Delete the Dawn store's CSVs; keep your backup. | The development store is as it was. | Not run |

## What the comparison can't see

- Whether a picture is the right one: Shopify gives pictures new addresses, so it compares how many
  there are, the alt text of each, and which of them a variant shows (first, second…). Step 12 is
  for the eye.
- Collections: Shopify never exports them. Step 13 is for the eye.
- Costs, SEO, category and tax code: Store Scan's file leaves them blank (DESIGN D79).

## Also due before M2 is signed off

| What | Where | Who |
| --- | --- | --- |
| The keyboard-only check, 27 steps | `docs/qa/keyboard.md` | By hand |
| Excel set to German or French: is `64.80` misread when the separator is a semicolon? | DESIGN §8.4, §17 (D48) | By hand, needs Excel |
| **D57** (site access is taken back only when no job needs it) has no test, because nothing in M2 asks for lasting access: that starts with M4's image downloads. Move it to M4, with its §17 check on granting access in a test | `docs/trace-milestones.json` | Your decision |

**Settled on 2026-12-22:** speed and memory with 25,000 products, every goal met (`docs/perf.md`); what
Chrome reports as the storage limit, how Vitest merges coverage, and whether a test profile keeps its
data when the build is swapped (DESIGN V325–V327).

**Settled on 2026-12-23:** the 80 % test coverage the design asks for, now enforced by
`npm run test:coverage` (DESIGN §13.1, V329).

## Signing M2 off

When steps 1–15 pass and the list above is settled: write the results here, add the line
`Covers:` with `[F5-acceptance] [F6-acceptance] [F8-acceptance]` at the top, set `"reached": "M2"` in
`docs/trace-milestones.json`, and run `npm run check:trace`. It fails if any M2 item has no proof.

## Record

- Date:
- Chrome version:
- Build (commit, clean tree or not):
- Shapes of the three products (variants / pictures, no names):
- Import check's or Shopify's words, if any:
- Columns under "Also different":
- Steps that failed:
