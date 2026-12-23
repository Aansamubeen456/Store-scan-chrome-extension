# App list, version 3: where each entry comes from — 2026-12-23

Covers: [F4], [F15]

Version 3 adds 51 entries to version 2's 18, and a second address to two of those. They were not
picked by popularity: they are the apps and services the live check met as "Unrecognised"
(`docs/qa/m3-apps-live.md`), as far as each could be confirmed. No store was visited for this.

## How an entry was confirmed

- **Name, maker and link:** read from the app's Shopify App Store page that day. Two apps are no
  longer listed there (Tolstoy, Rise): name and maker come from the page that says so, and there is
  no link. Taggstar and the services under "Tracking" without a link have no App Store page of that
  name; theirs come from the maker's own site. Taggstar belongs to Syndigo since March 2026, and its site leads there.
- **Address:** one of the four sources below. In all four a live store had loaded a file from that
  host or extension.

| Source of the address | Entries |
|---|---|
| **The maker's documentation shows it** | Afterpay.js, Ahrefs Web Analytics, AppLovin, ChatGPT Ads Measurement Pixel, Contentsquare, DigitalGenius, Google Ads, Intercom, Microsoft Advertising UET tag, Nosto, OneTrust, Salesfire, Snap Pixel, Spotify Pixel; Yotpo's second address |
| **The maker's own script file answers there** (read as text, never run) | accessiBe, Aimtell, Foursixty, Happy Returns, Junip, Noibu, Reddit Pixel, Signifyd, StackAdapt, Tolstoy, Trustpilot, X Pixel |
| **The maker's own domain**, seen on a store | Amp Back in Stock, Black Crow, Forter, Global-e, Intelligems, Kaktus, Klarna Web SDK, Minmaxify, Osano, Pepperjam, REVIEWS.io, Rise, Route, Taggstar, Venn Apps; Pinterest's second address |
| **The app's own extension**, whose handle is the app's name | Amp Back in Stock, Delivery Timer, Essent Preorder (its former name, "Essential Preorder & Presale"), groupmate, Intercom, Navidium, OneTrust, Planet Discounts, REVIEWS.io, Rivo, SE Wishlist Engine, Tapcart |

Three addresses are on hosts many share, so the entry holds only the app's own folder there:
Klarna's messaging (a storage folder named after Klarna's Shopify messaging), Swish (the npm packages
of `@appmate`, its former name) and Happy Returns (the npm packages of `@happyreturns`). Delivery
Timer's second address is on Heroku; the file there names the app.

**Names in the page** (`globals`) are in the list only where the maker's documentation or its own
script file shows them. Klarna's `klarna-placement` element is left out: its documentation refuses
automated reading, so it was seen only as a quotation.

**Libraries are named as libraries.** Afterpay.js and the Klarna Web SDK can be put into a theme by
hand, without the Shopify app of a similar name, so the panel doesn't claim that app.

## Checked

- Each new address names its own app and nothing else (`tests/unit/apps.test.ts`).
- Files from a shared host outside those folders, and an extension with a similar handle, name none.
- The names recorded on the six stores, matched again offline: with version 2, 114 were
  "Unrecognised"; with version 3, 27. Where the recording kept only a host, the host was compared.
- **Not checked:** version 3 on a live store.

## Left out

- **No owner confirmed:** `9gtb.com`, `auspost-collect-app.com`, `trendii.com`, `roeyecdn.com`,
  `goaudience.com`, two CloudFront hosts, the extensions `profit-peak` and `pa-discoveryos-extension`,
  and extensions that show no name.
- **Not looked up yet:** Rakuten's tag, `nosto.stackla.com`.
- **Not an app:** jQuery and other libraries on public hosts, Google and TikTok sign-in or embeds.
- **Still waiting for a source or a store that shows them** (R322): Shopify Inbox, Privy, PageFly.
