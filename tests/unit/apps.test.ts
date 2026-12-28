// App detection (SRS F4, F15; docs/DESIGN.md §4.4, D80): what an entry in our app list may hold,
// what a page's reading must look like, which apps match and how sure that is, and when the panel
// looks at the page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import bundledFile from '../../data/fingerprints.json';
import { watchApps, type AppsState } from '../../src/app/apps';
import { APP_CATEGORIES, type AppPatterns } from '../../src/core/fingerprints/app-entry';
import type { AppReading } from '../../src/core/fingerprints/findings';
import { readFingerprintList, type FingerprintList } from '../../src/core/fingerprints/list';
import { detectApps, extensionOf, questionsOf } from '../../src/core/fingerprints/match';
import {
  mergeSignals,
  parseAppSignals,
  type AppSignals,
} from '../../src/core/fingerprints/signals';
import type { Outcome } from '../../src/core/net/limiter';
import type { ProbeOutcome } from '../../src/platform/probe';
import {
  APP_ADDRESSES_MAX,
  APP_EVIDENCE_MAX,
  APP_SECOND_LOOK_MS,
  FINGERPRINT_APPS_MAX,
  FINGERPRINT_PATTERNS_MAX,
  FINGERPRINT_QUESTIONS_MAX,
} from '../../src/shared/limits';

const chrome = vi.hoisted(() => ({
  read: vi.fn<(tabId: number, input: unknown) => Promise<ProbeOutcome>>(),
  log: vi.fn(),
  ask: vi.fn<(url: string) => Promise<Outcome>>(),
  save: vi.fn<(readings: readonly AppReading[]) => Promise<void>>(),
}));
vi.mock('../../src/platform/probe', () => ({
  runInPage: (tabId: number, _read: unknown, input: unknown) => chrome.read(tabId, input),
}));
vi.mock('../../src/platform/diagnostics', () => ({ logDiagnostic: chrome.log }));
vi.mock('../../src/app/net', () => ({ storeRequest: chrome.ask }));

const UUID = '019a1b2c-3d4e-7f60-8a9b-0c1d2e3f4a5b';
const NEXT_UUID = '019bffff-3d4e-7f60-8a9b-0c1d2e3f4a5b';
const STORE = 'https://shop.example';

/** An entry as the file has it. */
const entry = (id: string, patterns: Partial<AppPatterns>, more: object = {}) => ({
  id,
  name: `The ${id} app`,
  maker: 'A maker',
  category: 'reviews',
  url: `https://apps.shopify.com/${id}`,
  patterns,
  checkedAt: '2026-12-23',
  ...more,
});
const file = (apps: unknown) => ({
  version: 5,
  publishedAt: '2026-12-23',
  compatibleExtensionVersions: { min: '0.0.1' },
  apps,
  themes: [],
});
function listOf(...apps: object[]): FingerprintList {
  const reading = readFingerprintList(file(apps));
  if (reading.kind !== 'ok') throw new Error(reading.reason);
  return reading.list;
}
const page = (shown: Partial<AppSignals> = {}): AppSignals => ({
  origin: STORE,
  scripts: [],
  others: [],
  scriptTags: [],
  globals: [],
  markers: [],
  links: [],
  truncated: false,
  ...shown,
});
/** Each match as `id confidence`, with `leftover` when it may be one. */
const matches = (shown: Partial<AppSignals>, ...apps: object[]) =>
  detectApps(page(shown), listOf(...apps)).apps.map(
    ({ app, confidence, leftover }) => `${app.id} ${confidence}${leftover ? ' leftover' : ''}`,
  );

describe('our app list', () => {
  const extension = (file: string): string =>
    `https://cdn.shopify.com/extensions/01234567-89ab-7cde-8f01-23456789abcd/${file}`;

  it('[F15] [F4] every shipped entry names its app, its day and something to look for', () => {
    const reading = readFingerprintList(bundledFile);
    expect(reading).toMatchObject({ kind: 'ok', droppedLinks: 0 });
    if (reading.kind !== 'ok') return;
    expect(reading.list.apps.length).toBeGreaterThan(10);
    // Read from the file: the reader turns a mistyped category into "other" without a word.
    for (const { category } of bundledFile.apps) expect(APP_CATEGORIES).toContain(category);
    for (const app of reading.list.apps) {
      if (app.url !== undefined) {
        expect(app.url).toMatch(/^https:\/\/apps\.shopify\.com\/[a-z0-9-]+$/);
      }
    }
  });

  it('[F4] an app’s other files, seen beside its first one on live stores, aren’t "Unrecognised"', () => {
    const reading = readFingerprintList(bundledFile);
    if (reading.kind !== 'ok') throw new Error('unreadable');
    const { apps, unrecognised } = detectApps(
      page({
        scripts: [
          'https://static-tracking.klaviyo.com/onsite/js/fender_analytics.0a1b.js',
          'https://assets.gorgias.chat/build/static/js/vendor.0a1b.js',
          'https://cdn-widgetsrepository.yotpo.com/widget-assets/yotpo-pixel/1/bundle.js',
          'https://script.hotjar.com/modules.0a1b.js',
          'https://connect.facebook.net/signals/config/1234',
          'https://scripts.clarity.ms/0.8.78/clarity-extended.js',
          'https://analytics.tiktok.com/i18n/pixel/static/identify_0a1b.js',
        ],
      }),
      reading.list,
    );
    expect(apps.map(({ app }) => app.id).sort()).toEqual([
      'gorgias',
      'hotjar',
      'klaviyo',
      'meta-pixel',
      'microsoft-clarity',
      'tiktok-pixel',
      'yotpo-reviews',
    ]);
    expect(unrecognised).toEqual([]);
    // Facebook's own widgets come from the same host and aren't the pixel.
    const widget = page({ scripts: ['https://connect.facebook.net/en_US/sdk.js'] });
    expect(detectApps(widget, reading.list).apps).toEqual([]);
  });

  // Each with one address as a store shows it or as its maker documents it (docs/qa/app-list-v3.md).
  it.each([
    ['accessibe', 'https://acsbapp.com/apps/app/dist/js/app.js'],
    ['afterpay-js', 'https://js.afterpay.com/afterpay-1.x.js'],
    ['ahrefs-analytics', 'https://analytics.ahrefs.com/analytics.js'],
    ['aimtell', 'https://cdn.aimtell.com/trackpush/trackpush.min.js'],
    ['amp-back-in-stock', 'https://backinstock.useamp.com/widget/154_1700000000.js'],
    ['amp-back-in-stock', extension('back-in-stock-88/assets/preorder.js')],
    ['applovin', 'https://s.axon.ai/pixel.js'],
    ['applovin', 'https://res4.applovin.com/p/l/loader.iife.js'],
    ['black-crow', 'https://init.blackcrow.ai/js/core/shop.js'],
    ['chatgpt-ads-pixel', 'https://bzrcdn.openai.com/sdk/oaiq.min.js'],
    ['contentsquare', 'https://t.contentsquare.net/uxa/0a1b2c3d4e5f6.js'],
    ['delivery-timer', 'https://deliverytimer.herokuapp.com/deliverrytimer.js'],
    ['delivery-timer', extension('delivery-timer-56/assets/global_deliverytimer.min.js')],
    ['digitalgenius', 'https://chat.digitalgenius.com/init.js'],
    [
      'essent-preorder',
      extension(`essential-pre-order-presale-12-${'0a'.repeat(32)}/assets/embed.js`),
    ],
    ['forter', 'https://0a1b2c.cdn4.forter.com/sn/0a1b2c/script.js'],
    ['foursixty', 'https://foursixty.com/media/scripts/fs.embed.v2.5.js'],
    ['global-e', 'https://crossborder-integration.global-e.com/resources/js/app'],
    ['global-e', 'https://webservices.global-e.com/merchant/freeShippingBanner'],
    ['google-ads', 'https://googleads.g.doubleclick.net/pagead/viewthroughconversion/123/'],
    ['google-ads', 'https://www.googleadservices.com/pagead/conversion.js'],
    ['groupmate', extension('groupmate-29/assets/groupmate_app--legacy.css')],
    ['happy-returns', 'https://unpkg.com/@happyreturns/happyreturns-script-tag'],
    ['intelligems', 'https://cdn.intelligems.io/0a1b.js'],
    ['intercom', 'https://widget.intercom.io/widget/0a1b'],
    ['intercom', extension('intercom-7/assets/messenger.js')],
    ['junip', 'https://scripts.juniphq.com/v1/junip_shopify.js'],
    ['kaktus-preorder', 'https://po.kaktusapp.com/storage/js/kaktus_preorder.js'],
    [
      'klarna-messaging',
      'https://s3.eu-west-1.amazonaws.com/production-klarna-il-shopify-osm/0a/shop.js',
    ],
    ['klarna-web-sdk', 'https://js.klarna.com/web-sdk/v1/klarna.js'],
    ['microsoft-advertising', 'https://bat.bing.com/bat.js'],
    ['minmaxify', 'https://limits.minmaxify.com/limitsv2/shop.myshopify.com'],
    ['navidium', extension('navidium-shipping-protection-547/assets/jQuery.js')],
    ['noibu', 'https://cdn.noibu.com/collect-core.js'],
    ['nosto', 'https://connect.nosto.com/include/shopify-123'],
    ['onetrust', 'https://cdn.cookielaw.org/scripttemplates/otSDKStub.js'],
    ['onetrust', 'https://cookie-cdn.cookiepro.com/consent/0a1b/OtAutoBlock.js'],
    ['onetrust', extension('onetrust-consent-management-68/assets/storefront-consent.js')],
    ['osano', 'https://cmp.osano.com/0a1b/0a1b/osano.js'],
    ['pepperjam', 'https://container.pepperjam.com/123.js'],
    ['pinterest-tag', 'https://ct.pinterest.com/static/ct/token_create.js'],
    [
      'planet-discounts',
      extension(`planetdataset-app-395-${'0a'.repeat(32)}/assets/widget-renderer.js`),
    ],
    ['reddit-pixel', 'https://www.redditstatic.com/ads/pixel.js'],
    ['reviews-io', 'https://widget.reviews.io/carousel-inline-iframeless/dist.js'],
    [
      'reviews-io',
      extension('reviews-co-uk-product-and-merchant-review-collection-64/assets/preview.js'),
    ],
    ['rise-ai', 'https://str.rise-ai.com/'],
    ['rise-ai', 'https://strn.rise-ai.com/'],
    ['rivo', extension(`rivo-loyalty-rewards-referrals-852-${'0a'.repeat(32)}/assets/rivo.js`)],
    ['route', 'https://shopify-widget.route.com/shopify-analytics/index.js'],
    ['salesfire', 'https://cdn.salesfire.co.uk/code/0a1b.js'],
    ['signifyd', 'https://cdn-scripts.signifyd.com/api/script-tag.js'],
    ['signifyd', 'https://imgs.signifyd.com/0a1b'],
    ['snap-pixel', 'https://sc-static.net/scevent.min.js'],
    ['snap-pixel', 'https://tr.snapchat.com/config/com/0a1b.js'],
    ['spotify-pixel', 'https://pixel.byspotify.com/ping.min.js'],
    ['stackadapt', 'https://tags.srv.stackadapt.com/events.js'],
    ['swish-wishlist', 'https://cdn.appmate.io/themecode-templates/add-to-cart.js'],
    ['swish-wishlist', 'https://cdn.jsdelivr.net/npm/@appmate/wishlist@5.29.0/app-loader.js'],
    ['taggstar', 'https://cdn.taggstar.com/js/123/taggstar.min.js'],
    ['tapcart', extension('tapcart-mobile-app-5/assets/banner.js')],
    ['tolstoy', 'https://widget.gotolstoy.com/widget.js'],
    ['tolstoy', 'https://play.gotolstoy.com/widget-v2/widget.js'],
    ['trustpilot', 'https://widget.trustpilot.com/bootstrap/v5/tp.widget.bootstrap.min.js'],
    ['trustpilot', 'https://invitejs.trustpilot.com/tp.min.js'],
    ['venn-apps', 'https://api.vennapps.com/static/app-download-banner.js'],
    ['wishlist-engine', extension('wishlist-engine-290/assets/wishlist-engine.css')],
    ['x-pixel', 'https://static.ads-twitter.com/uwt.js'],
    ['yotpo-reviews', 'https://staticw2.yotpo.com/0a1b/widget.js'],
  ])('[F4] [F15] the list names %s from %s, and nothing else', (id, address) => {
    const reading = readFingerprintList(bundledFile);
    if (reading.kind !== 'ok') throw new Error('unreadable');
    const { apps, unrecognised } = detectApps(page({ scripts: [address] }), reading.list);
    expect(apps.map(({ app }) => app.id)).toEqual([id]);
    expect(unrecognised).toEqual([]);
  });

  it('[F4] a host many share names an app only by the app’s own folder on it', () => {
    const reading = readFingerprintList(bundledFile);
    if (reading.kind !== 'ok') throw new Error('unreadable');
    const scripts = [
      'https://cdn.jsdelivr.net/npm/search-insights@2.15.0/dist/search-insights.min.js',
      'https://unpkg.com/react@19/index.js',
      'https://s3.eu-west-1.amazonaws.com/someone-else/widget.js',
      'https://googleads.g.doubleclick.net/pagead/ads',
      'https://forter.example.com/sn/script.js',
      extension('back-in-stock-alerts-3/assets/app.js'),
    ];
    const { apps, unrecognised } = detectApps(page({ scripts }), reading.list);
    expect(apps).toEqual([]);
    expect(unrecognised).toHaveLength(scripts.length);
  });

  it('[F15] a stored copy reads back as itself: start-up keeps it, and a newer update with it', () => {
    const reading = readFingerprintList(bundledFile);
    if (reading.kind !== 'ok') throw new Error('unreadable');
    expect(readFingerprintList(reading.list)).toEqual(reading);
  });

  it('[F15] [F15-acceptance] only an App Store link is kept; a category this version doesn’t know is "other"', () => {
    for (const url of [
      'https://evil.example/app',
      'http://apps.shopify.com/app',
      'https://apps.shopify.com.evil.example/app',
      'https://themes.shopify.com/themes/dawn',
      'javascript:alert(1)',
    ]) {
      const reading = readFingerprintList(file([entry('a', { globals: ['a'] }, { url })]));
      expect(reading).toMatchObject({ kind: 'ok', droppedLinks: 1 });
      if (reading.kind === 'ok') expect(reading.list.apps[0]).not.toHaveProperty('url');
    }
    expect(listOf(entry('a', { globals: ['a'] }, { category: 'new' })).apps[0]?.category).toBe(
      'other',
    );
  });

  it('[F15] [D80] an entry that isn’t plain text to look for rejects the list', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `name${i}`);
    const cases: [unknown, string][] = [
      [[entry('a', {})], 'shape'],
      [[entry('A b', { globals: ['a'] })], 'shape'],
      [[entry('a', { globals: ['a'] }, { patterns: undefined })], 'shape'],
      [[entry('a', { globals: ['a'] }, { checkedAt: 'today' })], 'shape'],
      [[entry('a', { addresses: ['https://cdn.example/x.js'] })], 'shape'],
      [[entry('a', { addresses: ['cdn.example'] })], 'shape'],
      [[entry('a', { addresses: ['*/x.js'] })], 'shape'],
      [[entry('a', { extensions: [UUID] })], 'shape'],
      [[entry('a', { globals: ['a.b'] })], 'shape'],
      [[entry('a', { globals: ['alert(1)'] })], 'shape'],
      [[entry('a', { markers: ['div'] })], 'shape'],
      [[entry('a', { markers: ['.a .b'] })], 'shape'],
      [[entry('a', { markers: ['.a:has(.b)'] })], 'shape'],
      [[entry('a', { markers: ['[href]'] })], 'shape'],
      [[entry('a', { globals: ['a'] }), entry('a', { globals: ['b'] })], 'duplicate'],
      [[entry('a', { globals: many(FINGERPRINT_PATTERNS_MAX + 1) })], 'too-many'],
      [many(FINGERPRINT_APPS_MAX + 1), 'too-many'],
      [
        Array.from({ length: FINGERPRINT_QUESTIONS_MAX + 1 }, (_, i) =>
          entry(`a${i}`, { globals: [`g${i}`] }),
        ),
        'too-many',
      ],
    ];
    for (const [apps, reason] of cases) {
      expect(readFingerprintList(file(apps)), JSON.stringify(apps).slice(0, 80)).toEqual({
        kind: 'rejected',
        reason,
      });
    }
  });
});

describe('which apps a page shows', () => {
  it('[F4] an address matches its host and whole path segments, nothing that only looks like it', () => {
    const app = entry('a', {
      addresses: ['cdn.a.example/js/', 'b.example/*/x.js', '*.c.example/w.js'],
    });
    const hit = (address: string) => matches({ scripts: [`https://${address}`] }, app).length === 1;
    expect(hit('cdn.a.example/js/1/a.js')).toBe(true);
    expect(hit('CDN.a.example:8443/js/a.js')).toBe(true);
    expect(hit('b.example/en/x.js')).toBe(true);
    expect(hit('one.two.c.example/w.js')).toBe(true);
    expect(hit('cdn.a.example/js/')).toBe(true);
    expect(hit('cdn.a.example/jsx/a.js')).toBe(false);
    expect(hit('cdn.a.example.evil.example/js/a.js')).toBe(false);
    expect(hit('evil.example/cdn.a.example/js/a.js')).toBe(false);
    expect(hit('b.example/x.js')).toBe(false);
    expect(hit('b.example/en/gb/x.js')).toBe(false);
    expect(hit('c.example/w.js')).toBe(false);
    expect(hit('badc.example/w.js')).toBe(false);
  });

  it('[F4] High needs two kinds of evidence, Medium one strong one, Low is one weak one', () => {
    const app = entry('a', {
      addresses: ['a.example/x.js'],
      extensions: ['a-widget'],
      globals: ['aApp'],
      markers: ['.a-box'],
    });
    const script = 'https://a.example/x.js';
    const extension = `https://cdn.shopify.com/extensions/${UUID}/a-widget-7/assets/y.js`;
    expect(matches({ scripts: [script], globals: ['aApp'] }, app)).toEqual(['a high']);
    expect(matches({ others: [extension], markers: ['.a-box'] }, app)).toEqual(['a high']);
    expect(matches({ globals: ['aApp'], markers: ['.a-box'] }, app)).toEqual(['a high']);
    expect(matches({ scripts: [script] }, app)).toEqual(['a medium']);
    expect(matches({ others: [extension] }, app)).toEqual(['a medium']);
    expect(matches({ globals: ['aApp'] }, app)).toEqual(['a low']);
    expect(matches({ markers: ['.a-box'] }, app)).toEqual(['a low']);
    expect(matches({}, app)).toEqual([]);
  });

  it('[F4] an app named only in Shopify’s script list may be leftover; its own script adds nothing to that', () => {
    const app = entry('a', { addresses: ['a.example/x.js'], globals: ['aApp'] });
    const script = 'https://a.example/x.js';
    expect(matches({ scriptTags: [script] }, app)).toEqual(['a medium leftover']);
    expect(matches({ scriptTags: [script], scripts: [script] }, app)).toEqual(['a medium']);
    expect(matches({ scriptTags: [script], globals: ['aApp'] }, app)).toEqual(['a high']);
  });

  it('[F4] every match says what it rests on, a few of each kind at most', () => {
    const app = entry('a', { addresses: ['a.example/'], globals: ['aApp'] });
    const scripts = Array.from({ length: 9 }, (_, i) => `https://a.example/${i}.js`);
    const [match] = detectApps(page({ scripts, globals: ['aApp'] }), listOf(app)).apps;
    expect(match?.evidence).toHaveLength(APP_EVIDENCE_MAX + 1);
    expect(match?.evidence[0]).toEqual({ kind: 'address', value: 'a.example/0.js' });
    expect(match?.evidence.at(-1)).toEqual({ kind: 'global', value: 'aApp' });
  });

  it('[F4] surest first, then by name', () => {
    const apps = [
      entry('low', { globals: ['l'] }),
      entry('b', { addresses: ['b.example/'] }),
      entry('a', { addresses: ['a.example/'] }),
    ];
    const scripts = ['https://b.example/b.js', 'https://a.example/a.js'];
    expect(matches({ scripts, globals: ['l'] }, ...apps)).toEqual([
      'a medium',
      'b medium',
      'low low',
    ]);
  });

  it('[F4] an extension’s file is known by its handle or file name on Shopify’s CDN or the store’s own', () => {
    const on = (host: string, middle: string) =>
      extensionOf(
        `https://${host}/${host === 'cdn.shopify.com' ? '' : 'cdn/'}extensions/${UUID}/${middle}/assets/app.js`,
        'shop.example',
      );
    expect(on('cdn.shopify.com', 'my-app-330')).toEqual({
      uuid: UUID,
      handle: 'my-app',
      file: 'app.js',
    });
    expect(on('shop.example', 'my-app-330')?.handle).toBe('my-app');
    // Seen on live stores (docs/qa/m3-apps-live.md): a hash can follow the number.
    expect(on('cdn.shopify.com', `my-app-395-${'0a'.repeat(32)}`)?.handle).toBe('my-app');
    expect(on('cdn.shopify.com', 'my-app-2-facade')?.handle).toBe('my-app-2-facade');
    expect(on('cdn.shopify.com', '4.12.0')?.handle).toBeNull();
    expect(on('cdn.shopify.com', 'spring-release')?.handle).toBe('spring-release');
    expect(on('evil.example', 'my-app-330')).toBeNull();
    expect(extensionOf('https://cdn.shopify.com/s/files/1/app.js', 'shop.example')).toBeNull();
  });

  it('[F4] an app’s next version, with a new uuid, is still the same app', () => {
    const app = entry('a', { extensions: ['a-widget', 'a-loader.js'] });
    const path = (uuid: string, middle: string, name: string) =>
      `https://cdn.shopify.com/extensions/${uuid}/${middle}/assets/${name}`;
    expect(matches({ scripts: [path(UUID, 'a-widget-7', 'x.js')] }, app)).toEqual(['a medium']);
    expect(matches({ scripts: [path(NEXT_UUID, 'a-widget-8', 'x.js')] }, app)).toEqual([
      'a medium',
    ]);
    expect(matches({ scripts: [path(NEXT_UUID, '2.0.0', 'a-loader.js')] }, app)).toEqual([
      'a medium',
    ]);
  });

  it('[F4] pixel frames are listed by their number, Shopify’s own left out', () => {
    const own = `${STORE}/web-pixels@0a1b2c`;
    const { unrecognised, apps } = detectApps(
      page({
        others: [
          `${own}/app/web-pixel-111@aa~2/sandbox/modern/products/what-the-shopper-sees`,
          `${own}/app/web-pixel-111@aa~2/pixel.modern.js`,
          `${own}/web-pixel-222@bb/sandbox/worker.modern.js`,
          `${own}/custom/web-pixel-333@16/sandbox/modern/products/what-the-shopper-sees`,
          `${own}/web-pixel-shopify-app-pixel@0220/sandbox/worker.modern.js`,
          `${own}/custom/web-pixel-shopify-custom-pixel@0220/sandbox/modern/`,
          // Only the store's own host is Shopify's sandbox.
          'https://other.example/web-pixels@0a/app/web-pixel-444@aa/x.js',
        ],
      }),
      listOf(),
    );
    expect(apps).toEqual([]);
    // Without the address of the page the user is on, which the frame's address repeats.
    expect(unrecognised).toEqual([
      {
        kind: 'app-pixel',
        name: 'web-pixel-111',
        example: 'shop.example/web-pixels@0a1b2c/app/web-pixel-111@aa~2',
      },
      {
        kind: 'app-pixel',
        name: 'web-pixel-222',
        example: 'shop.example/web-pixels@0a1b2c/web-pixel-222@bb',
      },
      {
        kind: 'custom-pixel',
        name: 'web-pixel-333',
        example: 'shop.example/web-pixels@0a1b2c/custom/web-pixel-333@16',
      },
    ]);
  });

  it('[F4] another page adds what only it shows, and says which page that was', () => {
    const list = listOf(
      entry('a', { addresses: ['a.example/'], markers: ['.a'] }),
      entry('b', { addresses: ['b.example/'] }),
    );
    const both = 'https://a.example/a.js';
    const { apps, unrecognised, truncated } = detectApps(page({ scripts: [both] }), list, [
      {
        on: 'product',
        signals: page({
          scripts: [both, 'https://b.example/b.js', 'https://new.example/n.js'],
          markers: ['.a'],
          truncated: true,
        }),
      },
    ]);
    expect(apps.map(({ app, confidence, evidence }) => [app.id, confidence, evidence])).toEqual([
      [
        'a',
        'high',
        [
          // Seen on the open page too, so it is that page's.
          { kind: 'address', value: 'a.example/a.js' },
          { kind: 'marker', value: '.a', on: 'product' },
        ],
      ],
      ['b', 'medium', [{ kind: 'address', value: 'b.example/b.js', on: 'product' }]],
    ]);
    expect(unrecognised).toEqual([
      {
        kind: 'script-host',
        name: 'new.example',
        example: 'new.example/n.js',
        on: 'product',
      },
    ]);
    expect(truncated).toBe(true);
  });

  it('[F4] code from outside that the list doesn’t know is Unrecognised, once per app or host', () => {
    const path = `https://cdn.shopify.com/extensions/${UUID}/new-app-3/assets`;
    const { unrecognised } = detectApps(
      page({
        scripts: [
          `${path}/a.js`,
          'https://a.example/x.js',
          'https://tool.example/1.js',
          'https://tool.example/2.js',
          'https://www.shop.example/assets/theme.js',
          'https://cdn.shopify.com/shopifycloud/x.js',
          'https://monorail-edge.shopifysvc.com/v1.js',
          'https://notshopify.com/x.js',
        ],
        others: [
          `${path}/b.css`,
          `https://cdn.shopify.com/extensions/${NEXT_UUID}/1.0.0/assets/c.css`,
          'https://fonts.example/f.woff2',
        ],
        scriptTags: ['https://old.example/tag.js'],
      }),
      listOf(entry('a', { addresses: ['a.example/x.js'] })),
    );
    expect(unrecognised.map(({ kind, name }) => `${kind} ${name}`)).toEqual([
      'extension new-app',
      `extension ${NEXT_UUID}`,
      'script-host tool.example',
      'script-host notshopify.com',
      'script-host old.example',
    ]);
    expect(unrecognised[0]?.example).toBe(
      `cdn.shopify.com/extensions/${UUID}/new-app-3/assets/a.js`,
    );
  });
});

describe('a page’s reading, checked again', () => {
  const asked = { globals: ['aApp'], markers: ['.a'] };
  const raw = { v: 1, ...page() };

  it('[F4] [D14] only web addresses and names we asked for get through, once each', () => {
    const read = parseAppSignals(
      {
        ...raw,
        scripts: [
          'https://a.example/x.js',
          'https://a.example/x.js',
          'https://a.example/x.js?token=1',
          'javascript:alert(1)',
          `https://a.example/${'x'.repeat(600)}`,
          7,
        ],
        globals: ['aApp', 'other', { toString: () => 'aApp' }],
        markers: ['.a', '.b'],
        links: [`${STORE}/products/x`, '/products/y'],
      },
      asked,
    );
    expect(read).toEqual(
      page({
        scripts: ['https://a.example/x.js'],
        globals: ['aApp'],
        markers: ['.a'],
        links: [`${STORE}/products/x`],
      }),
    );
  });

  it('[F4] [D14] something that isn’t a reading is refused; a list too long is cut', () => {
    for (const bad of [null, 'x', {}, { ...raw, v: 2 }, { ...raw, origin: '' }]) {
      expect(parseAppSignals(bad, asked)).toBeNull();
    }
    for (const key of ['scripts', 'others', 'scriptTags', 'globals', 'markers', 'links']) {
      expect(parseAppSignals({ ...raw, [key]: 'x' }, asked)).toBeNull();
    }
    const others = Array.from(
      { length: APP_ADDRESSES_MAX + 5 },
      (_, i) => `https://a.example/${i}`,
    );
    expect(parseAppSignals({ ...raw, others }, asked)?.others).toHaveLength(APP_ADDRESSES_MAX);
  });

  it('[F4] two looks together hold what either saw', () => {
    const first = page({ scripts: ['https://a.example/1'], globals: ['a'], truncated: true });
    const second = page({ scripts: ['https://a.example/1', 'https://a.example/2'] });
    expect(mergeSignals(first, second)).toEqual(
      page({
        scripts: ['https://a.example/1', 'https://a.example/2'],
        globals: ['a'],
        truncated: true,
      }),
    );
  });

  it('[F4] the page is asked for each name once', () => {
    const list = listOf(
      entry('a', { globals: ['x', 'y'], markers: ['.a'] }),
      entry('b', { globals: ['y'] }),
    );
    expect(questionsOf(list)).toEqual({ globals: ['x', 'y'], markers: ['.a'] });
  });
});

describe('when the panel looks', () => {
  const list = listOf(entry('a', { addresses: ['a.example/'] }), entry('b', { globals: ['bApp'] }));
  const answer = (shown: Partial<AppSignals>): ProbeOutcome => ({
    kind: 'read',
    value: { v: 1, ...page(shown) },
  });
  const early = answer({ scripts: ['https://a.example/a.js'] });
  let states: AppsState[] = [];
  const last = () => states.at(-1);
  const found = () => {
    const state = last();
    return state?.kind === 'found' ? state.detection.apps.map(({ app }) => app.id) : null;
  };
  const start = () =>
    watchApps(
      { tabId: 3, origin: STORE, path: '/cart', root: '/', headless: false },
      list,
      {
        parsePage: () => {
          throw new Error('No page is answered here.');
        },
        parseSitemap: () => null,
        accessEnded: () => false,
        save: chrome.save,
      },
      (state) => states.push(state),
    );
  const settle = () => vi.advanceTimersByTimeAsync(0);

  beforeEach(() => {
    vi.useFakeTimers();
    states = [];
    chrome.read.mockReset();
    chrome.log.mockReset();
    chrome.save.mockReset();
    chrome.save.mockResolvedValue(undefined);
    chrome.ask.mockReset();
    chrome.ask.mockResolvedValue({ kind: 'not-available', status: 404, poweredBy: null });
  });
  afterEach(() => vi.useRealTimers());

  it('[F4] [D83] the store’s other pages are asked for only when the user asks', async () => {
    chrome.read.mockResolvedValueOnce({ kind: 'timeout' });
    const watch = start();
    await settle();
    // No look has worked: no links yet.
    watch.readOthers();
    chrome.read.mockResolvedValueOnce(answer({ links: [`${STORE}/products/tee`] }));
    watch.look();
    await settle();
    // The second look, which finds no link, and "Scan again" ask nothing either.
    chrome.read.mockResolvedValue(answer({}));
    await vi.advanceTimersByTimeAsync(APP_SECOND_LOOK_MS);
    watch.look();
    await settle();
    expect(last()).toMatchObject({ others: { pages: [], more: true, reading: null } });
    expect(chrome.ask).not.toHaveBeenCalled();

    watch.readOthers();
    await settle();
    expect(chrome.ask.mock.calls.map(([url]) => url)).toEqual([
      `${STORE}/`,
      `${STORE}/products/tee`,
      `${STORE}/collections/all`,
    ]);
    expect(last()).toMatchObject({
      others: {
        reading: null,
        pages: [
          { on: 'home', why: 'not-there' },
          { on: 'product', path: '/products/tee', why: 'not-there' },
          { on: 'collection', why: 'not-there' },
        ],
      },
    });
    watch.stop();
  });

  it('[F4] once at the start and once more after 10 s, keeping what the first look saw', async () => {
    chrome.read.mockResolvedValueOnce(early);
    const watch = start();
    expect(last()).toEqual({ kind: 'looking' });
    await settle();
    expect(found()).toEqual(['a']);
    expect(last()).toMatchObject({ looking: false, second: true });

    chrome.read.mockResolvedValueOnce(answer({ globals: ['bApp'] }));
    await vi.advanceTimersByTimeAsync(APP_SECOND_LOOK_MS);
    expect(found()).toEqual(['a', 'b']);
    expect(last()).toMatchObject({ looking: false, second: false, lastFailed: false });

    await vi.advanceTimersByTimeAsync(APP_SECOND_LOOK_MS * 10);
    expect(chrome.read).toHaveBeenCalledTimes(2);
    expect(chrome.read).toHaveBeenLastCalledWith(
      3,
      expect.objectContaining({ globals: ['bApp'], markers: [] }),
    );
    watch.stop();
  });

  it('[F4] "Scan again" looks at any time, one look at a time', async () => {
    chrome.read.mockResolvedValue(early);
    const watch = start();
    watch.look();
    await settle();
    expect(chrome.read).toHaveBeenCalledTimes(1);
    watch.look();
    expect(last()).toMatchObject({ kind: 'found', looking: true });
    await settle();
    expect(chrome.read).toHaveBeenCalledTimes(2);
    watch.stop();
  });

  it('[F4] a look that fails keeps the earlier result and says it is older', async () => {
    chrome.read.mockResolvedValueOnce(early);
    const watch = start();
    await settle();
    chrome.read.mockResolvedValueOnce({ kind: 'timeout' });
    watch.look();
    await settle();
    expect(found()).toEqual(['a']);
    expect(last()).toMatchObject({ lastFailed: true });
    expect(chrome.log).toHaveBeenCalledWith({ area: 'page', code: 'apps.timeout' });
    watch.stop();
  });

  it('[F4] with no answer yet it says so, and the second look can still succeed', async () => {
    chrome.read.mockResolvedValueOnce({ kind: 'refused', message: 'no access' });
    const watch = start();
    await settle();
    expect(last()).toEqual({ kind: 'failed' });
    expect(chrome.log).not.toHaveBeenCalled();
    chrome.read.mockResolvedValueOnce(early);
    await vi.advanceTimersByTimeAsync(APP_SECOND_LOOK_MS);
    expect(found()).toEqual(['a']);
    watch.stop();
  });

  it('[F4] [F13] each look that worked is kept, and is final only from the second on', async () => {
    const start0 = Date.now();
    chrome.read.mockResolvedValueOnce(early);
    const watch = start();
    await settle();
    const kept = () => chrome.save.mock.calls.at(-1)?.[0] ?? [];
    expect(kept()).toMatchObject([
      { settled: false, on: 'other', from: 'open', firstAt: start0, at: start0 },
    ]);
    expect(kept()[0]).not.toHaveProperty('path');

    chrome.read.mockResolvedValueOnce(answer({ globals: ['bApp'] }));
    await vi.advanceTimersByTimeAsync(APP_SECOND_LOOK_MS);
    expect(kept()).toMatchObject([
      {
        settled: true,
        firstAt: start0,
        at: start0 + APP_SECOND_LOOK_MS,
        asked: { globals: ['bApp'], markers: [] },
        signals: { scripts: ['https://a.example/a.js'], globals: ['bApp'] },
      },
    ]);
    // A look that fails has nothing to keep.
    chrome.read.mockResolvedValueOnce({ kind: 'timeout' });
    watch.look();
    await settle();
    expect(chrome.save).toHaveBeenCalledTimes(2);
    watch.stop();
  });

  it('[F4] [F13] what couldn’t be kept is said and logged by its name, until it can', async () => {
    chrome.read.mockResolvedValue(early);
    chrome.save.mockRejectedValueOnce(
      Object.assign(new Error('disk full'), { name: 'QuotaExceededError' }),
    );
    const watch = start();
    await settle();
    expect(found()).toEqual(['a']);
    expect(last()).toMatchObject({ saveFailed: true });
    expect(chrome.log.mock.calls).toEqual([
      [
        {
          area: 'store',
          code: 'apps.save-failed',
          storeDomain: 'shop.example',
          detail: 'QuotaExceededError',
        },
      ],
    ]);
    watch.look();
    await settle();
    expect(last()).toMatchObject({ saveFailed: false });
    watch.stop();
  });

  it('[F4] another store’s page, or no reading at all, never becomes this store’s result', async () => {
    chrome.read.mockResolvedValueOnce(
      answer({ origin: 'https://other.example', scripts: ['https://a.example/a.js'] }),
    );
    const watch = start();
    await settle();
    expect(last()).toEqual({ kind: 'failed' });
    chrome.read.mockResolvedValueOnce({ kind: 'read', value: 'nonsense' });
    watch.look();
    await settle();
    expect(last()).toEqual({ kind: 'failed' });
    expect(chrome.log).toHaveBeenCalledWith({ area: 'page', code: 'apps.malformed' });
    watch.stop();
  });

  it('[F4] a look still running at 10 s is the second one; a stopped watch says nothing more', async () => {
    chrome.read.mockResolvedValueOnce(early);
    const watch = start();
    await settle();
    let finish = (_: ProbeOutcome): void => undefined;
    chrome.read.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    watch.look();
    await vi.advanceTimersByTimeAsync(APP_SECOND_LOOK_MS);
    expect(last()).toMatchObject({ looking: true, second: false });
    expect(chrome.read).toHaveBeenCalledTimes(2);
    watch.stop();
    const shown = states.length;
    finish(early);
    watch.look();
    await vi.advanceTimersByTimeAsync(APP_SECOND_LOOK_MS);
    expect(states).toHaveLength(shown);
    expect(chrome.read).toHaveBeenCalledTimes(2);
  });
});
