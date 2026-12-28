// The short live check (docs/DESIGN.md §13.7, D59), tried on the made-up stores: that its script runs
// in a store's page, apart from the store's own code. The live run itself is by hand, never here.
import { expect } from '@playwright/test';
import { checkOpenPage, smokeScript } from '../live/smoke/run';
import { openTab, SHOP, test } from './page-fixture';

const HIDDEN = 'hidden.test';

test('[D59] the live check reads a store from its page, and the store’s own code can’t change it', async ({
  context,
  server,
}) => {
  const script = await smokeScript();
  const from = server.seen.length;
  await context.addCookies([{ name: 'visit', value: '1', domain: SHOP, path: '/' }]);

  const shop = await openTab(context, server.url(SHOP, '/'));
  // As an app's script may do: every request of the page's goes through it.
  await shop.evaluate(() => {
    window.fetch = () => Promise.reject(new Error('the store’s own fetch'));
    JSON.parse = () => ({ products: [] });
  });
  const first = await checkOpenPage(
    shop,
    script,
    ['page', 'meta', 'cart', 'products', 'product-js', 'best-selling'],
    { pauseMs: 100 },
  );
  expect(first.findings.map(({ reader, result }) => `${reader} ${result}`)).toEqual([
    'page ok',
    'meta ok',
    'cart ok',
    'products ok',
    'product-js ok',
    'best-selling ok',
  ]);
  expect(first.requests).toBe(5);
  expect(await shop.evaluate(() => 'storeScanSmoke' in window)).toBe(false);

  // The first is the page itself, opened as a shopper would; the check's own carry nothing.
  const [opened, ...asked] = server.seen.slice(from);
  expect(opened).toMatchObject({ path: '/', cookie: 'visit=1' });
  const ours = asked.filter(({ path }) => !path.startsWith('/cdn/'));
  expect(ours).toHaveLength(5);
  for (const { host, cookie, referer } of ours) {
    expect({ host, cookie, referer }).toEqual({
      host: SHOP,
      cookie: undefined,
      referer: undefined,
    });
  }

  const hidden = await openTab(context, server.url(HIDDEN, '/'));
  const second = await checkOpenPage(
    hidden,
    script,
    ['products', 'storefront-api', 'sitemap', 'product-sitemap'],
    { pauseMs: 100 },
  );
  expect(second.findings).toMatchObject([
    // This store reports products and lists none (R204).
    { reader: 'products', result: 'failed', why: 'the answer lists nothing' },
    { reader: 'storefront-api', result: 'ok' },
    { reader: 'sitemap', result: 'ok' },
    { reader: 'product-sitemap', result: 'ok' },
  ]);
});
