# M1 side-panel check in branded Chrome

Covers: [F1-acceptance] [D12] [D22] [D30] [D35] [D69]

**Result: steps 1–15 pass, Chrome 157, 2026-12-14.** This was the last item of M1's acceptance
(DESIGN §13.10, first script; `docs/qa/m1-acceptance.md` covers the page states on live stores),
so M1 is reached (`docs/trace-milestones.json`, DESIGN V202).

**Why by hand:** the browser tests open the panel page as a tab and click the icon through the
DevTools protocol (`tests/e2e/page-fixture.ts`, §13.2). Only a person can show Chrome's real side
panel opening from the toolbar icon, the keyboard shortcut and the right-click menu, and one panel
per window.

## Before you start

- **Time:** about 12 minutes, plus 4 for the optional steps.
- **Requests:** Store Scan asks each Shopify site for `/meta.json` once per click, about 4 requests
  in all. example.com and the Chrome Web Store get none from it.
- **Build:** run `npm run build` and record the commit (`git rev-parse --short HEAD`) and whether
  the working tree was clean.
- **Chrome:** branded Google Chrome 142 or newer. Record the version from `chrome://version`.
- **Profile:** a new Chrome profile (profile menu → Add → Continue without an account): no other
  extensions, no sign-in, and the install behaves as a first install.
- **Load:** `chrome://extensions` → turn on Developer mode → Load unpacked → choose this project's
  `dist` folder. Pin the icon (puzzle-piece menu → pin Store Scan).
- **After a rebuild:** press the reload arrow on Store Scan's card in `chrome://extensions`. The
  service worker keeps the old code until then (`docs/spikes.md`, run 5).
- **Record only** pass or fail and what Store Scan showed in its own words. Copy nothing from a
  store's pages.

## Steps

| #   | Do                                                                                                                                                                         | Expect                                                                                                                                                                       | Result |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | Load the extension (Before you start).                                                                                                                                     | A local welcome tab opens. The card in `chrome://extensions` shows ID `kjkphjoblogmhmifkiocdfffjiajlhjf`.                                                                    | Pass   |
| 2   | Open `chrome://extensions/shortcuts`.                                                                                                                                      | Store Scan's "Activate the extension" shortcut is **Alt+Shift+S**. If it is blank, Chrome found a clash: note it and set it by hand.                                         | Pass   |
| 3   | Open `https://theme-dawn-demo.myshopify.com`. Once it has loaded, click the Store Scan icon.                                                                               | The side panel opens. Within about 2 s: "Shopify online store", every value names its source, and the theme shows "Theme Store theme: Dawn by Shopify".                      | Pass   |
| 4   | Click the icon again with the panel open.                                                                                                                                  | The panel **stays open** and shows the store again. It never closes on a click.                                                                                              | Pass   |
| 5   | Click a product in the same tab.                                                                                                                                           | Still "Shopify online store", with no click needed.                                                                                                                          | Pass   |
| 6   | In the same tab, go to `https://example.com`.                                                                                                                              | "Click the Store Scan icon to connect this page."                                                                                                                            | Pass   |
| 7   | Press **Alt+Shift+S**.                                                                                                                                                     | "Not a Shopify store", with the signals it checked.                                                                                                                          | Pass   |
| 8   | Open a new tab at `https://hydrogen.shop`. Right-click the page → **Scan with Store Scan**.                                                                                 | "Shopify store without Shopify’s online store pages (headless)".                                                                                                             | Pass   |
| 9   | Open `https://chromewebstore.google.com` in a new tab.                                                                                                                     | "This page can’t be scanned.", before and after a click on the icon.                                                                                                        | Pass   |
| 10  | Switch back to the Dawn tab (step 3).                                                                                                                                      | The panel follows the tab and shows the store, without a click.                                                                                                              | Pass   |
| 11  | Open `https://aansa-dev.myshopify.com` (our development store; it lands on `/password`) and click the icon.                                                                 | "This store is password-protected or login-only. Nothing to scan."                                                                                                           | Pass   |
| 12  | Close the panel with Chrome's own close button, then click the icon.                                                                                                       | The panel opens again, connected to this tab.                                                                                                                                | Pass   |
| 13  | Press **Ctrl+N** for a new window. Open `https://example.com` there and click the icon.                                                                                    | A second panel opens in that window only, showing "Not a Shopify store". Window 1's panel still shows its own tab.                                                           | Pass   |
| 14  | In window 1, switch to the Dawn tab and click the icon.                                                                                                                    | Only window 1's panel changes; window 2's panel stays as it was.                                                                                                             | Pass   |
| 15  | In window 2, close the panel. Open a new tab at `https://example.org` and do not click the icon. Open Store Scan from Chrome's own side-panel controls (its drop-down). | "Click the Store Scan icon to connect this page.", not an error. If this Chrome offers no such control, write "not possible here": that is not a failure.                    | Pass   |

## Optional

| #   | Do                                                                                                                                                                 | Expect                                                                                                                          | Result |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------ |
| A   | Open an incognito window (Ctrl+Shift+N).                                                                                                                           | No Store Scan icon there.                                                                                                       | Not reported |
| B   | Right-click inside the panel → Inspect → Network, then click the icon on the Dawn tab, on example.com and on the development store.                               | Exactly one `/meta.json` request for the Dawn click; none for example.com or the development store.                             | Not reported |
| C   | Reload the Dawn tab and click the icon at once, while it loads.                                                                                                    | "Waiting for page…", then the store, or "Click the Store Scan icon…", which a second click fixes (SRS R228).                    | Not reported |
| D   | Close Chrome with the panel open, then start it again.                                                                                                             | A restored panel shows "Click the Store Scan icon to connect this page." until the icon is clicked.                             | Not reported |

## Record

- Date: 2026-12-14
- Chrome version: 157 (the major version, as reported; the full version wasn't recorded)
- Build: the `dist` folder as last built, at 17:56, by `vite build` (the command `npm run build`
  runs). Its source is the same as in commits 04bb563 and e50b448: nothing under `src/`, `public/`
  or `data/`, nor the Vite configs, changed between them. The changes not yet committed at build
  time were tests and docs only.
- Steps that failed: none.
- Optional steps A–D: not reported.
- Notes: run by hand by the user, who reported "all pass".

## What this check can't show

- The 2 s goal and "only window 1's panel changes" are judged by eye; nothing is measured.
- Step 15's route depends on Chrome's own side-panel controls, which change between versions.
- It runs on one PC, in Pakistan, on one Chrome version. Store behaviour for other markets is
  covered by `docs/qa/m1-acceptance.md`.
