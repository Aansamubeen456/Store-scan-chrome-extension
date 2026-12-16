# Keyboard-only check

**Result: not run yet.** Started in M2 slice E1 with the product list (SRS F7). Each flow adds its
steps here as it is built; M1's views are still to be added (DESIGN §13.9, V277).

**Why by hand:** axe (`tests/e2e/accessibility.spec.ts`) finds missing names, contrast and
structure problems, but it can't tell whether every task can be done with the keyboard alone,
whether focus can always be seen, or what a screen reader says (SRS B8).

## Before you start

- **Time:** about 10 minutes.
- **Requests:** Store Scan asks the Dawn demo store for `/meta.json` on the click, then `/cart.js`
  and one `products.json` page for the load: about 3 requests in all.
- **Build, Chrome, profile and load:** as in `docs/qa/m1-side-panel.md` (Before you start).
- **Mouse:** use it only for step 1's click on the icon. After that, keyboard only.
- **Record only** pass or fail and what Store Scan showed in its own words. Copy nothing from a
  store's pages.

## Steps: product list (F7)

| #   | Do                                                                                                                                  | Expect                                                                                                                                                    | Result  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1   | Open `https://theme-dawn-demo.myshopify.com`, click the Store Scan icon, then press **Tab** until "Load all products" has focus and press **Enter**. | Focus can be seen on every control on the way. The load finishes and "Browse products" appears.                                                          | Not run |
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

## Record

- Date:
- Chrome version:
- Build (commit, clean tree or not):
- Steps that failed:
- Notes:

## What this check can't show

- "Focus can be seen" is judged by eye against the panel's own colours, not measured.
- One small store: the 25,000-product case is timed in DESIGN §13.8, not here.
