// App detection in the real extension (SRS F4; docs/DESIGN.md §4.4, D80, D81): the built reader run
// in a store's page, each app with its evidence, a second look for apps that load late, the store's
// other pages (signal 7, D83), and no request to anyone but the store.
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import {
  clickIcon,
  heading,
  noteNames,
  openTab,
  savedFiles,
  SHOP,
  stored,
  test,
  unique,
  showSection,
} from './page-fixture';
import { isAppPage, STORES } from './server';

const WORDS = STRINGS.apps;

const section = (panel: Page) => panel.getByRole('region', { name: WORDS.heading });
/** The line of one app: its name, maker, category, confidence and evidence. */
const app = (panel: Page, name: string) =>
  section(panel).locator('.apps__app, .apps__unknown').filter({ hasText: name });

test('[F4] [D81] a store’s apps with their evidence, a late one at the second look, and nothing sent', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const asked: string[] = [];
  panel.on('request', (request) => {
    if (!request.url().startsWith('chrome-extension://')) asked.push(request.url());
  });
  const errors: Error[] = [];
  const url = unique(server.url(SHOP, '/apps.html'));
  const store = await openTab(context, url);
  store.on('pageerror', (error) => errors.push(error));
  await clickIcon(context, extensionId, url);
  await showSection(panel, 'apps');
  await expect(heading(panel, STRINGS.storeOnline)).toBeVisible();

  await expect(section(panel)).toContainText(WORDS.onlyStorefront);
  await expect(section(panel)).toContainText(WORDS.count(3, 0));
  const klaviyo = app(panel, 'Klaviyo');
  await expect(klaviyo).toContainText(WORDS.confidence.high);
  // Why we say so is one press away (DESIGN §12.5).
  const address = klaviyo.getByText('static.klaviyo.com/onsite/js/AbC123/klaviyo.js');
  await expect(address).toBeHidden();
  await klaviyo.getByText(WORDS.why(2)).press('Enter');
  await expect(address).toBeVisible();
  await expect(klaviyo).toContainText(
    `${WORDS.evidence.address}: static.klaviyo.com/onsite/js/AbC123/klaviyo.js`,
  );
  await expect(klaviyo).not.toContainText('company_id');
  await expect(klaviyo).toContainText(`${WORDS.evidence.global}: _klOnsite`);
  await expect(klaviyo.getByRole('link')).toHaveAttribute(
    'href',
    'https://apps.shopify.com/klaviyo-email-marketing',
  );
  await expect(app(panel, 'Loox')).toContainText(`${WORDS.confidence.medium} — ${WORDS.leftover}`);
  await expect(app(panel, 'Pinterest tag')).toContainText(WORDS.confidence.low);
  await expect(app(panel, 'Pinterest tag').getByRole('link')).toHaveCount(0);

  await section(panel).getByText(WORDS.unrecognised(3)).click();
  await expect(app(panel, 'new-app')).toContainText('/new-app-12/assets/new-app.js');
  await expect(app(panel, 'widgets.unknown-tool.test')).toBeVisible();
  const pixel = app(panel, 'web-pixel-111222');
  await expect(pixel).toContainText(WORDS.unrecognisedKind['app-pixel']);
  await expect(pixel).toContainText('/web-pixels@0a1b2c/app/web-pixel-111222@d4e5');
  await expect(section(panel)).toContainText(WORDS.pixelDetail);
  await expect(section(panel)).not.toContainText('web-pixel-shopify');
  const { violations } = await new AxeBuilder({ page: panel })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map(({ id, help }) => `${id}: ${help}`)).toEqual([]);

  // The app arrives between the two looks.
  await expect(section(panel)).toContainText(WORDS.secondLook);
  await store.evaluate(() => document.dispatchEvent(new Event('late-app')));
  await expect(app(panel, 'Tidio')).toContainText(WORDS.confidence.medium, { timeout: 15_000 });
  await expect(section(panel)).toContainText(WORDS.count(4, 0));
  await expect(section(panel)).not.toContainText(WORDS.secondLook);
  expect(errors).toEqual([]);
  expect(asked.map((address) => new URL(address).pathname)).toEqual(['/meta.json']);
});

test('[F4] [F4-acceptance] [D83] [R216] the store’s other pages: only on a press, without cookies, and asking nobody else', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const asked: string[] = [];
  panel.on('request', (request) => {
    if (!request.url().startsWith('chrome-extension://')) asked.push(request.url());
  });
  const host = STORES.apps;
  const pages = () => server.seen.filter((seen) => seen.host === host && isAppPage(seen.path));
  const url = unique(server.url(host, '/apps.html'));
  const store = await openTab(context, url);
  await store.evaluate(() => {
    document.cookie = 'cart=shopper-cart; path=/';
  });
  await clickIcon(context, extensionId, url);
  await showSection(panel, 'apps');

  // Nothing is asked for until the user does.
  await expect(section(panel)).toContainText(WORDS.count(3, 0));
  await expect(section(panel)).toContainText(WORDS.othersHint);
  expect(pages()).toEqual([]);
  await section(panel).getByRole('button', { name: WORDS.readOthers }).press('Enter');

  // An app that loads only on product pages, with where it was seen.
  const reviews = app(panel, 'Yotpo');
  const onProduct = WORDS.onOther(WORDS.otherPage.product);
  await expect(reviews).toContainText(WORDS.confidence.high);
  await expect(reviews).toContainText(`staticw2.yotpo.com/AbC123/widget.js — ${onProduct}`);
  await expect(app(panel, 'Klaviyo')).not.toContainText(onProduct);
  await expect(section(panel)).toContainText(WORDS.count(4, 2));
  await expect(section(panel)).toContainText(WORDS.otherRead(WORDS.otherPage.home, '/', ''));
  await expect(section(panel)).toContainText(
    WORDS.otherRead(WORDS.otherPage.product, '/products/tee', ''),
  );
  await expect(section(panel)).toContainText(
    WORDS.otherMissed(WORDS.otherPage.collection, WORDS.missed.redirected),
  );
  await expect(section(panel)).not.toContainText(WORDS.readingOthers);
  const again = section(panel).getByRole('button', { name: WORDS.readMissing });
  await expect(again).toBeFocused();
  await section(panel)
    .getByText(/^Unrecognised/)
    .click();
  await expect(app(panel, 'product-only.test')).toContainText(onProduct);

  const plain = { host, cookie: undefined, referer: undefined };
  const expected = ['/', '/products/tee', '/collections/shirts'];
  expect(pages()).toEqual(expected.map((path) => ({ ...plain, path })));

  // Another page of the store: what was read is there at once, and nothing is asked again.
  await store.goto(unique(server.url(host, '/store.html')));
  await expect(app(panel, 'Klaviyo')).toHaveCount(0);
  await expect(reviews).toBeVisible();
  await expect(section(panel)).toContainText(WORDS.count(1, 2));
  // "Scan again" reads the open page, which asks for nothing. Asking again asks only for the page
  // that wasn't read; without a link here, the one every online store has.
  await section(panel).getByRole('button', { name: WORDS.scanAgain }).click();
  await expect(section(panel)).not.toContainText(WORDS.lookingAgain);
  expect(pages()).toHaveLength(3);
  await again.click();
  await expect.poll(() => pages().length).toBe(4);
  expect(pages()[3]?.path).toBe('/collections/all');
  await expect(section(panel)).toContainText(
    WORDS.otherMissed(WORDS.otherPage.collection, WORDS.missed['not-there']),
  );

  // The catalog was never loaded, and no app-lookup server exists for us (F4 acceptance).
  expect(new Set(asked.map((address) => new URL(address).hostname))).toEqual(new Set([host]));
  const others = asked.map((address) => new URL(address).pathname).filter((p) => !isAppPage(p));
  expect(others).toEqual(['/meta.json']);
});

test('[F4] [F13] what a visit found goes into history with its profile, page by page', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.apps, '/apps.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await showSection(panel, 'apps');
  await expect(section(panel)).toContainText(WORDS.count(3, 0));
  const snapshots = () => stored(panel, 'snapshots', null);
  const open = {
    on: 'other',
    from: 'open',
    signals: {
      scriptTags: ['https://loox.io/widget/xyz/loox.js'],
      globals: ['_klOnsite', 'pintrk'],
    },
  };
  await expect.poll(snapshots).toMatchObject([
    {
      kind: 'profile',
      profile: { name: {} },
      apps: {
        apps: [
          { name: expect.stringContaining('Klaviyo'), confidence: 'high' },
          { leftover: true },
          { confidence: 'low' },
        ],
        pages: [open],
      },
    },
  ]);

  await section(panel).getByRole('button', { name: WORDS.readOthers }).click();
  await expect(section(panel)).toContainText(WORDS.count(4, 2));
  await expect.poll(snapshots).toMatchObject([
    {
      apps: {
        apps: [
          { name: expect.stringContaining('Klaviyo') },
          { name: expect.stringContaining('Yotpo') },
          {},
          {},
        ],
        pages: [
          open,
          { on: 'home', from: 'html', path: '/' },
          { on: 'product', from: 'html', path: '/products/tee' },
        ],
      },
    },
  ]);
  // Neither the address of a page that isn't the store's to show everyone, nor the store's files.
  const kept = JSON.stringify(await snapshots());
  expect(kept).not.toContain('apps.html');
  expect(kept).not.toContain('company_id');
  expect(kept).toContain('/web-pixels@0a1b2c/app/web-pixel-111222@d4e5"');
  await expect(section(panel)).not.toContainText(WORDS.saveFailed);
});

test('[F4] [D84] the "Unrecognised" list goes to a file that doesn’t name the store', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const names = await noteNames(panel);
  const url = unique(server.url(SHOP, '/apps.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await showSection(panel, 'apps');
  await section(panel).getByText(WORDS.unrecognised(3)).click();
  await expect(section(panel)).toContainText(WORDS.exportHint);
  const save = section(panel).getByRole('button', { name: WORDS.export });
  await save.press('Enter');
  await expect(section(panel)).toContainText(WORDS.exported(''));
  await expect(save).toBeFocused();

  expect(await names()).toEqual([
    expect.stringMatching(/^StoreScan\/unrecognised-apps_\d{4}-\d\d-\d\d-\d{4}\.json$/),
  ]);
  const [text = ''] = await savedFiles(panel);
  expect(JSON.parse(text)).toMatchObject({
    meta: { format: 'store-scan-unrecognised', exportedBy: expect.stringMatching(/^Store Scan /) },
    unrecognised: [
      {
        kind: 'extension',
        name: 'new-app',
        example:
          'cdn.shopify.com/extensions/019a1b2c-3d4e-7f60-8a9b-0c1d2e3f4a5b/new-app-12/assets/new-app.js',
        page: 'other',
      },
      {
        kind: 'script-host',
        name: 'widgets.unknown-tool.test',
        example: 'widgets.unknown-tool.test/w.js',
        page: 'other',
      },
    ],
    pixels: { app: 1, custom: 0 },
  });
  expect(text).not.toContain(SHOP);
  expect(text).not.toContain('fixture-store');
});

test('[F4] "Scan again" finds what the page added since, and another page starts afresh', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(SHOP, '/store.html'));
  const store = await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await showSection(panel, 'apps');
  await expect(section(panel)).toContainText(WORDS.count(0, 0));
  await store.evaluate(() => {
    document.querySelector('h1')?.setAttribute('data-oke-widget', '');
  });
  await section(panel).getByRole('button', { name: WORDS.scanAgain }).press('Enter');
  await expect(app(panel, 'Okendo')).toContainText(WORDS.confidence.low);
  await expect(section(panel).getByRole('button', { name: WORDS.scanAgain })).toBeFocused();

  await store.goto(unique(server.url(SHOP, '/apps.html')));
  await expect(app(panel, 'Klaviyo')).toBeVisible();
  await expect(app(panel, 'Okendo')).toHaveCount(0);
});

test('[F4] a headless store’s apps are labelled as limited', async ({
  context,
  extensionId,
  panel,
  server,
}) => {
  const url = unique(server.url(STORES.hydrogen, '/headless.html'));
  await openTab(context, url);
  await clickIcon(context, extensionId, url);
  await showSection(panel, 'apps');
  await expect(heading(panel, STRINGS.storeHeadless.confirmed)).toBeVisible();
  await expect(section(panel)).toContainText(WORDS.headless);
  await expect(section(panel)).toContainText(WORDS.count(0, 0));
  // Its pages needn't be named as an online store's are: no collection is guessed at.
  await section(panel).getByRole('button', { name: WORDS.readOthers }).click();
  await expect(section(panel)).toContainText(
    WORDS.otherMissed(WORDS.otherPage.collection, WORDS.missed['no-link']),
  );
});
