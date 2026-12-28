# Speed and memory

What SRS B8's goals look like in practice, measured at each milestone (DESIGN §13.8). They are
goals, not promises: a miss is written here and discussed, and doesn't fail a build.

**How to repeat it:** `npm run perf`, with nothing else running. It takes about 1¼ minutes, reaches
no real store, and writes its figures to `test-results/perf-<time>.json`. `PERF_SCALE=2` doubles each
product's variants and text.

## M2 — 2026-12-22: every goal met

| Goal (B8) | Measured, three runs | Met |
| --- | --- | --- |
| Profile within 2 s of connecting | 166–319 ms from the first click, which also opens the panel; 15–76 ms on later tabs | Yes |
| Every input within 100 ms with 25,000 products | 7–90 ms until the list shows the answer | Yes |
| Panel memory within 300 MB with 25,000 products | JavaScript heap 30 MB, 125 MB at its highest while loading; the panel's whole process 102–117 MB | Yes |

- **Machine:** Intel Core i7-8700 (12 threads), 16 GB, Windows 11; Playwright's Chromium 159.
- **What ran:** Chrome's real side panel, on screen and drawn at 60 frames a second.
- **The store:** 25,000 made-up products with 214,881 variants, 155 MB of `products.json` in 100
  pages, and 200 collections of 250. Its products have 8.6 variants each on average. The two real
  exports we have (89 and 100 products) have 1.4, so this is a heavy store.

### Inputs

From the event to the frame that shows the answer. One figure per run; for repeated inputs, the
middle one.

| Input | ms |
| --- | --- |
| Search, a letter typed or erased | 20–31 (slowest single letter 43) |
| Sort by title | 75–79 |
| The eight other sorts | 26–58 |
| Filter by collection, vendor, type, tag or sale | 14–33 |
| Clear the filters | 29–51 |
| Select all 25,000 | 26–62 |
| Open the export dialog | 26–37 |
| Open a product | 57–74 |
| **Back from a product to the list** | **84–90** |
| Scrolling | 17 between frames, never longer: 60 a second |

### Work on the panel's main thread

| | Time | Tasks over 100 ms | Longest |
| --- | --- | --- | --- |
| Loading 25,000 products | 17.3–18.5 s | none | 79–94 ms |
| Reading 200 collections' products | — | none | 67–80 ms |
| Listing the saved 25,000 again after reopening the panel | 4.3–5.2 s | one in two of three runs | 78–105 ms |

### Twice the weight, one run

408,684 variants, 252 MB. Memory hardly moves (heap 37 MB, process 121 MB). Loading had one task over
100 ms (101 ms), listing the saved products two (longest 161 ms), and **going back to the list took
147 ms**. Everything else stayed within 100 ms.

### What follows

1. **Reading pages stays on the main thread** (DESIGN §6.5). A live store's load once blocked for up
   to 122 ms (V232), with the panel in a background tab; moving the work to a worker was to be decided
   here. No load of the normal store went over 100 ms, so it isn't needed now. The margin is thin.
2. **Two places are close to the limit:** going back from a product to the list, and listing a large
   store again after reopening the panel. A slower PC, or a heavier store, would go over.

### What this can't show

- One PC, and not a slow one. Playwright's Chromium, not branded Chrome.
- The server is on the same machine, so the times are Store Scan's own: a real store adds its
  answers' travel time, and our polite pace.
- Chrome's Task Manager wasn't read. The process figure is Windows' private memory of the largest page
  process, which should be the extension's.

## After the new look (2026-12-28, DESIGN §12.5)

The same script, twice, with the store's tabs. Loading took 17.5 s both times, no input took 100 ms or more
(the slowest: back to the list, 71–90 ms; sorting by title, 79–84 ms), and no task ran over 100 ms.
Scrolling stayed at 18 ms between frames. In the first run one gap was 439 ms long; in the second none was
over 19 ms, and three more passes on their own had one of 71 ms and no long task. What the computer did
then isn't known.
