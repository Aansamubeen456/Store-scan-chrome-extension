// The Storefront API version each release asks for (docs/DESIGN.md §6.3): one pinned stable
// version, reviewed at every release (§14.4). No guessing among several: each guess would be another
// request to a store that may be limiting us. Shopify's Dawn demo store answered tokenless queries as
// this version on 2026-12-15 (`X-Shopify-API-Version: 2026-10`).
export const STOREFRONT_API_VERSION = '2026-10';
