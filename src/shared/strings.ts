// Every UI string in one English catalogue, so translation is possible later (SRS B8).

export const STRINGS = {
  appName: 'Store Scan',
  menuScan: 'Scan with Store Scan',
  // Page states (SRS B5, F1, F2 special cases).
  notConnected: 'Click the Store Scan icon to connect this page.',
  restricted: 'This page can’t be scanned.',
  restrictedPdf: 'Chrome shows this PDF in its own viewer, which extensions can’t read.',
  waiting: 'Waiting for page…',
  waitingLong: 'The page is still loading.',
  scanAnyway: 'Scan anyway',
  reading: 'Reading the page…',
  noAnswer: 'The page didn’t answer in time.',
  unreadable: 'Store Scan couldn’t read this page.',
  tryAgain: 'Reload the page, then click the Store Scan icon.',
  notShopify: 'Not a Shopify store',
  notShopifyDetail:
    'Store data isn’t available here. Image and screenshot tools come in a later build.',
  signalsChecked: 'Signals checked — none found:',
  topFrameOnly: 'Store Scan reads the page’s top frame only, not pages embedded in it.',
  partialReading: 'The page was too large to read in full; some signals may have been missed.',
  buyButton: 'Site with a Shopify Buy Button',
  buyButtonDetail: 'This site embeds products from a Shopify store; it isn’t a store itself.',
  buyButtonShop: (shop: string): string => `Linked store: ${shop}`,
  shopifyAdmin: 'This is the Shopify admin. Open the storefront to scan.',
  themeEditor: 'You’re in the theme editor. Open the storefront to scan.',
  shopifyShop: (shop: string): string => `Store address: ${shop}`,
  signalsFound: 'Signals found:',
  // Store checks: one `/meta.json` request decides S3–S6 (SRS B5, F1 step 2c; DESIGN §5.4, §5.5).
  checking: 'Checking the store…',
  checkingWait: {
    limited: 'The store asked Store Scan to wait. Trying again shortly.',
    retry: 'The store didn’t answer. Trying again shortly.',
  },
  storeOnline: 'Shopify online store',
  storeDetailsMissing: {
    'not-available': 'The store doesn’t share its details (/meta.json isn’t there).',
    refused: 'The store refused the request for its details.',
    changed: 'The store’s details came back in a format Store Scan doesn’t know.',
    'unexpected-page': 'The store answered the request for its details with a web page.',
    moved: 'The store sent the request for its details to another address.',
  },
  storeDetailsFromPage: 'Its profile will use what the page shows.',
  storeHeadless: {
    confirmed: 'Shopify store without Shopify’s online store pages (headless)',
    possible: 'Possibly a Shopify store without Shopify’s online store pages',
  },
  storeHeadlessDetail: 'Shopify’s online store data isn’t available on this site.',
  storePassword: 'This store is password-protected or login-only. Nothing to scan.',
  storeLimited: 'The store is limiting automated requests.',
  storeLimitedReason: {
    challenge: 'It answered with a check meant for people (a challenge page).',
    blocked: 'It turned Store Scan’s request away.',
    'rate-limited': 'It asked Store Scan to wait.',
  },
  storeLimitedUntil: (time: string): string => `Try again after ${time}.`,
  storeRedirected:
    'This store sends our requests to another address. Open the store at the address you want to scan, then click the Store Scan icon.',
  storeUnchecked: {
    offline: 'You’re offline. Store Scan will check the store when you’re back online.',
    failed: 'Store Scan couldn’t reach the store.',
    'too-large': 'The store’s answer was too large to read.',
    cancelled: 'The check was stopped.',
  },
  storeTryAgain: 'Try again',
  // The store profile (SRS F2 Output, step 4): each value names its source (F2 acceptance).
  profile: {
    heading: 'Store profile',
    asOf: (when: string): string => `Saved profile, as of ${when}`,
    label: {
      name: 'Name',
      domain: 'Domain',
      myshopifyDomain: 'Shopify address',
      country: 'Store country',
      marketCountry: 'Market country for this visit',
      baseCurrency: 'Base currency',
      viewingCurrency: 'Viewing currency',
      locale: 'Language',
      marketRoot: 'Market path',
      productCount: 'Products (store-reported)',
      collectionCount: 'Collections (store-reported)',
    },
    source: { page: 'this page', meta: '/meta.json', home: 'home page' },
    sourceTitle: {
      page: 'Source: this page’s Shopify object',
      meta: 'Source: the store’s /meta.json',
      home: 'Source: the store’s home page',
    },
    countOver: 'more than 25,000',
    // F2 edge case "/meta.json 404": the counts are shown as unknown, not left out.
    unknown: 'unknown',
    unknownTitle: 'The store didn’t report this.',
    saveFailed: 'This visit couldn’t be saved to your history.',
  },
  // Theme (SRS F3). The label wording is part of the requirement: never "is <name>", and nothing
  // that hints at licensing.
  theme: {
    heading: 'Theme',
    reports: (name: string, version?: string) =>
      version === undefined ? `Reports itself as ${name}` : `Reports itself as ${name} ${version}`,
    named: (name: string) => `Theme named ‘${name}’`,
    themeStore: (name: string, developer: string) => `Theme Store theme: ${name} by ${developer}`,
    themeStoreLink: 'Theme Store page',
    unlisted: (id: number) => `Theme Store id ${id}, not in our theme list yet`,
    outside: 'Installed outside the Theme Store',
    custom: 'Custom theme (publishes no theme information)',
    renamed: (name: string) => `Renamed copy: ‘${name}’`,
    update: (from: string, to: string) => `Update available: v${from} → v${to}`,
    notLive: (role?: string) =>
      role === undefined ? 'Not the live theme' : `Not the live theme (role: ${role})`,
    headless: 'Headless — no Online Store theme',
    served: 'Theme served to this browser',
    listSource: 'theme list',
    listSourceTitle: (checkedAt: string) => `Source: our theme list, checked ${checkedAt}`,
  },
  // Apps and services on a store page (SRS F4).
  apps: {
    heading: 'Apps and services',
    onlyStorefront: 'Only apps that add code to the storefront can be detected.',
    headless: 'Limited: headless store',
    headlessDetail: 'Shopify’s app blocks aren’t used on this kind of store.',
    looking: 'Looking for apps on this page…',
    lookingAgain: 'Looking again…',
    secondLook: 'Looking again in a few seconds, for apps that load late.',
    failed: 'Store Scan couldn’t look for apps on this page.',
    lastFailed: (time: string): string =>
      `The page couldn’t be read again. This is what it showed at ${time}.`,
    /** `others`: how many other pages of the store were read too. */
    readAt: (time: string, others: number): string =>
      others === 0
        ? `Read at ${time}, from this page only.`
        : others === 1
          ? `Read at ${time}, from this page and 1 other.`
          : `Read at ${time}, from this page and ${others} others.`,
    count: (n: number, others: number): string => {
      const where = others === 0 ? 'on this page' : 'on the pages read';
      if (n === 0) return `Nothing from our app list was found ${where}.`;
      return n === 1
        ? `1 app or service found ${where}.`
        : `${n} apps and services found ${where}.`;
    },
    otherPage: { home: 'home page', product: 'product page', collection: 'collection page' },
    onOther: (page: string): string => `on the ${page}`,
    othersHint:
      'Some apps load only on other pages. This asks the store for up to three: home, a product and a collection.',
    readOthers: 'Look at other pages too',
    readMissing: 'Try the other pages again',
    othersDone: 'Other pages looked at',
    readingOthers: 'Reading other pages of this store…',
    otherRead: (page: string, path: string, time: string): string =>
      `Also read: ${page} ${path}, at ${time}`,
    otherMissed: (page: string, why: string): string => `Not read: ${page}. ${why}`,
    missed: {
      'no-link': 'No link to one was found.',
      redirected: 'The store sends that address elsewhere.',
      'not-there': 'The store says it isn’t there.',
      failed: 'It couldn’t be loaded.',
      password: 'The store asked for a password.',
      blocked: 'The store stopped Store Scan.',
      busy: 'The store asked Store Scan to wait.',
      offline: 'This computer is offline.',
      'access-ended': 'Click the icon on the store again, then try the other pages again.',
    },
    listSize: (n: number): string =>
      n === 1 ? 'Our app list holds 1 entry so far.' : `Our app list holds ${n} entries so far.`,
    by: (maker: string): string => `by ${maker}`,
    byShopify: 'by Shopify',
    storeLink: 'App Store page',
    storeLinkFor: (name: string): string => `${name}: Shopify App Store page`,
    category: {
      'email-sms': 'Email and SMS',
      reviews: 'Reviews',
      chat: 'Chat',
      'page-builder': 'Page builder',
      subscriptions: 'Subscriptions',
      loyalty: 'Loyalty and rewards',
      upsell: 'Upsell',
      search: 'Search',
      currency: 'Currency',
      forms: 'Forms',
      consent: 'Cookie consent',
      tracking: 'Tracking',
      other: 'Other',
    },
    confidence: { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' },
    confidenceTitle: {
      high: 'Two or more kinds of evidence.',
      medium: 'One strong kind of evidence.',
      low: 'One weak kind of evidence: it may be code left by an app that was removed.',
    },
    leftover: 'may be leftover',
    evidence: {
      address: 'Script or file',
      extension: 'App extension file',
      'script-tag': 'Listed in Shopify’s app scripts',
      global: 'Name in the page',
      marker: 'Element in the page',
      pixel: 'In Shopify’s sandbox for tracking code',
    },
    unrecognised: (n: number): string => `Unrecognised (${n})`,
    unrecognisedDetail: 'Code from outside the theme that our app list doesn’t know.',
    unrecognisedKind: {
      extension: 'App extension',
      'script-host': 'Scripts from',
      'app-pixel': 'App pixel',
      'custom-pixel': 'Custom pixel',
    },
    pixelDetail:
      'A pixel is code that tracks visitors. Its number doesn’t say which app it belongs to; a custom pixel was added by the store itself.',
    exportHint:
      'You can save this list to a file and send it to us, so our app list can grow. The file leaves out the store’s name and only counts pixels. Look through it before you send it: an address may still tell something about the store. Store Scan sends nothing.',
    export: 'Save this list to a file',
    exporting: 'Saving…',
    exported: (name: string): string =>
      `Saved. Unless you chose another place, it is in Downloads, under StoreScan: ${name}`,
    exportCancelled: 'Nothing was saved.',
    exportFailed: 'Chrome couldn’t save the file. Try again.',
    saveFailed: 'The apps found couldn’t be saved to your history.',
    truncated: 'A page was too large to read in full; some apps may be missing.',
    cookies: 'Some apps may load only after you accept cookies. After that, scan again.',
    scanAgain: 'Scan again',
  },
  // History (SRS F13, F14 "Keep a history of stores I open").
  history: {
    heading: 'History',
    keep: 'Keep a history of stores I open',
    off: 'Nothing is saved while this is off.',
    count: (n: number): string => (n === 1 ? '1 store saved.' : `${n} stores saved.`),
    delete: 'Delete all history',
    confirm: 'Delete every saved store and profile? This can’t be undone.',
    confirmDelete: 'Delete',
    cancel: 'Cancel',
    deleting: 'Deleting…',
    waiting: 'Waiting for a running scan or export to finish, then deleting…',
    deleted: 'History deleted.',
    failed: 'History couldn’t be changed. Try again.',
    uninstall: 'Uninstalling Store Scan deletes all history.',
  },
  // The app and theme list and its updates (SRS F15), in the panel and on the welcome page (F0).
  appList: {
    heading: 'App list',
    inUse: (version: number, day: string, apps: number, themes: number): string =>
      `Version ${version} of ${day}: ${apps} apps and ${themes} themes.`,
    bundled: 'It came with Store Scan.',
    updated: (when: string): string => `Downloaded ${when}.`,
    nextTime: (inUse: number): string =>
      `It’s used from the next time you open Store Scan; until then, version ${inUse} is.`,
    notSetUp: 'Updates aren’t set up in this version: the list changes when Store Scan does.',
    question: 'Keep the app list up to date?',
    allow: 'Allow app-list updates',
    what: (host: string): string =>
      `When you open Store Scan, at most once a week, it asks ${host} for a newer list of apps and themes. Nothing about you or the stores you open is sent. ${host} sees your IP address, the time, and that Store Scan asked.`,
    later: 'Off unless you tick it. You can change it any time under “App list” in the panel.',
    checkNow: 'Check now',
    checking: 'Checking…',
    offline: 'You’re offline. Nothing was checked.',
    failed: 'That didn’t work. Try again.',
    never: 'Not checked yet.',
    last: (when: string, result: string): string => `Last check, ${when}: ${result}`,
    result: {
      unfinished: 'it didn’t finish.',
      current: 'this is the newest list.',
      updated: 'a newer list was downloaded.',
      unreachable: 'the list couldn’t be downloaded. The one in use stays.',
      unsaved: 'the new list couldn’t be saved. The one in use stays.',
      malformed: 'rejected, the file couldn’t be read. The list in use stays.',
      key: 'rejected, signed with a key this version doesn’t know. The list in use stays.',
      signature: 'rejected, its signature is invalid. The list in use stays.',
      older: 'rejected, it isn’t newer than the list in use.',
      incompatible: 'the new list needs another version of Store Scan. The one in use stays.',
      content: 'rejected, its content isn’t valid. The list in use stays.',
    },
  },
  signal: {
    'store-object': 'Shopify’s storefront object (Shopify.shop)',
    'password-page': 'Shopify’s store password page',
    oxygen: 'Files from Shopify’s Oxygen hosting',
    'shopify-scripts': 'Shopify’s storefront scripts',
    'shopify-analytics': 'Shopify’s analytics',
    'consent-api': 'Shopify’s cookie-consent API',
    'cdn-files': 'Store files on Shopify’s CDN',
    'myshopify-address': 'A myshopify.com address in the page’s links or scripts',
    'buy-button': 'Shopify’s Buy Button script',
  },

  // Catalog load (SRS F5; docs/DESIGN.md §6.4, §12.3).
  catalog: {
    heading: 'Products',
    load: 'Load all products',
    loading: 'Loading products…',
    prefixLegend: 'Which prices and language',
    prefixViewing: (prefix: string): string => `As you’re viewing (${prefix})`,
    prefixRoot: 'Store default (root)',
    prefixRootHint: 'The store default is recommended when moving a store.',
    requestMode: 'Loaded as a public visitor: no cookies, no sign-in.',
    overCap:
      'The store reports more products than Shopify lists this way (25,000). Loading stops at 25,000; the other ways to list the rest come in a later build.',
    readerOff:
      'Shopify’s answer for the product list changed — loading products is off for now. Close and reopen the panel to try again.',
    queued: 'Waiting for another scan to finish first.',
    startFailed: 'The load couldn’t start. Try again.',
    newerJob: 'Made by a newer Store Scan. Update Store Scan to resume it.',
    latest: 'Latest load',
    count: (received: number, reported: number | null): string =>
      reported === null
        ? `${received.toLocaleString()} products loaded.`
        : `${received.toLocaleString()} of ${reported.toLocaleString()} products loaded (the count is the store’s own).`,
    complete: 'Complete: every page was read.',
    incomplete: 'Incomplete — see below.',
    inProgress: 'Not finished yet.',
    currency: (code: string): string => `Public prices in ${code}.`,
    currencyUnconfirmed: 'Currency not confirmed.',
    browsingIn: (viewing: string, prices: string): string =>
      `You’re browsing in ${viewing}; public prices are in ${prices}.`,
    market: (prefix: string): string =>
      prefix === '/' ? 'Store default (root).' : `Market or language: ${prefix}`,
    times: (started: string, finished: string): string =>
      `Started ${started}, last saved ${finished}.`,
    noProducts: 'This store publishes no products to its online store.',
    countDiffers:
      'Every page was read. The store’s own count is different: it may count products it doesn’t list to visitors in your country.',
    emptyButReported: (reported: number): string =>
      `The store reports ${reported.toLocaleString()} products, but its product list came back empty. It may not sell to your country.`,
    failedPages: (pages: readonly number[]): string =>
      `Pages that couldn’t be read: ${pages.join(', ')}.`,
    stop: {
      'last-page': '',
      'page-cap': 'Shopify lists at most 25,000 products this way; any beyond that weren’t loaded.',
      'ignored-paging': (received: number): string =>
        `The store ignored paging — loaded ${received.toLocaleString()} products.`,
      'pages-failing': 'The store stopped serving its product list; loading stopped.',
      'stopped-by-store':
        'The store stopped the load (a password page or bot protection). What was loaded is kept.',
      'format-changed': 'Shopify’s answer for the product list changed; loading stopped.',
      'product-too-large':
        'One product was too large for Shopify’s Storefront API to send; loading stopped there.',
    },
    duplicates: (n: number): string =>
      `${n.toLocaleString()} products appeared twice because the store changed during the load; each is kept once.`,
    variantsCut: (n: number): string =>
      n === 1
        ? '1 product lists exactly 250 variants; Shopify may have cut the rest.'
        : `${n.toLocaleString()} products list exactly 250 variants; Shopify may have cut the rest.`,
    warnings: (n: number): string =>
      `${n.toLocaleString()} values were left out because they weren’t in the expected format.`,
    weightsNotGrams: (n: number): string =>
      `${n.toLocaleString()} ${n === 1 ? 'weight was' : 'weights were'} left blank: given in pounds, ounces or part grams, which Shopify rounds to whole grams in a way we can’t repeat exactly.`,
    failedFiles: (n: number): string =>
      n === 1
        ? '1 of the sitemap’s product files couldn’t be read, so its products are missing.'
        : `${n.toLocaleString()} of the sitemap’s product files couldn’t be read, so their products are missing.`,
    failedProducts: (n: number): string =>
      n === 1 ? '1 product couldn’t be read.' : `${n.toLocaleString()} products couldn’t be read.`,
    enrichment: {
      heading: 'Barcodes and weights',
      checked: (checked: number, listed: number, time: string): string =>
        `${checked.toLocaleString()} of ${listed.toLocaleString()} chosen products read from their own product data, last at ${time}.`,
      filled: (barcodes: number, grams: number, tracking: number): string =>
        `Filled in: ${barcodes.toLocaleString()} ${barcodes === 1 ? 'barcode' : 'barcodes'}, ${grams.toLocaleString()} ${grams === 1 ? 'weight' : 'weights'}, ${tracking.toLocaleString()} stock ${tracking === 1 ? 'tracker' : 'trackers'} — only where the list had none.`,
      none: 'The store’s product data had nothing the list lacked.',
      priceDiffers: (n: number): string =>
        `${n.toLocaleString()} ${n === 1 ? 'product has' : 'products have'} a different price in its own product data; the list’s price is kept.`,
      changed: (n: number): string =>
        `${n.toLocaleString()} ${n === 1 ? 'product has' : 'products have'} other variants than when the list was loaded: load it again for the current ones.`,
      replaced: (n: number): string =>
        `${n.toLocaleString()} ${n === 1 ? 'handle now names' : 'handles now name'} another product: nothing was taken from ${n === 1 ? 'it' : 'them'}.`,
      notFound: (n: number): string =>
        `${n.toLocaleString()} ${n === 1 ? 'product is' : 'products are'} no longer in the store under this market.`,
      failed: (n: number): string =>
        `${n.toLocaleString()} ${n === 1 ? 'product' : 'products'} couldn’t be read.`,
      stop: {
        'products-failing': 'Stopped early: the store stopped answering for its products.',
        'stopped-by-store': 'Stopped early: the store stopped answering.',
      },
      unfinished: (left: number): string =>
        `${left.toLocaleString()} chosen ${left === 1 ? 'product' : 'products'} not read yet.`,
    },
    otherCurrency: (n: number, currency: string | null): string =>
      `${n.toLocaleString()} ${n === 1 ? 'product was' : 'products were'} priced in another currency${
        currency === null ? '' : ` than this load’s (${currency})`
      } and left out, so one load never mixes currencies.`,
    variantsUnread: (n: number): string =>
      n === 1
        ? '1 product has more variants than could be read.'
        : `${n.toLocaleString()} products have more variants than could be read.`,
    listed: (n: number): string => `The sitemap lists ${n.toLocaleString()} products.`,
    source: {
      'products.json': 'Read from the store’s product list.',
      'product.js': 'Read one by one from the store’s sitemap. Prices with two decimals.',
      'storefront-graphql':
        'Read through Shopify’s Storefront API. Not in the store’s own order. Prices with two decimals.',
      'collection-products.json': 'Read from the collection’s product list, in its own order.',
    },
    fallback: {
      heading: 'Other ways to load',
      why: 'The store’s product list didn’t work here. Shopify offers two other ways in:',
      graphql: 'Load through the Storefront API',
      graphqlHint: 'Shopify’s public API: many products a request, with barcodes.',
      sitemap: 'Load from the sitemap',
      sitemapHint: 'The products the store’s sitemap lists, one request each.',
      askRule: 'Each asks you first before it makes more than 50 requests.',
      readerOff: 'Shopify’s answer changed for this way — it’s off until the panel reopens.',
    },
    ask: {
      pages: (
        requests: number | null,
        perRequest: number | null,
        minutes: number | null,
      ): string =>
        requests === null
          ? `The store doesn’t say how many products it has, so the number of requests can’t be told${
              perRequest === null
                ? ''
                : `: each reads up to ${perRequest.toLocaleString()} products`
            }.`
          : `This needs about ${requests.toLocaleString()} more requests${
              minutes === null ? '' : `, about ${minutes.toLocaleString()} min at the pace so far`
            }.`,
      files: (requests: number): string =>
        `Reading the sitemap needs ${requests.toLocaleString()} more requests, then one for each product.`,
      products: (requests: number, minutes: number | null): string =>
        `This needs ${requests.toLocaleString()} more requests, one for each product${
          minutes === null
            ? ''
            : ` — up to about ${minutes.toLocaleString()} min at the pace so far`
        }.`,
      enrichment: (requests: number, minutes: number | null): string =>
        `Adding barcodes and weights needs ${requests.toLocaleString()} more requests, one for each product${
          minutes === null ? '' : ` — about ${minutes.toLocaleString()} min at the pace so far`
        }. To ask for fewer, cancel, then filter or select products and start again.`,
      collections: (requests: number, collections: number, minutes: number | null): string =>
        `Reading which products each collection holds needs about ${requests.toLocaleString()} more requests for ${collections.toLocaleString()} collections — one for every 250 products in each, as the store counts them${
          minutes === null ? '' : `, about ${minutes.toLocaleString()} min at the pace so far`
        }.`,
      continue: 'Continue',
    },
  },
  collections: {
    heading: 'Collections',
    load: 'Load the collection list',
    loading: 'Loading collections…',
    readerOff:
      'Shopify’s answer for the collection list changed — loading collections is off for now. Close and reopen the panel to try again.',
    latest: 'Latest list',
    count: (received: number, reported: number | null): string =>
      reported === null
        ? `${received.toLocaleString()} collections listed.`
        : `${received.toLocaleString()} of ${reported.toLocaleString()} collections listed (the count is the store’s own).`,
    none: 'This store lists no collections to visitors.',
    countDiffers:
      'Every page was read. The store’s own count is different: it also counts collections it doesn’t list to visitors.',
    onlyListed:
      'Only the collections the store lists are here, not ones it links only from its menus or sitemap.',
    stop: {
      'last-page': '',
      'page-cap':
        'Shopify lists at most 25,000 collections this way; any beyond that weren’t loaded.',
      'ignored-paging': (received: number): string =>
        `The store ignored paging — loaded ${received.toLocaleString()} collections.`,
      'pages-failing': 'The store stopped serving its collection list; loading stopped.',
      'stopped-by-store':
        'The store stopped the load (a password page or bot protection). What was loaded is kept.',
      'format-changed': 'Shopify’s answer for the collection list changed; loading stopped.',
      'product-too-large': '',
    },
    filter: 'Find a collection',
    shown: (shown: number, total: number): string =>
      shown === total
        ? `${total.toLocaleString()} shown.`
        : `First ${shown.toLocaleString()} of ${total.toLocaleString()} matches shown; type to narrow them.`,
    noMatch: 'No collection matches.',
    storeSays: (n: number): string => `The store says ${n.toLocaleString()} products.`,
    countHint:
      'A collection’s product count is the store’s own and is often wrong; loading counts what the collection really lists.',
    loadOne: (title: string): string => `Load products of ${title}`,
    loadOneShort: 'Load products',
    collectionReaderOff:
      'Shopify’s answer for a collection’s products changed — loading collections’ products is off for now. Close and reopen the panel to try again.',
    loaded: (received: number, complete: boolean): string =>
      `${received.toLocaleString()} products loaded${complete ? ', every page read.' : ' — incomplete.'}`,
    noProducts: 'This collection lists no products.',
    allIsCatalog:
      'On Shopify, “all” usually stands for every product: loading the product list above is the complete way to read it.',
    membership: 'Read which products each collection holds',
    membershipBusy: 'Reading which products each collection holds…',
    membershipHint:
      'Reads the collection list again, then every collection’s products: one request for every 250 products in each. It asks first when that needs more than 50 requests. The product list’s collection filter uses it, and so can the Shopify import CSV.',
    membershipHeading: 'Which products each collection holds',
    membershipRead: (read: number, collections: number): string =>
      read === collections
        ? `Every collection’s products were read (${collections.toLocaleString()}).`
        : `${read.toLocaleString()} of ${collections.toLocaleString()} collections’ products were read in full.`,
    membershipMembers: (n: number): string =>
      n === 1
        ? '1 product listed in a collection.'
        : `${n.toLocaleString()} products listed in collections, counted once per collection.`,
    membershipNotPublished: (n: number): string =>
      n === 1
        ? '1 collection isn’t published to the online store: it lists no products to visitors.'
        : `${n.toLocaleString()} collections aren’t published to the online store: they list no products to visitors.`,
    membershipGaps: (handles: string[]): string =>
      `Not read in full: ${handles.slice(0, 10).join(', ')}${handles.length > 10 ? ` and ${(handles.length - 10).toLocaleString()} more` : ''}.`,
    membershipNotReached: (n: number): string =>
      `${n.toLocaleString()} collections weren’t reached: the run stopped first.`,
    membershipStop: {
      'stopped-by-store':
        'The store stopped the run (a password page or bot protection). What was read is kept.',
      'format-changed': 'Shopify’s answer for a collection’s products changed; the run stopped.',
      'pages-failing': 'The store stopped serving its collections’ products; the run stopped.',
    },
  },
  browse: {
    heading: 'Browse products',
    reading: 'Reading the saved products…',
    readingSoFar: (n: number): string =>
      `Reading the saved products… ${n.toLocaleString()} listed so far.`,
    readFailed: 'The saved products couldn’t be read. Close and reopen the panel to try again.',
    missing: (n: number): string =>
      `${n.toLocaleString()} saved products couldn’t be read and aren’t listed.`,
    partial: (loaded: number, reported: number | null): string =>
      reported === null
        ? `Results cover ${loaded.toLocaleString()} products loaded so far.`
        : `Results cover ${loaded.toLocaleString()} of ~${reported.toLocaleString()} products loaded so far.`,
    shown: (shown: number, total: number): string =>
      `${shown.toLocaleString()} of ${total.toLocaleString()} products shown.`,
    noMatch: 'No product matches.',
    noMatchYet: 'No product matches yet — the load isn’t finished, so this isn’t the whole store.',
    nothingYet: 'No products saved yet — the load isn’t finished.',
    search: 'Search products',
    searchHint: 'Title, handle, vendor, type, tags or SKU; accents and capitals don’t matter.',
    sort: 'Sort',
    sorts: {
      store: 'Store order',
      collection: 'Collection order',
      'created-new': 'Newest created',
      'created-old': 'Oldest created',
      'published-new': 'Newest published',
      'published-old': 'Oldest published',
      'price-low': 'Price, low to high',
      'price-high': 'Price, high to low',
      title: 'Title, A to Z',
      discount: 'Biggest discount',
      variants: 'Most variants',
    },
    filters: (on: number): string => (on === 0 ? 'Filters' : `Filters (${on.toLocaleString()} on)`),
    clearFilters: 'Clear filters',
    collection: 'Collection',
    collectionNone:
      'To filter by collection, read which products each collection holds (under Collections, below).',
    collectionAsOf: (time: string): string => `Collections as read at ${time}.`,
    collectionNotLoaded: (n: number): string =>
      n === 1
        ? '1 product a collection lists isn’t in this product list.'
        : `${n.toLocaleString()} products the collections list aren’t in this product list.`,
    any: 'Any',
    vendor: 'Vendor',
    productType: 'Product type',
    tag: 'Tag',
    availability: 'Available to buy',
    availabilityYes: 'A variant is available to buy',
    availabilityNo: 'No variant is available to buy',
    priceMin: 'Lowest price',
    priceMax: 'Highest price',
    priceHint: 'Matches when any variant’s price is in range. Type a price like 1500 or 64.80.',
    priceInvalid: 'Not a price: type digits, with a point before any decimals. Ignored for now.',
    onSale: 'On sale (compare-at price above the price)',
    discountMin: 'Discount at least (%)',
    createdFrom: 'Created from',
    createdTo: 'Created until',
    publishedFrom: 'Published from',
    publishedTo: 'Published until',
    dateHint: 'Dates are the day the store’s own records write.',
    variants: 'Variants',
    variantsOne: 'One variant',
    variantsSeveral: 'More than one',
    images: 'Images',
    imagesNone: 'No images',
    imagesSome: 'At least one',
    imagesSeveral: 'More than one',
    untitled: '(no title)',
    imageUnavailable: 'Preview not available',
    money: (amount: string, currency: string | null): string =>
      currency === null ? `${amount} (currency not confirmed)` : `${currency} ${amount}`,
    priceRange: (min: string, max: string, currency: string | null): string =>
      currency === null ? `${min}–${max} (currency not confirmed)` : `${currency} ${min}–${max}`,
    noPrice: 'No price given',
    availabilityOf: {
      available: 'Available to buy',
      'not-available': 'Not available to buy',
      unknown: 'Availability not given',
    },
    discount: (percent: number): string => `up to ${percent.toLocaleString()}% off`,
    select: (title: string): string => `Select ${title}`,
    selectShown: (n: number): string => `Select all ${n.toLocaleString()} shown`,
    clearSelection: 'Clear selection',
    selected: (n: number): string =>
      n === 1 ? '1 product selected.' : `${n.toLocaleString()} products selected.`,
    enrich: {
      selected: (n: number): string =>
        `Add barcodes and weights to the ${n.toLocaleString()} selected ${n === 1 ? 'product' : 'products'}`,
      shown: (n: number): string =>
        `Add barcodes and weights to the ${n.toLocaleString()} ${n === 1 ? 'product' : 'products'} shown`,
      hint: (n: number, askAbove: number): string =>
        `Reads each product’s own data from the store: ${n.toLocaleString()} ${n === 1 ? 'request' : 'requests'}, one per product, at the store’s polite pace. It fills barcodes, and weights and stock tracking where the list has none; prices are only compared. Above ${askAbove.toLocaleString()} products it asks first — filter or select products to ask for fewer.`,
      busy: 'Wait for the store’s current job to finish.',
      readerOff:
        'Adding barcodes and weights is off until the panel reopens: the store’s product data changed shape.',
      queued: 'Waiting for the store’s current job to finish.',
      startFailed: 'Adding barcodes and weights couldn’t start. Try again.',
    },
    selectionDropped: (n: number): string =>
      n === 1
        ? '1 selected product is no longer in the store’s list and was taken out of the selection.'
        : `${n.toLocaleString()} selected products are no longer in the store’s list and were taken out of the selection.`,
    detail: {
      back: 'Back to the list',
      readFailed: 'This product couldn’t be read.',
      handle: (handle: string): string => `Handle: ${handle}`,
      vendor: (vendor: string): string => `Vendor: ${vendor}`,
      productType: (type: string): string => `Product type: ${type}`,
      created: (day: string): string => `Created ${day} (the store’s records).`,
      published: (day: string): string => `Published ${day}.`,
      tags: 'Tags',
      noTags: 'No tags.',
      variants: 'Variants',
      option: 'Options',
      price: 'Price',
      compareAt: 'Compare-at price',
      sku: 'SKU',
      barcode: 'Barcode',
      available: 'Available to buy',
      yes: 'Yes',
      no: 'No',
      notGiven: 'Not given',
      variantsCut: 'Listed with exactly 250 variants: Shopify may have cut the rest.',
      enriched: (day: string, filled: boolean): string =>
        filled
          ? `Barcodes, weights and stock tracking filled from the product’s own data on ${day}, where the list had none.`
          : `The product’s own data, read on ${day}, had nothing the list lacked.`,
      description: 'Description',
      noDescription: 'No description.',
      plainText: 'Shown as plain text.',
      formatted: 'Formatted',
      formattedNote: (blocked: number): string =>
        'Formatted, with no scripts or links; images only from Shopify’s image CDN and this store.' +
        (blocked === 0
          ? ''
          : blocked === 1
            ? ' 1 image from another site was blocked.'
            : ` ${blocked.toLocaleString()} images from other sites were blocked.`),
      formattedFrame: 'Description, formatted',
      externalBlocked: 'external image blocked',
      storeImageUnavailable: 'image not available',
      storeImageReading: 'reading the image…',
      images: (n: number): string =>
        n === 0 ? 'No images.' : n === 1 ? '1 image.' : `${n.toLocaleString()} images.`,
      gallery: 'Images',
      imageAlt: (title: string, at: number, of: number): string =>
        `${title}, image ${at.toLocaleString()} of ${of.toLocaleString()}`,
      showAllImages: (n: number): string => `Show all ${n.toLocaleString()} images`,
    },
  },
  // Exports (SRS F8): the dialog, and the report written beside every file.
  export: {
    open: 'Export…',
    openCollection: (title: string): string => `Export ${title}…`,
    heading: 'Export',
    scope: 'Which products',
    scopes: {
      all: (n: number): string => `All loaded products (${n.toLocaleString()})`,
      filtered: (n: number): string => `Products shown, in this order (${n.toLocaleString()})`,
      selected: (n: number): string => `Selected products (${n.toLocaleString()})`,
      collection: (n: number): string =>
        `Products loaded from this collection (${n.toLocaleString()})`,
    },
    format: 'File',
    formats: {
      'shopify-csv': 'Shopify import CSV: to move products to another store',
      'analysis-csv': 'CSV for a spreadsheet: one row per variant',
      json: 'JSON: everything Store Scan holds about each product',
    },
    separator: 'Between columns',
    separators: {
      comma: 'Comma',
      semicolon: 'Semicolon, with decimal commas (64,80)',
    },
    excelHint: 'To keep SKUs and barcodes exact, open this file with Excel’s Data → From Text/CSV.',
    notForShopify: 'This file is for reading and analysis. Shopify can’t import it.',
    // The Shopify import CSV's own choices and warnings (F8, F6 "Migration warnings").
    shopify: {
      headers: 'Column names',
      headerSets: {
        legacy: 'Older names (Handle, Variant Price)',
        current: 'Current names (URL handle, Price)',
      },
      status: 'Status of the products',
      statuses: { draft: 'Draft', active: 'Active' },
      target: 'Target store currency (optional)',
      targetHint: 'Three letters, such as USD',
      unchanged:
        'Shopify imports the prices unchanged, as amounts in your target store’s own currency.',
      sameCurrency: (code: string): string => `Your target store uses ${code} too.`,
      otherCurrency: (target: string, code: string): string =>
        `Your target store uses ${target}, but these prices are in ${code}: Shopify won’t convert them.`,
      unknownCurrency: (target: string): string =>
        `Your target store uses ${target}, but the currency of these prices isn’t confirmed.`,
      drafts: 'Products arrive as drafts, not published on the online store.',
      active:
        'Status is Active: products are active in your target store as soon as they are imported. They still aren’t published on its online store.',
      handles:
        'If your target store already has products with these handles, the import replaces them when “Overwrite products with matching handles” is ticked, and empties what this file leaves blank: cost, SEO, category, tax code, stock tracking, and any barcode, weight or picture alt text that wasn’t loaded. Do a dry run in shopify-upload-tool first.',
      images:
        'Pictures stay on the source store’s address. Shopify copies them during the import, so import before they are removed there.',
      collections:
        'Automated collections can’t be copied: their rules aren’t public. This file puts products in no collection.',
      // The optional "Collection" column (F6): Shopify's own help says what an import does with it.
      collectionColumn: 'Collection for each product',
      collectionRules: {
        none: 'None',
        firstFound: 'First found: the first in the store’s list',
        mostSpecific: 'Most specific: the smallest one',
      },
      needsRun:
        'For this, Store Scan has to know which products each collection holds. Under Collections, use “Read which products each collection holds” first, or choose None here.',
      runRead: (when: string): string => `Which products each collection holds: read ${when}.`,
      placed: (rule: 'firstFound' | 'mostSpecific'): string =>
        `Shopify’s file takes one collection for each product. This one names ${rule === 'firstFound' ? 'the first collection in the store’s list that holds it' : 'the smallest collection that holds it'}.`,
      placedCreates:
        'The import creates the collections your target store doesn’t have, without conditions. Automated collections stop updating themselves that way: their rules aren’t public, so they can’t be copied.',
      placedReplaces:
        'If the import overwrites products your target store already has, each one named with a collection here is taken out of every other collection it was added to by hand.',
      placedRefused:
        'Shopify refuses a product whose collection has the name of certain collections in your target store, such as one with several product sources.',
      placedIncomplete:
        'Not every collection was read in full, so some products may be left without a collection or put in a different one.',
      translated: (prefix: string): string =>
        `Titles and descriptions are the ones shown under ${prefix}. To move a store, load it in its default language.`,
    },
    // The import check's findings, in the job's row and the report (§8.5).
    check: {
      where: (part: number | null, line: number | undefined, handle: string | undefined): string =>
        [
          ...(part === null ? [] : [`part ${part}`]),
          ...(line === undefined ? [] : [`line ${line}`]),
          ...(handle === undefined ? [] : [handle]),
        ].join(', '),
      unchecked: (part: number): string =>
        `Part ${part} couldn’t be checked, so it doesn’t count as passed.`,
      tooLarge: (part: number, handle: string): string =>
        `Part ${part} holds one product, ${handle}, over Shopify’s 15 MB file limit: Shopify will refuse this part.`,
      duplicate: (handle: string): string =>
        `Two products have the handle ${handle}: an import makes one product of them.`,
      found: (n: number): string =>
        n === 1
          ? 'The import check found 1 problem. Nothing is saved yet.'
          : `The import check found ${n.toLocaleString()} problems. Nothing is saved yet.`,
      more: (n: number): string => `… and ${n.toLocaleString()} more; the report lists them.`,
      saveAnyway: 'Save anyway — Shopify may reject these rows',
    },
    // The collection list's own export (F6 "Collections export", F8 format 4).
    collections: {
      open: 'Export the collection list…',
      heading: 'Export the collection list',
      count: (n: number): string =>
        n === 1 ? 'The 1 collection listed.' : `All ${n.toLocaleString()} collections listed.`,
      formats: {
        'analysis-csv': 'CSV for a spreadsheet: one row per collection',
        json: 'JSON: everything Store Scan holds about each collection',
      },
      loadedHint:
        '“Products loaded” is filled in for the collections whose products you have loaded, or read with “Read which products each collection holds”.',
      automated:
        'This file can’t say which collections are automated: stores don’t publish that, or the rules.',
      busy: 'Wait for the collections to finish loading.',
      report: {
        csv: 'CSV for a spreadsheet, one row per collection',
        scope: 'every collection listed',
        written: 'Collections written',
        storeCount: 'Collections the store reports (a hint only)',
        read: 'the store’s collection list (collections.json)',
        products: 'Products of each collection',
        loaded: (known: number, collections: number): string =>
          `Products loaded: known for ${known} of ${collections} collections.`,
        notLoaded: (n: number): string => `Never loaded, so blank in the file: ${n}`,
        partly: (n: number): string => `Not every product loaded: ${n}`,
        partlyOne: (handle: string, loaded: number): string => `${handle}: ${loaded} loaded`,
        differs: (n: number): string =>
          `Loaded in full, but the store’s own count is different (a hint only): ${n}`,
        differsOne: (handle: string, reported: number, loaded: number): string =>
          `${handle}: the store says ${reported}, ${loaded} loaded`,
        broken: (characters: number, collections: number): string =>
          `Broken characters written as U+FFFD: ${characters}, in collections: ${collections}`,
        control: (n: number): string =>
          `Collections with control characters, kept as they are: ${n}`,
      },
    },
    facts: 'About this data',
    prices: (currency: string): string => `Prices are in ${currency}.`,
    pricesUnconfirmed: 'The currency of the prices is not confirmed.',
    language: (prefix: string): string =>
      prefix === '/'
        ? 'Language: the store’s default.'
        : `Language: as the store shows it under ${prefix}`,
    scanned: (started: string, finished: string): string =>
      `Read from the store ${started} to ${finished}.`,
    warnings: 'Before you export',
    unfinished: 'This load isn’t finished: the file holds only what was saved so far.',
    incomplete: 'This load is incomplete.',
    anyway: 'Export anyway',
    anywayHint: 'The report beside the file says what is missing.',
    start: 'Export',
    starting: 'Exporting…',
    busy: 'Wait for the products to finish loading.',
    queued: 'Waiting for the store’s current job to finish.',
    startFailed: 'The export couldn’t start. Try again.',
    saved: (name: string): string => `Saved in your Downloads folder: ${name}`,
    report: {
      title: 'Store Scan export report',
      incomplete: (saved: number, total: number): string =>
        `Export incomplete — ${saved === 1 ? 'part 1' : `parts 1–${saved}`} of ${total} written. Don’t import these files.`,
      file: 'File',
      format: 'Format',
      formats: {
        'shopify-csv': 'Shopify import CSV',
        'analysis-csv': 'CSV for a spreadsheet, one row per variant',
        json: 'JSON',
      },
      shopifyFormat: (headers: 'legacy' | 'current', status: 'draft' | 'active'): string =>
        `Shopify import CSV, ${headers === 'legacy' ? 'older' : 'current'} column names, status ${status}`,
      separators: { comma: 'comma', semicolon: 'semicolon, with decimal commas' },
      products: 'Products written',
      ofPlanned: (written: number, planned: number): string =>
        written === planned ? String(written) : `${written} of ${planned}`,
      variants: 'Variants',
      images: 'Images',
      scope: 'Scope',
      scopes: {
        all: 'every loaded product',
        filtered: 'the products the panel showed, in that order',
        selected: 'the products selected in the panel',
        collection: 'one collection’s products, in its own order',
      },
      collection: 'Collection',
      storeCount: 'Products the store reports for it (a hint only)',
      store: 'Store',
      shopDomain: 'myshopify.com address',
      shopDomainUnknown: 'not known',
      exported: 'Exported',
      by: (version: string): string => `Store Scan ${version}`,
      extension: 'Exported by',
      started: 'Scan started',
      finished: 'Scan last saved',
      scannedBy: 'Scanned by',
      requestMode: 'Request mode',
      currency: 'Currency',
      currencyConfirmed: (code: string): string => `${code}, confirmed by the store’s cart`,
      currencyUnconfirmed: (code: string | null): string =>
        code === null ? 'not confirmed' : `${code}, not confirmed`,
      language: 'Market and language',
      languageRoot: 'the store’s default (/)',
      read: 'Read from',
      complete: 'Completeness',
      nothingMissing: 'Complete: every page was read, nothing is known to be missing.',
      missing: (n: number): string =>
        `${n} asked for ${n === 1 ? 'is' : 'are'} no longer in the saved data and not in the file.`,
      // Why values were left out, by the reader's own reason (F8 "skipped fields (and why)").
      skipped: {
        'product-without-id': 'Products without an id',
        'collection-without-id': 'Collections without an id or a handle',
        'variant-without-id': 'Variants without an id',
        'price-not-decimal': 'Prices that aren’t plain decimal numbers',
        'grams-out-of-range': 'Weights outside the possible range',
        'wrong-type': 'Values of the wrong type',
      },
      cut: (n: number): string => `Products cut off at 250 variants: ${n}`,
      enrichment: 'Barcodes and weights',
      text: 'Text that needs care',
      textFine: 'Nothing found.',
      invisible: (n: number): string =>
        `Titles with invisible characters (U+2060 to U+2064), written as they are: ${n}`,
      broken: (characters: number, products: number): string =>
        `Broken characters written as U+FFFD: ${characters}, in products: ${products}`,
      control: (n: number): string => `Products with control characters, kept as they are: ${n}`,
      more: (n: number): string => `… and ${n} more`,
      placing: 'Collection of each product',
      placingRead: (at: string): string => `Read from the store, finished: ${at}`,
      placingUsed: (n: number): string => `Collections named in the file: ${n}`,
      placingOne: (title: string, handle: string, products: number): string =>
        `${title} (${handle}): ${products} ${products === 1 ? 'product' : 'products'}`,
      placingNone: (n: number): string => `Products in no collection, so left blank: ${n}`,
      placingShared: (n: number): string =>
        `Names shared by several collections, which an import makes into one: ${n}`,
      parts: 'Files',
      part: (n: number, products: number, bytes: number): string =>
        `Part ${n}: ${products} ${products === 1 ? 'product' : 'products'}, ${bytes} bytes`,
      importCheck: 'Import check',
      checkedBy: (commit: string): string =>
        `Checked with the rules of shopify-upload-tool, commit ${commit.slice(0, 7)}.`,
      noErrors: 'No errors found.',
      errors: (n: number): string => `Errors: ${n}`,
      checkWarnings: (n: number): string => `Warnings: ${n}`,
      savedAnyway: 'You chose “Save anyway”.',
      moreOptions: (n: number): string =>
        `Products with more than 3 options, the rest left out: ${n}`,
      largeImages: (n: number): string =>
        `Pictures larger than 5000 × 5000 pixels, which Shopify doesn’t import: ${n}`,
      formulaLike: (n: number): string =>
        `Cells starting with = + - or @, written as they are. A spreadsheet may run them as formulas: ${n}`,
      staysWithSource: 'What stays with the source store',
      sourceLinks: (n: number): string => `Links in descriptions to the source store: ${n}`,
      sourceImages: (n: number): string =>
        `Pictures in descriptions on the source store’s addresses: ${n}`,
      imagesHosted:
        'Every picture address in this file is the source store’s. Shopify copies the products’ pictures during the import; pictures inside descriptions keep their address. One the source store removes before then is lost, so save the pictures first.',
      warnings: 'Warnings shown before the export',
      noWarnings: 'None.',
      anyway: 'You chose “Export anyway”.',
    },
  },

  jobs: {
    heading: 'Jobs',
    exportAs: (format: 'shopify-csv' | 'analysis-csv' | 'json'): string =>
      ({
        'shopify-csv': 'Export: Shopify import CSV',
        'analysis-csv': 'Export: CSV for a spreadsheet',
        json: 'Export: JSON',
      })[format],
    catalog: 'Product list',
    catalogGraphql: 'Product list (Storefront API)',
    catalogSitemap: 'Product list (sitemap)',
    exportList: (format: 'analysis-csv' | 'json'): string =>
      format === 'json' ? 'Export: collection list, JSON' : 'Export: collection list, CSV',
    collectionsList: 'Collection list',
    membership: 'Which products each collection holds',
    enrich: 'Barcodes and weights',
    collection: (title: string): string => `Collection: ${title}`,
    progress: (done: number, total: number | undefined, unit: string): string => {
      const what = unit === 'collections' ? 'collections' : 'products';
      return total === undefined
        ? `${done.toLocaleString()} ${what}`
        : `${done.toLocaleString()} of ${total.toLocaleString()} ${what}`;
    },
    state: {
      queued: 'Waiting to start',
      running: 'Running',
      paused: 'Paused',
      completed: 'Finished',
      completed_with_gaps: 'Finished with gaps',
      failed: 'Didn’t finish',
      cancelled: 'Cancelled',
    },
    reason: {
      'user-paused': 'You paused it.',
      'user-cancelled': 'You cancelled it.',
      'panel-closed': 'The panel was closed.',
      'store-limiting': 'The store is limiting us.',
      offline: 'You’re offline.',
      'disk-full': 'Not enough disk space for Store Scan’s data.',
      'db-upgrade': 'Store Scan is updating its data in another window.',
      'worker-crashed': 'A background task stopped.',
      'tab-hidden': 'Its tab is hidden.',
      'tab-closed': 'Its tab was closed.',
      'access-ended': 'Store Scan lost access to the store when the tab left it.',
      'stopped-by-store': 'The store stopped it (a password page or bot protection).',
      'not-resumed-in-time': 'Not resumed in time.',
      'older-version': 'Made by an older Store Scan.',
      'data-deleted': 'Its data was deleted.',
      'catalog-unavailable': 'The store’s product list couldn’t be read.',
      'needs-approval': 'Waiting for your OK before it makes more requests.',
      'graphql-unavailable': 'Shopify’s Storefront API gave no product list for this store.',
      'sitemap-unavailable': 'The store’s sitemap couldn’t be read.',
      'collections-unavailable': 'The store’s collection list couldn’t be read.',
      'collection-unavailable': 'This collection’s product list couldn’t be read.',
      'collection-not-published':
        'This collection isn’t published to the online store, so it has no public product list.',
      'format-changed': 'Shopify’s answer changed.',
      finished: '',
      'finished-with-gaps': 'Something is missing — see the load’s report.',
      'nothing-saved': 'Nothing was saved.',
      // The row says what was found instead (§8.5).
      'import-errors': '',
      'download-failed':
        'Chrome didn’t save the file. Its Downloads page says why; then export again.',
    },
    resumeAt: (time: string): string => `Resumes by itself at ${time} if the panel stays open.`,
    accessHint: 'Go back to the store and click the Store Scan icon, then Resume.',
    pause: 'Pause',
    resume: 'Resume',
    startAgain: 'Start again',
    exportGaps: 'Something is missing — see the export’s report.',
    start: 'Start',
    cancel: 'Cancel',
  },

  // Start-up (docs/DESIGN.md §4.6, §7.3; SRS F0).
  starting: 'Starting…',
  dbBlocked: 'Close Store Scan in your other windows to finish updating.',
  dbReloadNeeded: 'Store Scan was updated in another window. Close and reopen this panel.',
  newerData: (madeBy: string | null): string =>
    madeBy === null
      ? 'This data was made by a newer Store Scan. Install that version or newer.'
      : `This data was made by a newer Store Scan (version ${madeBy}). Install that version or newer.`,
  newerDataDetail: 'Nothing was changed or deleted. No jobs will start in this version.',
  upgradeFailed: 'Data upgrade failed — export your history.',
  upgradeFailedDetail:
    'Your data is unchanged and open read-only. The history export arrives in a later build.',
  startFailed: 'Store Scan couldn’t start. Close and reopen this panel.',
  createFailed: 'Store Scan couldn’t create its local data store.',
  createFailedDetail: 'Close and reopen this panel to try again.',

  // Welcome page (SRS F0, B1).
  welcomeTitle: 'Welcome to Store Scan',
  welcomeNoticeTitle: 'Before you start',
  welcomeNotice:
    'Use Store Scan for research, or for stores you own or have permission to copy. Product text and photos are the store owner’s copyright.',
  welcomePrivacy:
    'Everything Store Scan reads stays in your browser: it has no server and collects nothing.',
  welcomeHowTitle: 'How to use it',
  welcomeSteps: [
    'Open a store or any web page.',
    'Click the Store Scan icon in the toolbar. The keyboard shortcut, if Chrome assigned one, and “Scan with Store Scan” in the right-click menu do the same.',
    'The side panel opens and shows what Store Scan can read on that page.',
  ],
  welcomeClose: 'You can close this tab.',
} as const;
