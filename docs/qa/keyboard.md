# Keyboard-only check

**Result: not run yet.** Started in M2 slice E1 with the product list (SRS F7). Each flow adds its
steps here as it is built; M1's views are still to be added (DESIGN §13.9, V277).

**Why by hand:** axe (`tests/e2e/accessibility.spec.ts`) finds missing names, contrast and
structure problems, but it can't tell whether every task can be done with the keyboard alone,
whether focus can always be seen, or what a screen reader says (SRS B8).

## Before you start

- **Time:** about 15 minutes.
- **Requests:** Store Scan asks the Dawn demo store for `/meta.json` on the click, then `/cart.js`
  and one `products.json` page for the load, then the pictures of the rows on screen and of the
  products you open; step 15 asks for the collection list and one page per collection (the panel
  says how many first); step 17 asks for one `.js` per selected product (two). A few dozen
  requests in all.
- **Build, Chrome, profile and load:** as in `docs/qa/m1-side-panel.md` (Before you start).
- **The right icon:** Store Scan's is orange, with a small white shop inside four corners. It opens a
  panel at the side of the window. A small window hanging from the toolbar is another extension.
- **Mouse:** use it only for step 1's click on the icon. After that, keyboard only.
- **Record only** pass or fail and what Store Scan showed in its own words. Copy nothing from a
  store's pages.

## Steps: product list (F7)

| #   | Do                                                                                                                                  | Expect                                                                                                                                                    | Result  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1   | Open `https://theme-dawn-demo.myshopify.com`, click the Store Scan icon, then press **Tab** until the "Overview" tab has focus. Press the **right arrow** for "Products", then **Tab** to "Load all products" and press **Enter**. | Focus can be seen on every control on the way: a thick ring with a gap, black (white in dark mode). The arrow opens the Products section at once. The load finishes and "Browse products" appears.                                                          | Not run |
| 2   | **Tab** to "Search products" and type one word of a title in the list.                                                              | The "N of M products shown." line changes as you type; focus stays in the box.                                                                           | Not run |
| 3   | **Tab** to "Sort" and change it with the arrow keys.                                                                                | The list's order changes.                                                                                                                                 | Not run |
| 4   | **Tab** to "Filters" and press **Enter**. **Tab** through every filter; tick "On sale" with **Space**.                              | The filters unfold. Each control shows focus; "Filters (1 on)" and a smaller count.                                                                       | Not run |
| 5   | **Tab** to "Clear filters" and press **Enter**.                                                                                     | Every product is shown again.                                                                                                                             | Not run |
| 6   | **Tab** into the list to the first product's tick box and press **Space**.                                                          | "1 product selected."                                                                                                                                     | Not run |
| 7   | Keep pressing **Tab** past the rows on screen.                                                                                      | The list scrolls so the focused row can always be seen; focus never disappears.                                                                           | Not run |
| 8   | **Shift+Tab** back to a product's name and press **Enter**.                                                                         | Its details open with focus on "Back to the list".                                                                                                        | Not run |
| 9   | **Tab** to the description and use the arrow keys.                                                                                  | The description has focus (a visible ring) and scrolls when it is longer than its box.                                                                    | Not run |
| 10  | **Shift+Tab** to "Back to the list" and press **Enter**.                                                                            | The list as you left it (search, sort, selection), with focus on the name of the product you opened.                                                      | Not run |
| 11  | Optional, with a screen reader (Windows Narrator: **Ctrl+Win+Enter**): type in "Search products".                                   | The new "N of M products shown." is read out without moving focus.                                                                                       | Not run |
| 12  | Open a product with more than one picture (**Enter** on its name). **Tab** to the gallery.                                          | Pictures show, or "Preview not available"; a "Show all N images" button where there are more than 12, which shows the rest with **Enter**.              | Not run |
| 13  | **Tab** to "Formatted" and press **Space**.                                                                                         | The button reads as pressed; the description shows formatted in a box, with a note if an outside image was blocked.                                      | Not run |
| 14  | Press **Space** on "Formatted" again, then go back to the list.                                                                     | The plain-text description returns; the list as you left it.                                                                                            | Not run |
| 15  | **Shift+Tab** up to the tabs, press the **right arrow** for "Collections", then **Tab** to "Read which products each collection holds" and press **Enter**; continue if it asks first.                 | Progress is announced; the run ends with "Which products each collection holds" and its counts.                                                         | Not run |
| 16  | Go back to the "Products" tab with the **left arrow**. In the list's filters, **Tab** to "Collection" and pick one with the arrow keys; then **Tab** to "Sort" and pick "Collection order". | The count shrinks to that collection's loaded products; "Collection order" is offered only while a collection is chosen.                                | Not run |
| 17  | Clear the filters, tick two products with **Space**, then **Tab** on, below the list, to "Add barcodes and weights to the 2 selected products" and press **Enter**. | The text below it says 2 requests first. The run ends with "Barcodes and weights" under the latest load, and its counts. | Not run |
| 18  | Open one of the two products (**Enter** on its name).                                                                               | When its own data was read is shown above the variants; a Barcode column only if the store gave one.                                                    | Not run |
| 19  | Go back to the list. **Tab** to "Export…", above the list, and press **Enter**. | The dialog opens below the button; "Selected products (2)" is chosen. | Not run |
| 20  | **Tab** through it; change the products and the file with the arrow keys, and "Between columns" with a CSV chosen. | Every control shows focus. The separator is gone for JSON. | Not run |
| 21  | **Tab** to "Export" and press **Enter**. | Progress is announced; the job ends with two "Saved in your Downloads folder" lines, and both files are there. | Not run |
| 22  | In the dialog, choose "Shopify import CSV" with the arrow keys and **Tab** through what appears. | "Column names", "Status of the products", "Collection for each product" and "Target store currency" show focus; the notes below change with the status and the currency. | Not run |
| 23  | Type `usd` as the target currency, then **Tab** to "Export" and press **Enter**. | The box shows USD and a note compares it with the store's currency. The job ends with its files, or stops with "The import check found…". | Not run |
| 24  | If it stopped: **Tab** to "Save anyway" and press **Enter**. | The problems can be read before the button; then the files are saved. | Not run |
| 25  | In the "Collections" tab, **Tab** to "Export the collection list…" and press **Enter**. **Tab** through it and change the file with the arrow keys. | The dialog opens below the button. Every control shows focus; "Between columns" is gone for JSON. | Not run |
| 26  | **Tab** to "Export" and press **Enter**. | Progress is announced; the job is listed under Collections and ends with two "Saved in your Downloads folder" lines. | Not run |
| 27  | Back in the "Products" tab's export, with "Shopify import CSV" chosen, change "Collection for each product" with the arrow keys. | After step 15 a line says when the collections were read, and the notes below change. Before it, a line says what to do first and "Export" is off. | Not run |
| 28  | Open the "Apps" tab with the arrow keys. **Tab** through it to "Scan again" and press **Enter**. | Needs a build made after 2026-12-23. Links, each app's "Evidence" and "Unrecognised" (they open with **Enter**) and the button show focus; focus stays on the button; the count is read out, not every address. | Not run |
| 29  | At the top, **Tab** to "Settings" and press **Enter**; then **Tab** to "App list" and press **Enter**. | The same newer build. It opens and shows the list's version and date. Until an update address is set it says updates aren't set up; then the tick box and "Check now" show focus, and the result is read out. | Not run |
| 30  | On the tabs, press **End**, **Home** and the arrow keys. With a screen reader, listen to each. | A build with tabs (after 2026-12-28). Each key opens its section; focus stays on the tab. The reader says the tab's name, its place among six and its mark ("working", "paused", or a number), and doesn't read out the whole section. | Not run |
| 31  | In "Products", press **Enter** on "Load all products", go to "Overview" at once and wait. | The "Products" tab shows "…" while it loads and nothing after. Back in it, the load is finished. | Not run |
| 32  | Below "Latest load", **Tab** to "Check for missed products" and press **Enter**. If it names some, **Tab** to "Load the N missed products" and press **Enter**. | A build made after 2026-12-31. The button shows focus; the job is announced; the result is above the button, which then says "Check again". The panel doesn't jump to its top when a button goes. | Not run |

## Record

- Date:
- Chrome version:
- Build (commit, clean tree or not):
- Steps that failed:
- Notes:

## What this check can't show

- "Focus can be seen" is judged by eye against the panel's own colours, not measured.
- One small store: the 25,000-product case is timed in DESIGN §13.8, not here.
