# Changelog

What changed in each version of Store Scan. The newest is first.

Each version that was given to anyone has the SHA-256 of its ZIP. `npm run package` refuses to make
another file under the same version. A version that upgrades the database says: **No going back to an
older version without a history export.**

## 0.0.1

Not released yet: the version the team tries out while Store Scan is being built.

- **Permissions:** `activeTab`, `scripting`, `sidePanel`, `contextMenus`, `storage`,
  `unlimitedStorage`, `downloads`, `offscreen`; and, one site at a time when a job needs it,
  access to that site.
- **Database:** version 1, the first.
