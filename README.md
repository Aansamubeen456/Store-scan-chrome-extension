# Store Scan's app list

The list of Shopify apps and themes that the Chrome extension Store Scan recognises. Store Scan reads
it from here, at most once a week, and only for people who allowed app-list updates.

- `version.json`: which version is published.
- `fingerprints.json`: the list, signed. Store Scan refuses it if the signature doesn't fit.
- `CHANGELOG.md`: what changed in each version.
