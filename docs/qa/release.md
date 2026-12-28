# Making a release

Covers: [D59] [D61] [D64]

Every step, in this order, for each version that is given to anyone (DESIGN §14.4). Nothing here
publishes by itself: steps 9 to 11 are yours.

**Not used yet.** Store Scan is still at 0.0.1, which isn't released.

## Before

1. **Commit everything.** `npm run package` says so when something isn't.
2. **Choose the version:** three plain numbers, higher than the last one. This writes it into
   `package.json` and the lock file, and nothing else:

   ```powershell
   npm version 1.0.0 --no-git-tag-version
   ```

3. **Write its section in `CHANGELOG.md`:** what is new, every change of permissions, and, if the database
   was upgraded, "No going back to an older version without a history export."

## Checks

4. **The checks on GitHub** ("Checks", §14.5) are green for that commit. The same by hand:

   | Command | What it checks |
   | --- | --- |
   | `npm run typecheck`, `npm run lint`, `npm run format:check` | The code |
   | `npm test`, `npm run test:coverage` | Parsers, exports, database, and that every rule has a test |
   | `npm run e2e` | The extension in Chromium, with the privacy test |
   | `npm run check:audit` | Known holes in the libraries that ship. High or critical: no release until that library is updated |

5. **The upgrade from the last release,** with its real ZIP. Not possible before the second release:

   ```powershell
   $env:STORESCAN_PREVIOUS = "release\1.0.0\store-scan-1.0.0.zip"
   ```

   ```powershell
   npx playwright test tests/e2e/upgrade.spec.ts
   ```

6. **Real stores** (§13.7), by hand, because Shopify can change its answers any day:

   ```powershell
   npm run smoke:live
   ```

   It opens four real stores in a window, one after the other, asks each for at most five things, and
   takes about two minutes. Every line should say "pass". A name and a number after it count values that
   were left blank. "weight-not-grams" is expected: that store weighs in part grams, pounds or ounces.
   Look into any other name before releasing. "FAIL" stops the release until that reader is mended.
   "not checked" means the store didn't answer; the run still passes if another store did. To ask one
   store again:

   ```powershell
   $env:LIVE_SITES = "kotn.com"
   ```

   Close that window afterwards, or the next run asks only that store too. If loading, collections or app
   detection changed since the last release, run its longer check as well: `npm run live:m1`,
   `live:catalog`, `live:fallback`, `live:collections` or `live:apps`. These build into `dist` first.
7. **By hand:** `keyboard.md`, `m1-side-panel.md` and `m2-acceptance.md`, for what changed since the last
   release. The Storefront API version in `src/core/shopify/versions.ts` is still supported by Shopify.

## The files

8. **Make them:**

   ```powershell
   npm run package
   ```

   It builds in an empty folder of its own, checks the result, and writes `release\<version>\`:

   | File | For |
   | --- | --- |
   | `store-scan-<version>.zip` | The team ([install.md](../install.md)) |
   | `store-scan-<version>-web-store.zip` | The Chrome Web Store ([listing.md](../store/listing.md)): the same files, without the manifest's `key` |
   | `maps\` | Us only, to read an error's place in the code |

## Giving it out

9. **Put the hash it prints into the version's section in `CHANGELOG.md`,** with the date, and commit that.
   From then on `npm run package` refuses to make other contents under this version.
10. **Tag that commit** `v<version>`, push it, and make a GitHub release with the team's ZIP.
11. **The Web Store:** upload the other ZIP, as [listing.md](../store/listing.md) says.
