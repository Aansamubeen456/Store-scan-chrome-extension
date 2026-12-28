# Store Scan

A private, local-first Chrome extension. It turns any Shopify store into clean data that can be
imported again, and saves images and screenshots from any website. Everything stays in your browser.

**Status:** being built, for our own team first. Not released yet, and not in the Chrome Web Store.

## What it does

- **Store profile:** the store's details, theme and apps, each with what it was recognised by.
- **Products and collections:** all of them, with filters, statistics and the store's best-selling order.
- **Exports:** a CSV that Shopify imports, a spreadsheet CSV, JSON and collection lists.
- **Images:** a whole catalog's or a page's, converted and resized if you like, as a ZIP or single files.
- **Screenshots:** what is shown, the whole page, one part or an area.
- **History:** what changed between two visits or two loads, with backup and import.

## Ground rules

- It never invents data. What a store doesn't say stays blank.
- It never leaves something out silently. Every job ends with a report.
- It sends nothing about you or the stores you open to anyone
  ([privacy policy](docs/store/privacy-policy.md)).
- It is polite to stores: few requests at once, and it stops when a store says stop.
- It doesn't get around passwords, logins, CAPTCHAs or bot protection.
- Product texts and photos are the store owner's. Use it for research, or for stores you own or have
  permission to copy.

Store Scan isn't made by or connected with Shopify.

## Installing

[docs/install.md](docs/install.md)

## Working on it

Node 22 and npm. Then, in this folder:

```powershell
npm ci
```

```powershell
npx playwright install chromium
```

| Command                                               | What it does                                                                              |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `npm run dev`                                         | Builds into `dist/` and again after each change. Load `dist/` in Chrome, and press Reload |
| `npm test`                                            | Unit tests, and that every rule has a test                                                |
| `npm run test:browser`                                | Tests of single parts in Chromium                                                         |
| `npm run e2e`                                         | Tests of the whole extension                                                              |
| `npm run typecheck`, `npm run lint`, `npm run format` | Types, code rules, formatting                                                             |
| `npm run package`                                     | A release ZIP, in `release/` ([how to make a release](docs/qa/release.md))                |

A build empties its folder, which breaks a panel that is open from it. To keep a copy in use while you
build or test, send the build somewhere else with `STORESCAN_DIST=<folder>`.

## Where things are written down

| Document                                       | What is in it                                   |
| ---------------------------------------------- | ----------------------------------------------- |
| [docs/SRS.md](docs/SRS.md)                     | What Store Scan does and the rules it keeps     |
| [docs/DESIGN.md](docs/DESIGN.md)               | How it is built, and why                        |
| [docs/app-list.md](docs/app-list.md)           | Publishing a newer list of apps and themes      |
| [docs/store/listing.md](docs/store/listing.md) | The texts and pictures for the Chrome Web Store |
| [docs/qa](docs/qa)                             | Checks by hand, and what the live checks found  |
| [CHANGELOG.md](CHANGELOG.md)                   | What changed in each version                    |
