# M3 slice A: app detection on live stores — 2026-12-23

Covers: [F4]

**Result: no app of our list was missed.** On six matrix stores, 12 pages were compared with what
Chrome itself saw each page ask for: every file of an app we list was named by the panel. Real pages
also showed three faults that made-up ones hadn't; they are fixed and tested offline. **The fixes
haven't been run on a live store yet:** the user ended the live run before that.

## How it ran

- `npm run live:apps` (`tests/live/m3-apps.spec.ts`, DESIGN §13.7), by hand, from this PC in
  Pakistan; never in CI or on a schedule.
- The built extension in Playwright's Chromium, in a visible window, with a temporary profile deleted
  at the end. Each store got a real toolbar click on its home page, then one product page linked from
  it was opened. No cookie banner was accepted. One store at a time, 3 s apart.
- Stores: rows 1, 2b (two), 3, 3/4 and 7 of the matrix — five online stores and one headless.
- A second, shorter run (home pages only, for file paths) was stopped by the user: two stores of
  four finished. A third ended early: see "Not explained".
- Results are in `tests/live/results/` (git-ignored). Which store uses which app isn't copied here.

## Results of the first run

| What | Result |
|---|---|
| Apps shown, all pages together | 66, for 34 different store–app pairs |
| Apps whose files the page asked for and the panel didn't show | **0** |
| Apps shown without a file asked for | 1: a name in the page only, rightly "Low" |
| The extension's own requests | one `/meta.json` per store; a headless store's redirect wasn't followed (D20) |
| Console errors in the panel | 0 |
| "Too large to read in full" | never (up to 701 files a page) |

- **Confirmed on a live store (10 of the list's 18):** Google tag, Google Tag Manager, Klaviyo, Meta
  Pixel, Microsoft Clarity, Gorgias, Yotpo, Hotjar, Pinterest tag, and TikTok Pixel (its files; the
  entry was added afterwards).
- **Not seen on these stores, so still resting on their makers' pages alone:** Judge.me, Loox, Okendo,
  Omnisend, Recharge, Smile, Stamped, Tidio.
- Shopify's demo store showed no app and nothing unrecognised, as it should.

## Findings

1. **An extension's version can carry a hash** (`…-395-<64 hex digits>`): the handle was shown with
   it, and would never have matched an entry. Fixed.
2. **An app's other files were listed as "Unrecognised" beside the app itself** (its second host, its
   settings file). Their addresses are now in the entries of six apps. "Unrecognised" fell from 29
   to 24 and from 32 to 26 on the two stores with recorded paths; the rest really isn't in our list.
3. **TikTok's pixel** couldn't be confirmed from its maker's pages; three stores ask for files at
   `analytics.tiktok.com`, one of them seen under `/i18n/pixel/`. Added.
4. **Some apps load only on a product page:** on two stores Yotpo's files came only there. That is
   what F4's signal 7 (other pages) is for.
5. **Shopify's pixel sandbox** (signal 6) has these addresses, all under the store's own
   `/web-pixels@<hash>/`: `app/web-pixel-<id>@…` and `web-pixel-<id>@…/sandbox/worker.modern.js` for
   apps' pixels, `custom/web-pixel-<id>@<n>/sandbox/modern/<the page's path>` for ones the merchant
   wrote, and `web-pixel-shopify-app-pixel` / `web-pixel-shopify-custom-pixel` for Shopify's own, on
   every store. The ids don't name the app.
6. **Chrome's list of loaded files** (Resource Timing) stops at 250 unless a page raises it. The two
   stores measured held 500 and 813, and no script host was missing from the panel. Not measured on a
   store that leaves it at 250.

## Since then: list version 3

The apps these stores showed as "Unrecognised" were looked up the same day; 51 are now in the list
(`docs/qa/app-list-v3.md`). The recorded names, matched again offline, fall from 114 "Unrecognised" to
27 over the six stores. It hasn't been run on a live store.

## Since then: pixels and other pages (M3 slice C)

Findings 4 and 5 are built: the panel reads up to three other pages of the store when asked (SRS R338)
and lists pixel frames (SRS R337). Checked on test pages only. For the next live run: whether the page
itself shows Shopify's pixel frames, and whether the other pages answer without a redirect.

## Not explained

In the second run, on one store, the "Apps and services" section went away while the check waited for
the second look, and the check stopped there. The same store had passed on both pages minutes before.
A page that reloads itself isn't the cause: on a local page the section is back in about half a
second. To watch for in the next live run.
