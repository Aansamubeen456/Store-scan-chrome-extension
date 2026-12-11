# Decisions with nothing to test

`npm run check:trace` (DESIGN §13.11, D58) needs a tag for every agreed decision, except those
listed here, each with its reason. Which milestone builds each of the others is in
`docs/trace-milestones.json`.

- **D2** — a choice of build tool (Vite, hand-written manifest); the build itself is the check.
- **D3** — a choice of UI library (React, TanStack Virtual); nothing to test on its own.
- **D4** — a choice of IndexedDB wrapper (`idb`); the database tests cover what it does.
- **D10** — a choice of test tools (Vitest, Playwright); every test is the check.
- **D15** — a way of writing converters (by hand, no schema library); their tests cover them.
- **D16** — a way of holding UI state (React state, small stores); nothing to test on its own.
- **D17** — a way of writing styles (plain CSS, custom properties); the accessibility checks cover contrast.
- **D23** — a choice of test tools (Vitest browser mode, Chrome's net-log); the tests using them are the check.
- **D27** — the `app` layer; ESLint's import rules enforce it on every run (`npm run lint`).
- **D28** — document-only code in `panel/dom`; the worker TypeScript project refuses DOM APIs elsewhere (`npm run typecheck`).
- **D29** — four TypeScript projects; `npm run typecheck` is the check.
