// The short live check before a release (docs/DESIGN.md §13.7, D59): `npm run smoke:live`, by hand only,
// never in CI and never on a schedule. It opens one page of each store below in a visible window and
// has our own readers ask that store for at most five things, one at a time. Nothing read is saved or
// printed: only pass or fail, per reader and store.
//
// `LIVE_SITES=host,host`: only these stores.
import { chromium, expect, test } from '@playwright/test';
import { checkOpenPage, smokeScript } from './smoke/run';
import { linesOf, problemsOf, STORES, unread, type StoreRun } from './smoke/stores';

const ONLY = (process.env.LIVE_SITES ?? '').split(',').filter(Boolean);
const CHOSEN =
  ONLY.length === 0 ? STORES : STORES.filter(({ url }) => ONLY.includes(new URL(url).host));

const PAUSE_MS = 4_000;
const say = (line: string): void => void process.stdout.write(`${line}\n`);

test('[D59] every reader still finds what it needs on live stores', async () => {
  test.setTimeout(CHOSEN.length * 90_000);
  expect(CHOSEN.length, 'LIVE_SITES names none of the stores of this check').toBeGreaterThan(0);
  const script = await smokeScript();
  const browser = await chromium.launch({ channel: 'chromium', headless: false });
  const runs: StoreRun[] = [];
  try {
    for (const { url, readers } of CHOSEN) {
      const { host } = new URL(url);
      const context = await browser.newContext();
      const page = await context.newPage();
      say(`\n${host}`);
      let findings;
      let requests = 0;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await page.waitForTimeout(PAUSE_MS);
        ({ findings, requests } = await checkOpenPage(page, script, readers, {
          pauseMs: PAUSE_MS,
        }));
      } catch {
        findings = unread(readers, 'the page didn’t open, or went elsewhere meanwhile');
      }
      await context.close();
      runs.push({ host, readers, findings });
      for (const line of linesOf({ findings })) say(line);
      say(`  requests: ${requests}`);
    }
  } finally {
    // Before the verdict: a failed test would otherwise keep a picture of the page it had open.
    await browser.close();
  }
  if (ONLY.length > 0) say('\nOnly some stores were asked: a release needs all of them.');
  expect(problemsOf(runs)).toEqual([]);
});
