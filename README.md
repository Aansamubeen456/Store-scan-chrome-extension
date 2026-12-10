# Store Scan

A private, local-first Chrome extension for our team. It turns any Shopify store into clean,
re-importable data (products, collections, theme, apps) and saves images or screenshots from any
website.

**Status: requirements signed off (SRS v1.0, 2026-12-10; v1.1 adds the agreed design choices).
Technical design drafted in [docs/DESIGN.md](docs/DESIGN.md) (v0.1, in review). Next: the
test-store matrix and the M0.5 spikes. There is no code yet.**

## How we are building it

1. **Requirements first.** [docs/SRS.md](docs/SRS.md) describes every flow: what triggers it, the
   steps, the edge cases, the fallback when something breaks, and how we know it works.
2. **One flow at a time.** Each flow (F0 to F15) is reviewed and agreed in order. When a later
   flow shows a problem in an earlier one, we go back, fix it, and record the change in the
   Revision Log (SRS §B12).
3. **Spikes before code.** Questions that only a real test can answer are listed as milestone
   M0.5 and answered with small throwaway tests.
4. **Code after sign-off.** Then `docs/DESIGN.md`, the test-store matrix, and milestone M1.

## Ground rules (from the SRS)

- Never invent data. Unknown values stay blank.
- Never export silently incomplete data. Every job ends with a completeness report.
- Nothing leaves the browser: no telemetry, no store URLs sent anywhere.
- Polite to stores: low concurrency, honour rate limits, stop when a store says stop.
- No bypassing passwords, logins, CAPTCHAs or bot protection.

## Related project

`D:\Personal projects\shopify-upload-tool` validates and imports the Shopify CSVs this extension
exports. Both tools share the same CSV column catalog.
