// Every UI string in one English catalogue, so translation is possible later (SRS B8).
import { COUNT_CAP } from './limits';

const number = (n: number): string => n.toLocaleString();
const requests = (n: number): string => (n === 1 ? '1 request' : `${number(n)} requests`);
const products = (n: number): string => (n === 1 ? '1 product' : `${number(n)} products`);
const collections = (n: number): string => (n === 1 ? '1 collection' : `${number(n)} collections`);
/** What is saved of stores: `2 stores with 5 visits and 3 loads`. */
const savedOf = ({
  stores,
  visits,
  loads,
}: Record<'stores' | 'visits' | 'loads', number>): string => {
  const of = (n: number, one: string): string => (n === 1 ? `1 ${one}` : `${number(n)} ${one}s`);
  return `${of(stores, 'store')} with ${of(visits, 'visit')} and ${of(loads, 'load')}`;
};
/** Which of two compared loads misses something. */
const gapsIn = (before: boolean, after: boolean): string =>
  before && after
    ? 'Both loads have gaps'
    : before
      ? 'The earlier load has gaps'
      : 'The later load has gaps';

/** Sizes as Chrome's downloads show them: thousands, not 1,024s. */
function sizeText(bytes: number): string {
  if (bytes < 1_000_000) return `${number(Math.ceil(bytes / 1000))} KB`;
  if (bytes < 1_000_000_000) return `${number(Math.round(bytes / 100_000) / 10)} MB`;
  return `${number(Math.round(bytes / 100_000_000) / 10)} GB`;
}

function timeText(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes <= 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} minutes`;
  return `${number(Math.round(minutes / 6) / 10)} hours`;
}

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
    'There is no store data to read here, but you can save this page’s images and take screenshots below.',
  signalsChecked: 'Signals checked — none found',
  topFrameOnly: 'Store Scan reads the page’s top frame only, not pages embedded in it.',
  partialReading: 'The page was too large to read in full; some signals may have been missed.',
  buyButton: 'Site with a Shopify Buy Button',
  buyButtonDetail: 'This site embeds products from a Shopify store; it isn’t a store itself.',
  buyButtonShop: (shop: string): string => `Linked store: ${shop}`,
  shopifyAdmin: 'This is the Shopify admin. Open the storefront to scan.',
  themeEditor: 'You’re in the theme editor. Open the storefront to scan.',
  shopifyShop: (shop: string): string => `Store address: ${shop}`,
  signalsFound: 'What points to Shopify',
  // The tabs of a store's view (DESIGN §12.5).
  sections: {
    label: 'Parts of this store',
    names: {
      overview: 'Overview',
      products: 'Products',
      collections: 'Collections',
      apps: 'Apps',
      images: 'Images',
      screenshots: 'Screenshots',
    },
    /** On a tab while a job of it runs, or waits for the user: a sign, and the same in words. */
    marks: {
      working: { sign: '…', said: '(working)', title: 'Working' },
      waiting: { sign: '!', said: '(paused)', title: 'Paused: it waits for you' },
    },
    notYet: 'This fills in once the store has answered.',
  },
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
    /** From the latest product load (F5); never the store's own age. */
    oldest: {
      label: 'Oldest product date',
      source: (products: number, complete: boolean): string => {
        const from =
          products === 1 ? 'the 1 loaded product' : `${products.toLocaleString()} loaded products`;
        return complete ? `from ${from}` : `from ${from}; some are missing`;
      },
      sourceTitle: (when: string): string =>
        `Source: the earliest creation date among the products loaded on ${when}. It isn’t the day the store was founded.`,
    },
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
    why: (n: number): string => `Evidence (${n})`,
    /** Said after it, so that each app's is told from the others'. */
    whyFor: (name: string): string => ` for ${name}`,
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
    off: 'While this is off, no visit is saved, and what you load is deleted a day after you last use it.',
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
    backup: {
      heading: 'Backup',
      about:
        'A backup is one file with every saved store, its visits and its loads: to keep, or to import on another computer. It has no password, so anyone who has the file can read it.',
      save: 'Save a backup',
      import: 'Import a backup',
      cancel: 'Cancel',
      saving: 'Saving a backup…',
      importing: 'Importing the backup…',
      stopping: 'Stopping…',
      progress: (store: number, stores: number, done: number): string =>
        `Store ${number(store)} of ${number(stores)}, ${products(done)} so far.`,
      saved: (name: string): string => `Saved in your Downloads folder: ${name}.`,
      holds: (of: Record<'stores' | 'visits' | 'loads', number>): string =>
        `It holds ${savedOf(of)}.`,
      inUse: (n: number): string =>
        n === 1
          ? 'One load was being saved at that moment, so it isn’t in the backup.'
          : `${number(n)} loads were being saved at that moment, so they aren’t in the backup.`,
      nothing: 'No store is saved yet, so there is nothing to back up.',
      saveStopped: 'Stopped. No backup was saved.',
      saveFull: 'There isn’t enough space on the disk for the backup.',
      saveFailed: 'The backup couldn’t be saved. Try again.',
      imported: (of: Record<'stores' | 'visits' | 'loads', number>): string =>
        `Imported ${savedOf(of)}.`,
      nothingNew: 'Nothing new was imported.',
      known: (n: number): string =>
        n === 1 ? 'One was here already.' : `${number(n)} were here already.`,
      damaged: (n: number): string =>
        n === 1
          ? 'One was left out: the file’s data of it is damaged.'
          : `${number(n)} were left out: the file’s data of them is damaged.`,
      products: (n: number): string =>
        n === 1
          ? '1 product was left out because the file’s data of it is damaged; its load is marked as incomplete.'
          : `${number(n)} products were left out because the file’s data of them is damaged; their loads are marked as incomplete.`,
      notABackup: 'This file isn’t a Store Scan backup, or it is damaged. Nothing was imported.',
      newer:
        'A newer Store Scan made this backup. Update Store Scan, then import it again. Nothing was imported.',
      importStopped: 'Stopped. Nothing was imported.',
      importFull: 'There isn’t enough space on the disk for this backup. Nothing was imported.',
      importFailed: 'The backup couldn’t be imported. Nothing was imported.',
    },
    counting: 'Counting the space used…',
    used: (bytes: number): string => `Saved data: about ${sizeText(bytes)}.`,
    free: (bytes: number): string => `This disk has ${sizeText(bytes)} free.`,
    low: (bytes: number): string =>
      `This disk is nearly full: ${sizeText(bytes)} free. A load stops when it fills up. Delete saved loads you no longer need, or make room on the disk.`,
    storesHeading: 'Saved stores',
    size: (bytes: number): string => `about ${sizeText(bytes)}`,
    lastUsed: (when: string): string => `Last used ${when}.`,
    sameStore: (hosts: readonly string[]): string =>
      `The same Shopify store as ${hosts.join(' and ')}, opened on another address.`,
    notListed: 'Loaded while history was off: deleted a day after you last use it.',
    keptUntil: (when: string): string => `deleted after ${when} unless you use it`,
    visitsHeading: 'Visits',
    noVisits: 'No visit saved.',
    // What a visit found changed (F13); store text is shown as it is.
    changed: {
      heading: 'What changed in this store',
      between: (before: string, found: string): string => `Between ${before} and ${found}:`,
      sinceBefore: 'Changed since the visit before:',
      theme: (before: string, after: string): string => `Theme: from ${before} to ${after}`,
      themeCopy: (name: string): string => `Another copy of the theme ${name}`,
      appSeen: (name: string): string => `App newly seen: ${name}`,
      appGone: (name: string): string => `App no longer seen: ${name}`,
      facts: {
        productCount: 'Products, by the store’s own count',
        collectionCount: 'Collections, by the store’s own count',
        name: 'Store name',
        domain: 'Domain',
        myshopifyDomain: 'myshopify.com address',
        country: 'Country',
        baseCurrency: 'Base currency',
      },
      fact: (name: string, before: string, after: string): string =>
        `${name}: from ${before} to ${after}`,
      since: (text: string, when: string): string => `${text} (last seen the other way ${when})`,
      note: 'Apps are what the pages you opened show, matched with the app list you have now.',
    },
    visit: (first: string, last: string): string =>
      first === last ? first : `${first} to ${last}`,
    visitTheme: (name: string): string => `theme ${name}`,
    visitApps: (names: readonly string[]): string =>
      names.length === 0
        ? 'no apps recognised'
        : `${names.length === 1 ? 'app' : 'apps'} ${names.join(', ')}`,
    visitProducts: (n: number): string => `${number(n)} products by the store’s count`,
    allVisits: (n: number): string => `Show all ${number(n)} visits`,
    visitsNote: 'A visit that found the same as the one before it only moves its last date.',
    loadsHeading: 'Loads',
    noLoads: 'Nothing loaded is saved.',
    load: {
      catalog: 'Product list',
      collection: (title: string): string => `Collection ${title}`,
      list: 'Collection list',
      membership: 'Which products each collection holds',
    },
    products: (n: number): string => (n === 1 ? '1 product' : `${number(n)} products`),
    collections: (n: number): string => (n === 1 ? '1 collection' : `${number(n)} collections`),
    status: { 'in-progress': 'not finished', incomplete: 'incomplete', complete: 'complete' },
    pinned: 'pinned',
    pin: 'Pin',
    unpin: 'Unpin',
    pinOne: (load: string): string => `Pin: ${load}`,
    unpinOne: (load: string): string => `Unpin: ${load}`,
    deleteOne: (load: string): string => `Delete: ${load}`,
    confirmOne: (load: string): string => `Delete this load (${load})? This can’t be undone.`,
    frees: (bytes: number): string =>
      `This frees about ${sizeText(bytes)}: products that another saved load also holds stay with it.`,
    deleteStore: 'Delete this store',
    deleteStoreOne: (host: string): string => `Delete this store: ${host}`,
    confirmStore: (host: string): string =>
      `Delete ${host} and everything saved for it? This can’t be undone. Files you exported stay.`,
    storeDeleted: (host: string): string => `${host} deleted.`,
    loadDeleted: (n: number): string => (n === 1 ? 'Load deleted.' : `${number(n)} loads deleted.`),
    keepLoads: 'Product lists kept per store',
    keepLoadsHint:
      'Store Scan offers to delete older ones, and never does it without asking. Pinned ones don’t count.',
    older: (n: number, keep: number): string =>
      `You keep ${number(keep)} product ${keep === 1 ? 'list' : 'lists'} of each store. This store has ${number(n)} older ${n === 1 ? 'one' : 'ones'}:`,
    olderLine: (when: string, n: number): string =>
      `${when}, ${n === 1 ? '1 product' : `${number(n)} products`}`,
    deleteOlder: (n: number): string =>
      n === 1 ? 'Delete the older product list' : `Delete the ${number(n)} older product lists`,
    confirmOlder: (n: number): string =>
      n === 1
        ? 'Delete this older product list? This can’t be undone. Pin it in History to keep it.'
        : `Delete these ${number(n)} older product lists? This can’t be undone. Pin one in History to keep it.`,
    willSave: (bytes: number): string =>
      `Loading saves up to about ${sizeText(bytes)} on this computer.`,
  },
  // Two saved loads compared (SRS F13). "Newly" and "no longer public", never "new" or "removed": only
  // the public store is seen.
  compare: {
    heading: 'What changed',
    once: 'Load this list again another day to see what changed in between.',
    before: 'Earlier load',
    after: 'Later load',
    option: (when: string, details: string): string => `${when}: ${details}`,
    run: 'Compare',
    running: 'Comparing…',
    progress: (done: number, of: number): string =>
      `${number(Math.min(done, of))} of ${number(of)} saved products looked at.`,
    /** Collections, and the products in each. */
    progressLists: (done: number, of: number): string =>
      `${number(Math.min(done, of))} of ${number(of)} saved entries looked at.`,
    cancel: 'Cancel',
    onlySaved: 'This reads only what is saved. The store isn’t asked for anything.',
    inUse: 'One of these loads is in use. Try again when its job is done.',
    gone: 'One of these loads isn’t saved any more.',
    failed: 'The loads couldn’t be compared. Try again.',
    otherCurrency: (before: string, after: string): string =>
      `These loads have different currencies (${before} and ${after}), so they can’t be compared.`,
    window: (from: string, to: string): string =>
      `Changes between ${from} and ${to}. When in that time each one happened isn’t known.`,
    overlap:
      'These loads ran partly at the same time, so a change can have happened during either.',
    differs: {
      market: (before: string, after: string): string =>
        `They were loaded for different markets (${before} and ${after}). Prices, texts and products can differ for that reason alone.`,
      source:
        'They were read in different ways. Only what both ways give is compared, and descriptions aren’t.',
      marketLists: (before: string, after: string): string =>
        `They were loaded for different markets (${before} and ${after}). Texts and collections can differ for that reason alone.`,
      version: (before: string, after: string): string =>
        `They were loaded by different versions of Store Scan (${before} and ${after}). A value only one of them has isn’t a change.`,
    },
    gaps: (before: boolean, after: boolean): string =>
      `${gapsIn(before, after)}, so a product in only one of them may have been missed. It shows as “not seen”.`,
    gapsLists: (before: boolean, after: boolean): string =>
      `${gapsIn(before, after)}, so a collection in only one of them may have been missed. It shows as “not seen”.`,
    members: {
      one: 'Which products each collection holds was read for only one of these loads, so that isn’t compared.',
      none: 'Which products each collection holds wasn’t read for these loads, so that isn’t compared.',
    },
    currency:
      'The currency of a load isn’t confirmed, so a price can have changed only in currency.',
    summaryProducts: (changed: number, same: number): string =>
      changed === 0
        ? `Nothing changed: ${products(same)} stayed the same.`
        : `${products(changed)} came, went or changed. ${products(same)} stayed the same.`,
    summaryCollections: (changed: number, same: number): string =>
      changed === 0
        ? `Nothing changed: ${collections(same)} stayed the same.`
        : `${collections(changed)} came, went or changed. ${collections(same)} stayed the same.`,
    cut: (n: number): string =>
      n === 1
        ? '1 product has more variants than could be read. Variants that came or went there aren’t shown.'
        : `${number(n)} products have more variants than could be read. Variants that came or went there aren’t shown.`,
    cutCollections: (n: number): string =>
      n === 1
        ? '1 collection’s products weren’t all read in both loads. Products that came or went there aren’t shown.'
        : `${number(n)} collections’ products weren’t all read in both loads. Products that came or went there aren’t shown.`,
    all: 'All changes',
    countProducts: (group: string, n: number, variants: number): string =>
      `${group}: ${products(n)}${variants === 0 ? '' : `, ${variants === 1 ? '1 variant' : `${number(variants)} variants`}`}`,
    countCollections: (group: string, n: number, inside: number): string =>
      `${group}: ${collections(n)}${inside === 0 ? '' : `, ${products(inside)}`}`,
    groups: {
      added: 'Newly public',
      gone: 'No longer public',
      inCollection: 'Now in this collection',
      outOfCollection: 'No longer in this collection',
      notSeenBefore: 'Not seen in the earlier load (a load had gaps)',
      notSeenAfter: 'Not seen in the later load (a load had gaps)',
      onlyAfter: 'Only in the later load',
      onlyBefore: 'Only in the earlier load',
      'price-down': 'Price lower',
      'price-up': 'Price higher',
      'sale-started': 'Sale started',
      'sale-ended': 'Sale ended',
      'compare-at': 'Compare-at price changed',
      unavailable: 'No longer available to buy',
      available: 'Available to buy again',
      'variants-added': 'Variants newly listed',
      'variants-gone': 'Variants no longer listed',
      'members-added': 'Products came in',
      'members-gone': 'Products went out',
      count: 'Store’s own product count changed',
      handle: 'Handle renamed',
      title: 'Title changed',
      description: 'Description changed',
      tags: 'Tags changed',
      images: 'Images changed',
      image: 'Image changed',
      details: 'Other details changed',
    },
    fields: {
      handle: 'Handle renamed',
      title: 'Title',
      vendor: 'Vendor',
      productType: 'Product type',
      options: 'Options',
      publishedAt: 'Published',
      price: 'Price',
      compareAtPrice: 'Compare-at price',
      variantName: 'Name',
      sku: 'SKU',
      barcode: 'Barcode',
      grams: 'Weight',
      inventoryManagement: 'Stock tracked by',
      requiresShipping: 'Needs shipping',
      taxable: 'Taxed',
      productsCount: 'Products, by the store’s own count',
    },
    none: 'none',
    grams: (n: number): string => `${number(n)} g`,
    fromTo: (before: string, after: string): string => `from ${before} to ${after}`,
    value: (field: string, before: string, after: string): string =>
      `${field}: from ${before} to ${after}`,
    publishedOn: (day: string): string => `published ${day}`,
    tags: (added: readonly string[], gone: readonly string[]): string =>
      [
        ...(added.length === 0 ? [] : [`Tags added: ${added.join(', ')}`]),
        ...(gone.length === 0 ? [] : [`Tags no longer there: ${gone.join(', ')}`]),
      ].join('. '),
    images: ({
      added,
      gone,
      replaced,
      moved,
    }: {
      added: number;
      gone: number;
      replaced: number;
      moved: boolean;
    }): string =>
      `Images: ${[
        ...(added === 0 ? [] : [`${number(added)} added`]),
        ...(gone === 0 ? [] : [`${number(gone)} no longer there`]),
        ...(replaced === 0 ? [] : [`${number(replaced)} replaced`]),
        ...(moved ? ['another order'] : []),
      ].join(', ')}`,
    membersAdded: (n: number): string => `${products(n)} came in`,
    membersGone: (n: number): string => `${products(n)} went out`,
    membersAddedHeading: 'Products that came in',
    membersGoneHeading: 'Products that went out',
    membersUnread:
      'Not all of its products were read in both loads, so what came in or went out isn’t shown.',
    unknownProduct: (id: string): string => `Product ${id}, which no saved product list has`,
    allMembers: (n: number): string => `Show all ${products(n)}`,
    onlyCount: (n: number): string => `The store’s own count: ${products(n)}.`,
    variantOrder: 'Variants in another order',
    variantImage: 'Another image',
    variantAdded: 'Listed now, not in the earlier load',
    variantGone: 'No longer listed',
    unnamed: '(variant without a name)',
    allVariants: (n: number): string => `Show all ${number(n)} changed variants`,
    back: 'Back to the changes',
    sameHandle:
      'Another product with the same handle is in the other load: the store may have made this one again.',
    goneHint:
      'The store may have unpublished it, archived it, or kept it for some buyers. Only the public store is seen.',
    // Saving a comparison as a file (F13 "Comparison export").
    save: {
      open: 'Save these changes as a file…',
      heading: 'Save the changes',
      which: 'Which changes',
      only: (group: string): string => `Only “${group}”`,
      formats: {
        'analysis-csv': 'CSV for a spreadsheet: one row per change',
        json: 'JSON: the same changes, for other programs',
      },
      start: 'Save',
      running: 'Saving…',
      stopped: 'Nothing was saved.',
      failed: 'The file couldn’t be saved. Try again.',
      full: 'The disk is full, so the file couldn’t be saved.',
    },
    // The file's own words, and its report's.
    file: {
      columns: {
        change: 'Change',
        productId: 'Product ID',
        collectionId: 'Collection ID',
        variantId: 'Variant ID',
        handle: 'Handle',
        title: 'Title',
        variant: 'Variant',
        field: 'Field',
        before: 'Old value',
        after: 'New value',
        currency: 'Currency',
        productHandle: 'Product handle',
        productTitle: 'Product title',
        beforeAt: 'Earlier load finished',
        afterAt: 'Later load started',
      },
      fields: {
        handle: 'Handle',
        onSale: 'On sale',
        available: 'Available to buy',
        description: 'Description',
        variantOrder: 'Order of the variants',
        image: 'Image',
        tagsAdded: 'Tags added',
        tagsGone: 'Tags no longer there',
        imagesAdded: 'Images added',
        imagesGone: 'Images no longer there',
        imagesReplaced: 'Images replaced',
        imagesMoved: 'Order of the images',
      },
      unconfirmed: 'not confirmed',
      yes: 'Yes',
      no: 'No',
    },
    report: {
      csv: 'CSV for a spreadsheet, one row per change',
      scopes: {
        products: 'what changed between two loads of the product list',
        collection: 'what changed between two loads of one collection',
        collections: 'what changed between two loads of the collection list',
      },
      changes: 'Changes',
      rows: 'Changes written',
      before: 'The earlier load',
      after: 'The later load',
      status: 'How it ended',
      holds: 'It holds',
      counts: 'What changed',
      about: 'About this comparison',
      broken: (characters: number, items: number): string =>
        `Broken characters written as U+FFFD: ${characters}, in entries: ${items}`,
      control: (n: number): string => `Entries with control characters, kept as they are: ${n}`,
    },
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
    later: 'Off unless you tick it. You can change it any time in Store Scan’s settings.',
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
    /** On a store that can't be asked now; its saved loads still show. */
    keptOnly:
      'Nothing new can be loaded from this store right now. What you loaded before is still on this computer.',
    about: 'About this load',
    requestMode: 'Loaded as a public visitor: no cookies, no sign-in.',
    overCap:
      'The store has more than 25,000 products, the most Shopify lists in one place. After those, the load goes on by itself: it looks up what is missing in the store’s sitemap and collections, and asks you first when that takes many requests.',
    readerOff:
      'Shopify’s answer for the product list changed — loading products is off for now. Close and reopen the panel to try again.',
    queued: 'Waiting for another scan to finish first.',
    startFailed: 'The load couldn’t start. Try again.',
    newerJob: 'Made by a newer Store Scan. Update Store Scan to resume it.',
    latest: 'Latest load',
    count: (received: number, reported: number | null): string =>
      reported === null
        ? `${received.toLocaleString()} products loaded.`
        : reported === COUNT_CAP
          ? `${received.toLocaleString()} products loaded (the store’s own count only says “more than 25,000”).`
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
    /** Products a collection was found to hold that this load doesn't have (F5 step 7). */
    collectionOnly: {
      count: (n: number): string =>
        n === 1
          ? '1 product was found in a collection but not in this load'
          : `${n.toLocaleString()} products were found in collections but not in this load`,
      why: 'The store may have added, hidden or deleted them in between, or this load missed them.',
      named: (title: string, handle: string): string => `${title} (${handle})`,
      unnamed: (id: string): string => `Product number ${id}`,
      where: (collections: readonly string[], when: string): string => {
        const [first = '', ...others] = collections;
        const more = others.length === 0 ? '' : ` and ${others.length.toLocaleString()} more`;
        return `in ${first}${more}, read ${when}`;
      },
      unnamedHint:
        'For a product with only a number, load its collection in the Collections tab to see what it is.',
      more: (n: number): string => `and ${n.toLocaleString()} more`,
    },
    /** `groups`: the pages by the reason each couldn't be read, in words. */
    failedPages: (groups: readonly (readonly [string, readonly number[]])[]): string =>
      `Pages that couldn’t be read: ${groups
        .map(([reason, pages]) => `${pages.join(', ')} (${reason})`)
        .join('; ')}.`,
    pageFailure: {
      'server-error': 'the store’s server had an error',
      'network-error': 'the connection failed',
      timeout: 'no answer in time',
      'unexpected-answer': 'the answer wasn’t a list we can read',
      'too-large': 'the answer was too large',
      'not-available': 'the store refused or doesn’t have it',
      redirected: 'the store sent us to another address',
    },
    stop: {
      'last-page': '',
      'page-cap': 'Shopify lists at most 25,000 products this way; any beyond that weren’t loaded.',
      'ignored-paging': (received: number): string =>
        `The store ignored paging — loaded ${received.toLocaleString()} products.`,
      'pages-failing': 'The store stopped serving its product list; loading stopped.',
      'stopped-by-store':
        'The store stopped the load (a password page or bot protection). What was loaded is kept.',
      refused:
        'The store refused to send more of its products this way (error 403). What was loaded is kept.',
      'format-changed': 'Shopify’s answer for the product list changed; loading stopped.',
      'product-too-large':
        'One product was too large for Shopify’s Storefront API to send; loading stopped there.',
    },
    /** Products past 25,000 (F5-FB). */
    beyond: {
      limit: 'Shopify lists at most 25,000 products in one place.',
      read: (fromCollections: number, fromProducts: number): string => {
        const ways = [
          ...(fromCollections > 0
            ? [`${fromCollections.toLocaleString()} from the store’s collections`]
            : []),
          ...(fromProducts > 0
            ? [`${fromProducts.toLocaleString()} one by one from its sitemap`]
            : []),
        ];
        return `Read after those: ${ways.join(', ')}. They come last in store order.`;
      },
      all: 'Every product the store’s sitemap lists is loaded.',
      missing: (n: number, named: readonly string[]): string => {
        const more = n - named.length;
        const list = `${named.join(', ')}${more > 0 ? ` and ${more.toLocaleString()} more` : ''}`;
        return `${n.toLocaleString()} ${n === 1 ? 'product' : 'products'} in the store’s sitemap ${n === 1 ? 'isn’t' : 'aren’t'} loaded: ${list}.`;
      },
      unknown:
        'The store’s sitemap couldn’t be read, so Store Scan can’t say how many products are missing.',
      collectionsUnread: (n: number): string =>
        n === 1
          ? '1 collection’s products couldn’t all be read.'
          : `${n.toLocaleString()} collections’ products couldn’t all be read.`,
    },
    duplicates: (n: number): string =>
      `${n.toLocaleString()} products appeared twice because the store changed during the load; each is kept once.`,
    variantsRead: (n: number): string =>
      n === 1
        ? '1 product has more than 250 variants, the most Shopify lists: the rest were read through its Storefront API.'
        : `${n.toLocaleString()} products have more than 250 variants, the most Shopify lists: the rest were read through its Storefront API.`,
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
        refused: 'Stopped early: the store refused the request (error 403).',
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
      defaultMarket:
        'The page doesn’t say which country it is for, so this loads the store’s default prices and language.',
      sitemap: 'Load from the sitemap',
      sitemapHint: 'The products the store’s sitemap lists, one request each.',
      askRule: (limit: number): string =>
        limit === 0
          ? 'Each asks you first, once it knows how many requests it takes.'
          : `Each asks you first before it makes more than ${requests(limit)}.`,
      readerOff: 'Shopify’s answer changed for this way — it’s off until the panel reopens.',
    },
    /** The check for products the load missed (F5 step 7). */
    check: {
      complete: 'Complete: every product the store’s sitemap lists is here.',
      none: 'Every product the store’s sitemap lists is in this load.',
      countDiffers:
        'The store’s own count is different: it may count products it doesn’t list to visitors in your country.',
      missing: (n: number, named: readonly string[]): string => {
        const more = n - named.length;
        const list = `${named.join(', ')}${more > 0 ? ` and ${more.toLocaleString()} more` : ''}`;
        return `Possibly missed: ${n.toLocaleString()}. The store’s sitemap lists ${n === 1 ? 'a product' : 'products'} this load doesn’t have: ${list}. The store may have added ${n === 1 ? 'it' : 'them'} since, or may not show ${n === 1 ? 'it' : 'them'} in this market.`;
      },
      added: (n: number): string =>
        n === 1
          ? '1 missed product was read by itself and added. It comes last in store order.'
          : `${n.toLocaleString()} missed products were read one by one and added. They come last in store order.`,
      known: (n: number): string =>
        n === 1
          ? '1 product of the sitemap was in this load already, under another address.'
          : `${n.toLocaleString()} products of the sitemap were in this load already, under other addresses.`,
      gone: (n: number): string =>
        n === 1
          ? '1 product of the sitemap has no page any more (error 404).'
          : `${n.toLocaleString()} products of the sitemap have no page any more (error 404).`,
      start: 'Check for missed products',
      again: 'Check again',
      hint: 'Compares this load with the store’s sitemap, in a few requests. When a store changes while it is being read, a product can slip between two pages.',
      checkedAt: (time: string): string => `Checked at ${time}.`,
      read: (n: number): string =>
        n === 1 ? 'Load the missed product' : `Load the ${n.toLocaleString()} missed products`,
      readHint: 'One request for each. They are added to this load.',
      startFailed: 'The check couldn’t start. Try again.',
      readFailed: 'The missed products couldn’t be loaded. Try again.',
    },
    /** A store without Shopify's online store pages (S4): one button for both ways. */
    headless: {
      how: 'Shopify’s product list isn’t available on this site. Store Scan asks Shopify’s Storefront API here once and, if that gives nothing, the site’s sitemap. Not every store like this answers.',
      askRule: (limit: number): string =>
        limit === 0
          ? 'It asks you first, once it knows how many requests it takes.'
          : `It asks you first before it makes more than ${requests(limit)}.`,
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
      variants: (requests: number, products: number, minutes: number | null): string =>
        `${products.toLocaleString()} ${products === 1 ? 'product lists' : 'products list'} exactly 250 variants, the most Shopify lists, and may have more. Reading those through Shopify’s Storefront API needs at least ${requests.toLocaleString()} more requests${
          minutes === null ? '' : `, about ${minutes.toLocaleString()} min at the pace so far`
        }. Without them the products stay as listed.`,
      beyondList: (requests: number): string =>
        `Shopify lists at most 25,000 products in one place. Finding out which ones are missing needs up to ${requests.toLocaleString()} more requests, for the store’s sitemap and its collection list. Store Scan asks you again if reading them takes many more.`,
      beyond: (
        requests: number,
        products: number | null,
        collections: number | null,
        minutes: number | null,
      ): string => {
        const time =
          minutes === null ? '' : `, about ${minutes.toLocaleString()} min at the pace so far`;
        const missing =
          products === null
            ? 'There may be more products than the first 25,000.'
            : `${products.toLocaleString()} ${products === 1 ? 'product' : 'products'} past the first 25,000 ${products === 1 ? 'is' : 'are'} still missing.`;
        return collections === null
          ? `${missing} Reading them needs ${requests.toLocaleString()} more requests, one for each${time}.`
          : `${missing} Looking through the store’s ${collections.toLocaleString()} collections needs up to about ${requests.toLocaleString()} more requests${time}. Products that are in none of them are asked for one by one after that${products === null ? ' where possible' : ', and Store Scan asks you again if there are many'}.`;
      },
      checkFiles: (requests: number): string =>
        `Checking for missed products needs ${requests.toLocaleString()} more ${requests === 1 ? 'request' : 'requests'}, one for each file of the store’s sitemap.`,
      missed: (requests: number, minutes: number | null): string =>
        `Loading the missed products needs ${requests.toLocaleString()} more ${requests === 1 ? 'request' : 'requests'}, one for each${
          minutes === null ? '' : ` — about ${minutes.toLocaleString()} min at the pace so far`
        }.`,
      continue: 'Continue',
    },
    /** What a load does after its list, while it goes on (F5-FB). */
    step: {
      beyond: 'Reading the products past the first 25,000.',
      variants: 'Reading the variants past 250 that Shopify’s list leaves out.',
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
    about: 'About this list',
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
      refused: 'The store refused to send more of its list (error 403). What was loaded is kept.',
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
      'On Shopify, “all” usually stands for every product: loading the product list, in the Products tab, is the complete way to read it.',
    membership: 'Read which products each collection holds',
    membershipBusy: 'Reading which products each collection holds…',
    membershipHint: (limit: number): string =>
      `Reads the collection list again, then every collection’s products: one request for every 250 products in each. It asks first ${limit === 0 ? 'how many that takes' : `when that needs more than ${requests(limit)}`}. The product list’s collection filter uses it, and so can the Shopify import CSV.`,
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
      refused: 'The store refused to go on (error 403). What was read is kept.',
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
      bestsellers: 'Best-selling first (the store’s sort)',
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
      'To filter by collection, read which products each collection holds first, in the Collections tab.',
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
    bestsellers: {
      heading: 'Bestsellers',
      read: 'Read the store’s best-selling order',
      readNext: 'Read the next page',
      again: 'Try again',
      reading: 'Reading the page…',
      all: 'That is every product the store’s page lists.',
      hint: 'One request: the store’s page of all products, sorted by its own best-selling sort.',
      nextHint: (perPage: number): string =>
        `One request, for about ${perPage.toLocaleString()} more.`,
      top: (n: number): string =>
        `Top ${n.toLocaleString()} by the store’s best-selling sort — not sales numbers.`,
      readAt: (pages: number, time: string): string =>
        `${pages === 1 ? '1 page' : `${pages.toLocaleString()} pages`} read, the last at ${time}.`,
      byLinks: 'Taken from the order of the product links on the page: it may be less exact.',
      notLoaded: (n: number): string =>
        n === 1
          ? '1 of them isn’t in this product list.'
          : `${n.toLocaleString()} of them aren’t in this product list.`,
      rank: (place: number): string => `No. ${place.toLocaleString()} by best-selling sort`,
      notOffered: (why: string): string =>
        `The best-selling order isn’t available for this store. ${why}`,
      notRead: (why: string): string => `The page wasn’t read. ${why}`,
      missed: {
        redirected: 'The store sends that address elsewhere.',
        'not-there': 'The store has no page of all its products.',
        'no-products': 'Its page of all products names none that Store Scan can read.',
        failed: 'It couldn’t be loaded.',
        password: 'The store asked for a password.',
        blocked: 'The store stopped Store Scan.',
        busy: 'The store asked Store Scan to wait.',
        offline: 'This computer is offline.',
        'access-ended': 'Click the icon on the store again, then try again.',
      },
    },
    stats: {
      heading: 'Statistics',
      ofAll: (n: number): string =>
        n === 1 ? 'Of the 1 loaded product.' : `Of all ${n.toLocaleString()} loaded products.`,
      ofShown: (n: number, total: number): string =>
        `Of the ${n.toLocaleString()} products shown, out of ${total.toLocaleString()} loaded.`,
      gaps: 'The load has gaps, so some of the store’s products aren’t counted.',
      nothing: 'No products to count.',
      products: 'Products',
      low: 'Lowest price',
      median: 'Median price',
      high: 'Highest price',
      priceNote: 'Each product counts once, at its lowest variant price.',
      onSale: 'On sale',
      notAvailable: 'Not available to buy',
      withoutPrice: (n: number): string =>
        n === 1 ? '1 product has no price.' : `${n.toLocaleString()} products have no price.`,
      availabilityUnknown: (n: number): string =>
        n === 1
          ? 'For 1 product the store doesn’t say whether it is available to buy.'
          : `For ${n.toLocaleString()} products the store doesn’t say whether they are available to buy.`,
      share: (n: number, of: number): string => {
        const percent = of === 0 ? 0 : (n / of) * 100;
        const text =
          percent > 0 && percent < 1
            ? 'under 1%'
            : percent > 99 && percent < 100
              ? 'over 99%'
              : `${Math.round(percent)}%`;
        return `${n.toLocaleString()} (${text})`;
      },
      vendors: 'Vendors',
      productTypes: 'Product types',
      tags: 'Tags',
      count: 'Products',
      noValues: {
        vendors: 'None of these products has a vendor.',
        productTypes: 'None of these products has a type.',
        tags: 'None of these products has a tag.',
      },
      more: (n: number): string => `${n.toLocaleString()} more`,
      without: (n: number): string =>
        n === 1 ? '1 product without one' : `${n.toLocaleString()} products without one`,
      created: 'Products created per month (store’s records)',
      createdNote:
        'When the store’s record of a product was made, not when it was launched: products imported all at once, as when a store is set up, show as one tall bar.',
      month: (month: string, n: number): string =>
        `${month}: ${n === 1 ? '1 product' : `${n.toLocaleString()} products`}`,
      most: (text: string): string => `Most in ${text}`,
      asTable: 'Every month as a table',
      monthHeading: 'Month',
      undated: (n: number): string =>
        n === 1
          ? '1 product has no creation date.'
          : `${n.toLocaleString()} products have no creation date.`,
      noDates: 'None of these products has a creation date.',
    },
    selectionDropped: (n: number): string =>
      n === 1
        ? '1 selected product is no longer in the store’s list and was taken out of the selection.'
        : `${n.toLocaleString()} selected products are no longer in the store’s list and were taken out of the selection.`,
    selectionAway: (n: number): string =>
      n === 1
        ? '1 selected product isn’t among those loaded this time. It stays selected: this load has gaps, so it may still be in the store.'
        : `${n.toLocaleString()} selected products aren’t among those loaded this time. They stay selected: this load has gaps, so they may still be in the store.`,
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
      moreVariants: (added: number): string =>
        added === 0
          ? 'It has exactly 250 variants: Shopify’s Storefront API lists no more.'
          : `Shopify’s list stops at 250 variants: the last ${number(added)} here were read through its Storefront API.`,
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
        'For this, Store Scan has to know which products each collection holds. In the Collections tab, use “Read which products each collection holds” first, or choose None here.',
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
      moreOptions: (handle: string): string =>
        `${handle}: more than 3 options, the most Shopify takes. The rest are left out.`,
      largeImage: (picture: string): string =>
        `${picture}: larger than 5000 × 5000 pixels, which Shopify doesn’t import.`,
      remarks: (n: number): string =>
        n === 1
          ? 'The import check has 1 remark; the report has it too.'
          : `The import check has ${n.toLocaleString()} remarks; the report lists them.`,
      found: (n: number): string =>
        n === 1
          ? 'The import check found 1 problem. Nothing is saved yet.'
          : `The import check found ${n.toLocaleString()} problems. Nothing is saved yet.`,
      more: (n: number): string => `… and ${n.toLocaleString()} more; the report lists them.`,
      saveAnyway: 'Save anyway — Shopify may refuse these',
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
      storeCountAll: 'Products the store reports in all (its own count, a hint only)',
      storeCountCapped: 'more than 25,000',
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
      currencyWithPrices: (code: string): string =>
        `${code}, given with the prices by Shopify’s Storefront API`,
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

  // The settings (SRS F14; docs/DESIGN.md §12.1). Words a dialog has for its own settings are used
  // here too: src/panel/setting-words.ts puts both together.
  settings: {
    open: 'Settings',
    close: 'Back to the page',
    heading: 'Settings',
    intro:
      'Changes are saved at once, on this computer only, and count from the next job on. A lower number of requests counts at once.',
    failed: 'That couldn’t be saved. Try again.',
    groups: {
      general: 'Appearance',
      requests: 'Requests and questions',
      products: 'Product details',
      export: 'Export',
      images: 'Images',
      screenshots: 'Screenshots',
      siteAccess: 'Site access',
      history: 'History',
      appList: 'App list',
      diagnostics: 'Diagnostics log',
    },
    labels: {
      appearance: 'Colours',
      politeness: 'How fast to ask a store',
      storeConcurrency: 'Requests to a store at the same time',
      cdnConcurrency: 'Requests to Shopify’s image server at the same time',
      otherSiteConcurrency: 'Requests to any other site at the same time',
      askBeforeRequests: 'Ask before more than this many requests',
      askBeforeEnrichment: 'Ask before adding barcodes to more than this many products',
      askBeforeImages: 'Ask before saving more than this many images',
      askBeforeFileMb: 'Ask before saving an image larger than this many MB',
      descriptionView: 'Show a product’s description',
      csvHeaders: 'Column names in the Shopify import CSV',
      csvStatus: 'Status of the products in the Shopify import CSV',
      collectionColumn: 'Collection for each product in the Shopify import CSV',
      analysisSeparator: 'Between the columns of a spreadsheet CSV',
      delivery: 'Save images as',
      saveLocation: 'Save images and screenshots to',
      imageFolders: 'Folders for images',
      fileNames: 'Names of image files',
      imageFormat: 'File type of images',
      imageMaxSide: 'Longest side of images in pixels',
      imageQuality: 'Quality of images in % (50 to 100)',
      screenshotFormat: 'File type of screenshots',
      nameTemplate: 'Template for a product’s images',
      pageNameTemplate: 'Template for a page’s images',
      removeAccessAfterJob: 'Remove access to a site when the job that asked for it ends',
      appListUpdates: 'App-list updates',
      diagnosticsLog: 'Keep a log of what goes wrong',
    },
    options: {
      appearance: { system: 'As Chrome and your computer', light: 'Light', dark: 'Dark' },
      politeness: { normal: 'Normal', gentle: 'Gently: 2 requests at a time at most' },
      descriptionView: { plain: 'As plain text', formatted: 'Formatted, as on the page' },
    },
    hints: {
      storeConcurrency: (most: number): string =>
        `${most} at most. Store Scan slows down by itself when a store asks for that.`,
      askBeforeRequests:
        'For the other two ways to load a store, and for reading what each collection holds: the first few requests find out how many it takes. Loading the product list never asks: it is one request for every 250 products.',
      askBeforeFileMb:
        'A larger one isn’t saved with the others. The job lists it when it ends, and Chrome saves it if you say so.',
      zero: '0: always ask.',
      template: 'Used when the names come from a template.',
      quality: 'Used for JPG and WebP.',
    },
    on: 'On',
    off: 'Off',
    empty: 'none',
    /** Why a change makes Store Scan less careful (F14 "changed safety choices"). */
    risks: {
      politeness: 'more requests to a store at the same time',
      storeConcurrency: 'more requests to a store at the same time',
      cdnConcurrency: 'more requests to Shopify’s image server at the same time',
      otherSiteConcurrency: 'more requests to other sites at the same time',
      askBeforeRequests: 'Store Scan asks you later',
      askBeforeEnrichment: 'Store Scan asks you later',
      askBeforeImages: 'Store Scan asks you later',
      askBeforeFileMb: 'larger files are saved without asking you',
      csvStatus: 'products are active in your target store as soon as they are imported',
      removeAccessAfterJob: 'Store Scan can read those sites until you revoke it',
      appListUpdates: 'Store Scan asks for a newer app list once a week',
      keepHistory: 'the stores you open are saved on this computer',
      diagnosticsLog: 'errors are noted on this computer, with the store’s address',
    },
    /** Beside a setting that is less careful than it was at first. */
    riskNow: (risk: string): string => `Changed from the default: ${risk}.`,
    /** One change of a file or a reset: the new value first. */
    change: (label: string, to: string, from: string, risk: string | null): string =>
      `${label}: ${to} (now: ${from})${risk === null ? '' : ` — ${risk}`}`,
    selectors: {
      count: (n: number): string =>
        n === 0
          ? 'No CSS selectors are remembered.'
          : n === 1
            ? '1 CSS selector you used is remembered, to offer it again.'
            : `${number(n)} CSS selectors you used are remembered, to offer them again.`,
    },
    rules: {
      where: (sites: string): string => `on ${sites}`,
      whereSelector: (selector: string): string => `on pages where “${selector}” matches`,
      add: 'To add or change a rule, open a page, find its images and look in “Save images”.',
    },
    historyHint: 'The saved stores, deleting them and backups are under History in the panel.',
    openHistory: 'Open History',
    shortcut: {
      heading: 'Keyboard shortcut',
      now: (keys: string): string => `${keys} does the same as a click on the Store Scan icon.`,
      none: 'None assigned: another extension may use the one Store Scan suggests.',
      hint: 'Only Chrome can change it.',
      change: 'Change it in Chrome…',
    },
    log: {
      about:
        'It holds the times and names of errors, and the addresses of the stores they happened on. It never holds what a page or a product says. Nothing is sent anywhere: whether you share it is up to you. Entries go after 7 days.',
      count: (n: number): string =>
        n === 0 ? 'The log is empty.' : n === 1 ? '1 entry.' : `${number(n)} entries.`,
      show: 'Show the log',
      newest: (n: number): string => `The newest ${number(n)}; a file has them all.`,
      save: 'Save the log to a file',
      clear: 'Clear the log',
      clearQuestion: 'Delete every entry of the log?',
      readFailed: 'The log couldn’t be read.',
    },
    file: {
      heading: 'Move your settings',
      about:
        'A file with your settings and URL rules, for another computer. Site access, the folder you chose and your history aren’t in it.',
      save: 'Save settings to a file',
      open: 'Use settings from a file…',
      saved: (name: string): string => `Saved: ${name}`,
      cancelled: 'Not saved.',
      saveFailed: 'The file couldn’t be saved. Try again.',
      notSettings: 'This isn’t a file with Store Scan settings. Nothing was changed.',
      newer: 'A newer Store Scan made this file. Update Store Scan first. Nothing was changed.',
      question: 'This file changes:',
      nothing: 'This file changes nothing: your settings are the same already.',
      rule: (name: string, where: string, on: boolean, replaces: boolean): string =>
        `${replaces ? 'Your URL rule' : 'New URL rule'} “${name}” ${where}, ${on ? 'switched on: it changes which addresses images are asked from' : 'switched off'}${replaces ? ' (replaces yours)' : ''}`,
      unusable: (n: number): string =>
        n === 1
          ? '1 URL rule in the file can’t be used and is left out.'
          : `${number(n)} URL rules in the file can’t be used and are left out.`,
      over: (n: number, limit: number): string =>
        `${n === 1 ? '1 URL rule is' : `${number(n)} URL rules are`} left out: there can be ${limit} at most.`,
      apply: 'Use these settings',
      cancel: 'Cancel',
      applied: 'Your settings were changed.',
    },
    reset: {
      heading: 'Back to the defaults',
      what: 'What to reset',
      all: 'All settings',
      about:
        'URL rules, remembered selectors, site access, your folder and your history stay as they are.',
      button: 'Reset to defaults…',
      question: 'This changes:',
      nothing: 'These are at their defaults already.',
      confirm: 'Reset',
      done: 'Reset to the defaults.',
    },
    about: {
      heading: 'About Store Scan',
      version: (version: string): string => `Version ${version}`,
      privacy: 'Everything stays in your browser: Store Scan has no server and collects nothing.',
      requests:
        'The only request outside the sites you use is the optional app-list update, which is off unless you allow it.',
      updates: (host: string): string =>
        `That update asks ${host}, which sees your IP address, the time, and that Store Scan asked.`,
      notice: 'Read the first-run notice again',
      licences: 'Licences of the software inside Store Scan',
      licencesFailed: 'The licences couldn’t be read. They are in THIRD_PARTY_NOTICES.txt.',
    },
  },

  // Lasting access to other sites (SRS F11, F14; docs/DESIGN.md §12.2).
  siteAccess: {
    heading: 'Site access',
    none: 'No site: Store Scan can read only the page you click its icon on.',
    hint: 'Sites you let Store Scan read images from. A job that needs one pauses when you revoke it.',
    revoke: 'Revoke',
    revokeOne: (site: string): string => `Revoke access to ${site}`,
  },
  // Saving product images (SRS F9, F11; docs/DESIGN.md §9).
  images: {
    open: 'Save images…',
    openCollection: (title: string): string => `Save the images of ${title}…`,
    openProduct: 'Save this product’s images…',
    /** Offered from the Shopify export (F9 "the products in this export"). */
    openFromExport: 'Save these products’ images…',
    beforeMoving:
      'Moving to another store? Save the images too: the source store may remove them before Shopify copies them.',
    heading: 'Save images',
    scopeProduct: 'This product',
    counting: 'Counting the images…',
    countFailed: 'The images couldn’t be counted. Close and reopen this panel to try again.',
    none: 'There are no images here that Store Scan can save.',
    count: (n: number): string => (n === 1 ? '1 image to save.' : `${number(n)} images to save.`),
    estimate: (bytes: number, ms: number): string =>
      `Roughly ${sizeText(bytes)} and ${timeText(ms)}: a guess from the images’ sizes. Store Scan can’t see how much disk space is free.`,
    without: (n: number): string =>
      n === 1 ? '1 product has no images.' : `${number(n)} products have no images.`,
    repeats: (n: number): string =>
      n === 1
        ? '1 image is used twice: it is downloaded once.'
        : `Images are used ${number(n)} more times: each is downloaded once.`,
    otherSites: {
      heading: (n: number): string =>
        n === 1 ? '1 image is on another site' : `${number(n)} images are on other sites`,
      include: 'Save those too',
      /** F11: said before Chrome asks. */
      asks: 'Chrome asks you to allow these sites when you start. Without access, files download one by one into folders: no ZIP, no conversion.',
      cookies:
        'Chrome then downloads them itself, as right-click “Save image as” does, and may send those sites your cookies.',
      remember: 'Remember access to these sites',
      rememberHint: 'Otherwise it is removed when the job ends.',
      leaveOut: 'Leave them out',
      more: (n: number): string => (n === 1 ? 'and 1 more' : `and ${number(n)} more`),
    },
    badAddress: (n: number): string =>
      `${n === 1 ? '1 image has' : `${number(n)} images have`} an address that can’t be opened.`,
    imagesOnly: 'Images only — videos and 3D models aren’t in the store’s public product data.',
    largest: 'Largest size the store’s CDN serves. It may not be the file the store uploaded.',
    copyright: 'Product photos are the store owner’s copyright (see the first-run notice).',
    delivery: 'Save as',
    deliveries: { zip: 'A ZIP file', individual: 'Single files in folders' },
    single: 'One image: it is saved as it is, not in a ZIP.',
    location: 'Save to',
    locations: { downloads: 'Chrome’s Downloads folder', folder: 'A folder you choose' },
    chooseFolder: 'Choose a folder…',
    otherFolder: 'Choose another folder…',
    chosen: (name: string): string => `Your folder: ${name}`,
    allowFolder: (name: string): string => `Let Store Scan save to ${name} again`,
    allowHint: 'Chrome asks again after a while.',
    noFolder: 'Choose a folder first.',
    folderFailed: 'Chrome didn’t open that folder. Try another one.',
    folderSpace:
      'Store Scan makes a folder of its own in it. While a file is written, Chrome may need its size free twice.',
    manyFiles: (n: number): string =>
      `If Chrome is set to ask where to save each file, it asks ${number(n)} times. A ZIP or a folder you choose avoids that.`,
    folders: 'Folders',
    folderNames: {
      perProduct: 'One for each product',
      flat: 'None: all images together',
    },
    names: 'File names',
    nameRules: { original: 'As the store named them', template: 'From a template' },
    template: 'Template',
    templateHint:
      'Use {handle}, {title}, {position}, {variant}, {alt}, {index} or {original}. The number {index} stands in for one that is empty.',
    example: (path: string): string => `For example: ${path}`,
    duplicates: 'An image several products use',
    duplicateRules: {
      everyFolder: 'Put it in every product’s folder',
      storeOnce: 'Save it once, to need less space',
    },
    addManifest: 'Add a list of the images (manifest.csv)',
    many: (n: number): string => `Yes, save ${number(n)} images`,
    manyHint: (limit: number): string =>
      `Store Scan asks first above ${number(limit)} images. You can pause at any time; what is already saved is kept.`,
    start: 'Save as ZIP',
    startSingles: 'Save images',
    starting: 'Saving…',
    queued: 'Waiting for another job to finish. It starts by itself while the panel is open.',
    startFailed: 'The images couldn’t be saved. Close and reopen this panel to try again.',
    busy: 'Images are being saved. Finish or cancel that first, under Jobs.',
    /** A job's own words for reasons other jobs have too. */
    jobReasons: {
      'disk-full': 'The disk is full. Free some space, then Resume.',
      'download-failed':
        'A file couldn’t be saved. For a download, Chrome’s Downloads page says why. Then Resume to try again.',
      'store-limiting': 'The server the images are on is limiting us.',
      'finished-with-gaps': 'Some images weren’t saved — see the report.',
      'stopped-by-store':
        'The store stopped it (a password page or bot protection). The report lists what is missing.',
      'nothing-saved': 'No image could be saved — see the report.',
      'worker-crashed': 'Building the ZIP stopped, maybe out of memory. Resume to try it again.',
    },
    /** Beside a finished job (F11 "Retry failed"). */
    retry: (n: number): string => `Retry failed (${number(n)})`,
    letChrome: (n: number): string =>
      n === 1 ? 'Let Chrome save 1 of them' : `Let Chrome save ${number(n)} of them`,
    letChromeHint:
      'As right-click “Save image as” does: no ZIP and no conversion, and Chrome may send those sites your cookies.',
    deleteStrays: (n: number): string =>
      n === 1
        ? 'Delete the file that isn’t an image'
        : `Delete the ${number(n)} files that aren’t images`,
    saved: (name: string): string => `Saved: ${name}`,
    place: (folder: string): string => `In ${folder}`,
    lost: (site: string): string => `Access to ${site} was removed. Resume asks for it again.`,
    stray: (path: string): string => `Chrome saved it as ${path}`,
    size: (bytes: number): string => sizeText(bytes),
    notAnImage: (declared: string): string =>
      declared === '' ? 'not an image' : `not an image (server sent ${declared})`,
    /** Why an image was saved as it came although converting was asked for (F11). */
    kept: {
      animated: 'not converted: it is animated, and only its first frame would be left',
      unreadable: 'not converted: Chrome can’t read it',
      'too-large-to-convert': 'not converted: too large to convert safely',
      'cannot-write': 'not made smaller: Chrome can’t write this type of file',
      'convert-failed': 'not converted: converting it stopped, maybe out of memory',
    },
    detailsLost:
      'Converted and smaller images lose the details kept inside the file, such as camera data and the colour profile.',
    saveAs: 'File type',
    formats: {
      original: 'As the store sends them',
      jpeg: 'JPG',
      png: 'PNG',
      webp: 'WebP',
    },
    maxSide: 'Longest side in pixels',
    fullSize: 'Full size',
    maxSideHint: 'Larger images are made smaller to fit. Empty: full size. None is ever enlarged.',
    quality: 'Quality in % (50 to 100)',
    background: 'Background for transparent images',
    backgroundHint: 'JPG can’t be transparent: this colour goes behind such images.',
    pngLarge: 'PNG files of photos are several times larger than JPG.',
    keptAnimated:
      'Animated images, and those Chrome can’t convert, are saved as they are. The report says which.',
    reasons: {
      'other-site': 'on another site',
      'bad-address': 'its address can’t be opened',
      svg: 'an SVG drawing Chrome saved itself: Store Scan couldn’t clean it',
      'svg-entities': 'SVG refused: declares entities',
      'svg-unreadable': 'SVG refused: it can’t be read as a drawing',
      'svg-too-large': 'SVG refused: too large to clean safely',
      'page-gone': 'no longer available on the page',
      'page-too-large': 'too large to read from the page (over 20 MB)',
      'not-available': 'no longer there',
      refused: 'the server refused it',
      redirected: 'this image moves to another address',
      'too-large': 'larger than Store Scan saves without asking you',
      'server-error': 'the server had an error',
      'network-error': 'no connection',
      timeout: 'no answer in time',
      'not-written': 'its file couldn’t be saved',
      'not-reached': 'the job was stopped before it',
    },
    /** Chrome's reasons for not saving a file, and ours for a chosen folder, in plain words (F11). */
    writeReasons: {
      FILE_ACCESS_DENIED: 'the disk refused the file',
      FILE_NAME_TOO_LONG: 'its name is too long for the disk',
      FILE_NAME_REFUSED: 'the disk refused its name',
      FILE_TOO_LARGE: 'too large for the disk',
      FILE_VIRUS_INFECTED: 'the virus scanner stopped it',
      FILE_BLOCKED: 'blocked by Chrome or by your organisation',
      FILE_SECURITY_CHECK_FAILED: 'Chrome’s safety check failed',
      USER_CANCELED: 'you cancelled its download',
      NOT_STARTED: 'Chrome didn’t start the download',
      /** F10 "Images that refuse our request". */
      SIGN_IN: 'needs your sign-in to this site',
      OUTSIDE: 'the site blocks downloads from outside its pages',
    },
    manifest: {
      columns: [
        'Handle',
        'Product title',
        'Image position',
        'Variants',
        'Alt text',
        'Original URL',
        'File',
        'ZIP file',
        'Status',
        'Note',
        'File type',
        'Bytes',
        'SHA-256',
      ],
      /** Of a page's images (F11 "F10's manifest"). */
      pageColumns: [
        'Page URL',
        'Image',
        'Found as',
        'Hidden on page',
        'Alt text',
        'Original URL',
        'Rewritten URL',
        'URL rule',
        'File',
        'ZIP file',
        'Status',
        'Note',
        'File type',
        'Bytes',
        'Width × height',
        'SHA-256',
      ],
      inPage: 'part of the page itself',
      yes: 'yes',
      no: 'no',
      status: { saved: 'saved', failed: 'failed', skipped: 'skipped' },
      plainHttp: 'fetched over plain http',
      byChrome: 'downloaded by Chrome itself',
      convertedFrom: (type: string): string => `converted from ${type}`,
      madeSmaller: (was: string, is: string): string => `made smaller, from ${was} to ${is}`,
      /** Why the page's own address was used although a URL rule made another (F10). */
      notRewritten: {
        failed: 'the rewritten address didn’t work, so the page’s own was used',
        dropped: 'the URL rule didn’t work on a first image, so the page’s own address was used',
        'no-access': 'no access to the site the URL rule leads to, so the page’s own was used',
      },
    },
    report: {
      title: 'Store Scan image report',
      folder: 'Folder',
      chromeFolder: 'Files Chrome downloaded itself',
      file: 'File',
      scope: 'Scope',
      scopes: {
        all: 'all loaded products',
        filtered: 'products shown in the list',
        selected: 'selected products',
        collection: 'products loaded from one collection',
        product: 'one product',
        page: 'images chosen on a page',
      },
      products: 'Products asked for',
      page: 'Page',
      pageTitle: 'Page title',
      scanned: 'Scanned',
      collection: 'Collection',
      saved: 'Images saved',
      failed: 'Images that failed',
      skipped: 'Images skipped',
      filesWritten: 'Image files in the ZIPs',
      singles: 'Single image files',
      retry: 'Another go at images an earlier job couldn’t save.',
      byChrome: (n: number): string =>
        `Images Chrome downloaded itself, as right-click “Save image as” does: ${n}. They aren’t in a ZIP and weren’t converted, and Store Scan couldn’t check what is in them.`,
      strays: (n: number): string =>
        `Files Chrome saved that aren’t images: ${n}. The job in the panel can delete them.`,
      size: 'Downloaded',
      store: 'Store',
      started: 'Started',
      finished: 'Finished',
      extension: 'Saved by',
      by: (version: string): string => `Store Scan ${version}`,
      stopped:
        'THE STORE STOPPED THIS JOB (a password page or bot protection): the images not reached are listed below.',
      cancelled: (left: number): string =>
        `YOU CANCELLED THIS JOB: ${left} images weren’t saved. The files that were are complete.`,
      about: 'About these files',
      asReceived: 'Every file is exactly what the server sent, named after its real type.',
      convertedTo: (type: string): string => `Images were converted to ${type}.`,
      maxSide: (pixels: number): string =>
        `Images with a side over ${pixels} pixels were made smaller to fit.`,
      quality: (percent: number): string =>
        `Quality of JPG and WebP files written here: ${percent}%.`,
      background: (colour: string): string => `Behind transparent images: ${colour}.`,
      restAsReceived:
        'Images that needed no change, or couldn’t be converted, are exactly what the server sent.',
      made: 'Images converted or made smaller',
      kept: 'Images that couldn’t be converted',
      keptHeading: 'Images not converted',
      manifestIn: 'The manifest in each ZIP lists its images, and those that failed meanwhile.',
      manifestBeside: 'The manifest beside the files lists every image.',
      once: (n: number): string =>
        `Images stored once although several products use them: ${n}. The manifest says where.`,
      pageOnce: (n: number): string =>
        `Images that turned out to be the same file as another: ${n}. They are saved once; the manifest says where.`,
      rewritten: (n: number): string =>
        `Images saved from the address a URL rule of yours made: ${n}. The manifest says which.`,
      notRewritten: (n: number): string =>
        `Images a URL rule was for, but saved from the page’s own address: ${n}. The manifest says why.`,
      plainHttp: (n: number): string => `Images fetched over plain http: ${n}`,
      drawings: (n: number): string =>
        `SVG drawings: ${n}. They were cleaned: scripts, and links to anything outside the file, are taken out.`,
      unsaved: 'Images not saved',
      allSaved: 'None: every image was saved.',
      unsavedOne: (handle: string, position: number, url: string, reason: string): string =>
        `${handle}, image ${position}: ${reason} (${url})`,
      pageOne: (position: number, url: string, reason: string): string =>
        `Image ${position}: ${reason} (${url})`,
      load: 'What was missing from the product list',
      missing: (n: number): string => `Products no longer saved in Store Scan: ${n}`,
      loadIncomplete:
        'The product list wasn’t complete, so images of other products may be missing.',
    },
  },

  // The user's URL rules (SRS F10 "URL rules (originals)"; docs/DESIGN.md §11.4).
  urlRules: {
    summary: (used: number): string => (used === 0 ? 'URL rules' : `URL rules (${used} in use)`),
    intro:
      'Many sites show a smaller copy of an image and keep the original under a slightly different address. A rule turns one address into the other when you save. It is tried on one image first; where it doesn’t work, the page’s own address is used. The files keep the names the page gives them.',
    list: 'Your URL rules',
    none: 'You have no rules yet.',
    turnOn: (name: string): string => `Use ${name}`,
    unnamed: (n: number): string => `Rule ${n}`,
    changes: (n: number, of: number): string => `changes ${number(n)} of ${number(of)} addresses`,
    refusedSome: (n: number): string =>
      n === 1 ? '1 result isn’t a web address' : `${number(n)} results aren’t web addresses`,
    notHere: 'not for this page',
    off: 'off',
    over: (limit: number): string => `not used: only the first ${limit} that fit a page are`,
    tooSlow: 'switched off: it took too long. Change its pattern to use it again.',
    checking: 'checking…',
    edit: (name: string): string => `Change ${name}`,
    editShort: 'Change…',
    remove: (name: string): string => `Delete ${name}`,
    removeShort: 'Delete',
    add: 'Add a rule…',
    full: (limit: number): string => `You have ${limit} rules, the most there can be.`,
    newRule: 'New URL rule',
    changeRule: 'Change this URL rule',
    name: 'Name',
    find: 'Find (a regular expression)',
    replace: 'Replace with',
    patternHint:
      'For example, find -\\d+x\\d+(?=\\.\\w+$) and replace it with nothing: photo-300x200.jpg becomes photo.jpg. $1 stands for the first part in brackets.',
    badPattern: 'Not a valid regular expression.',
    where: 'Use it on',
    places: {
      here: (site: string): string => `This site (${site})`,
      sites: 'These sites',
      selector: 'Pages where a CSS selector matches',
    },
    sites: 'Sites, one on each line',
    sitesHint: 'A site stands for its subdomains too.',
    noSites: 'Type at least one site, like example.com.',
    selector: 'CSS selector',
    badSelector: 'Not a valid CSS selector.',
    preview: 'What it makes of the images you selected',
    previewNone: 'It changes none of these addresses.',
    before: 'Now',
    after: 'With the rule',
    slow: 'This pattern takes too long. Make it simpler.',
    tryIt: 'Try it on one image: 1 request',
    trying: 'Trying…',
    works: (type: string, size: string, bytes: number): string =>
      `It works: ${type}${size === '' ? '' : `, ${size} pixels`}, ${sizeText(bytes)}.`,
    was: (size: string): string => `The page says ${size} pixels.`,
    fails: 'It doesn’t work: no image came from the new address.',
    noAccess:
      'The rule leads to a site Store Scan has no access to, so it can’t be tried here. Chrome asks you when you save.',
    save: 'Save the rule',
    cancel: 'Cancel',
    saveFailed: 'The rule couldn’t be saved. Try again.',
  },

  // The images on a page (SRS F10; docs/DESIGN.md §9.7).
  pageImages: {
    heading: 'Images on this page',
    intro:
      'Lists every image this page has. Looking for them requests nothing; previews are loaded only for the rows you see, of images the page itself has loaded.',
    scan: 'Find images',
    rescan: 'Scan again',
    lookIn: 'Look in',
    ways: {
      page: 'The whole page',
      element: 'A part I point at',
      area: 'An area I draw',
      selector: 'What a CSS selector matches',
    },
    choose: { element: 'Point at it on the page', area: 'Draw it on the page' },
    chooseHint: {
      element:
        'Then click a picture or section on the page. Its links and buttons don’t react meanwhile.',
      area: 'Then hold the mouse button and draw over the images you want.',
    },
    opening: 'Getting the page ready…',
    choosing: {
      element:
        'Click a picture or section on the page. The up arrow key takes more of what is around it, the down arrow key less.',
      area: 'Hold the mouse button on the page and draw over the images you want.',
    },
    cancelChoosing: 'Cancel (Esc)',
    /** On the page itself, while the user chooses there. */
    hints: {
      element: 'Store Scan: click a picture or section. ↑ takes more, ↓ less, Esc cancels.',
      area: 'Store Scan: draw over the images you want. Esc cancels.',
    },
    framesHint: 'Pages shown inside this one can’t be read.',
    selector: 'CSS selector',
    selectorHint: 'For example .gallery img, or #product-photos.',
    emptySelector: 'Type a CSS selector first.',
    forgetSelectors: 'Forget the selectors I used',
    scroll: 'Scroll through the page first, for images that load late',
    /** F10 "Before the first run". */
    scrollHint:
      'Scrolling may make the page load more content or count as activity. Nothing is clicked, and the page is put back where it was. Pages that drop images again once you are past them list only those still there.',
    scrolling: (screens: number): string =>
      screens === 0
        ? 'Scrolling through the page…'
        : `Scrolling: ${number(screens)} screens so far`,
    scrollWaiting: 'Waiting: the page only loads images while its tab is shown.',
    enough: 'Stop scrolling and list the images',
    scrolled: (screens: number): string =>
      screens === 1 ? 'Scrolled 1 screen first' : `Scrolled ${number(screens)} screens first`,
    scrollEnds: {
      bottom: 'to the end of the page.',
      time: 'until the time was up. The page may have more.',
      screens: 'and stopped there. The page may have more.',
      input: 'until you used the page. It may have more.',
      stopped: 'until you stopped it. The page may have more.',
      nothing: 'The page is all on one screen: there was nothing to scroll.',
    },
    within: {
      element: (name: string): string => `Only the images in ${name}`,
      area: 'Only the images in the area you drew',
      selector: (matched: number): string =>
        matched === 0
          ? 'The selector matches nothing on this page.'
          : matched === 1
            ? 'Only the images in the 1 part of the page the selector matches'
            : `Only the images in the ${number(matched)} parts of the page the selector matches`,
    },
    scanning: (n: number): string =>
      n === 0 ? 'Looking for images…' : `Looking for images… ${number(n)} so far`,
    failures: {
      refused:
        'Store Scan can’t read this page now. Click its icon in Chrome’s toolbar on this page, then try again.',
      'no-answer': 'The page didn’t answer. Reload it, then try again.',
      'bad-selector': 'Not a valid CSS selector.',
    },
    changed: 'Page changed — rescan to see its images as they are now.',
    of: (title: string, url: string, at: string): string =>
      `${title === '' ? '' : `${title} · `}${url} · scanned at ${at}`,
    found: (n: number): string => (n === 1 ? '1 image' : `${number(n)} images`),
    none: 'No images found on this page.',
    noneThere: 'No images found there.',
    /** What a scan didn't reach (F10 "reports coverage"). */
    timeUp: (seen: number, total: number): string =>
      `The page is large: looked at ${number(seen)} of ${number(total)} parts in the time allowed. Images further down may be missing.`,
    tooMany: (limit: number): string =>
      `Only the first ${number(limit)} images are listed: the page has more.`,
    cutShort: 'The page stopped answering, so images may be missing.',
    frames: (n: number): string =>
      n === 1
        ? 'Another page is shown inside this one: its images can’t be read.'
        : `${number(n)} other pages are shown inside this one: their images can’t be read.`,
    canvases: (n: number): string =>
      n === 1
        ? '1 picture is drawn by a script (canvas), so it can’t be saved.'
        : `${number(n)} pictures are drawn by scripts (canvas), so they can’t be saved.`,
    closed: (n: number): string =>
      n === 1
        ? '1 part of the page is closed to other programs: images in it can’t be read.'
        : `${number(n)} parts of the page are closed to other programs: images in them can’t be read.`,
    sources: {
      img: 'image',
      lazy: 'image loaded later',
      background: 'background',
      poster: 'video poster',
      svg: 'drawing',
      sprite: 'icon',
      link: 'link',
      icon: 'site icon',
      meta: 'sharing picture',
    },
    formats: { unknown: 'Unknown type' },
    filters: (on: number): string => (on === 0 ? 'Filters' : `Filters (${on} on)`),
    clear: 'Clear filters',
    any: 'Any',
    format: 'File type',
    source: 'Found as',
    host: 'Site',
    ownPage: 'The page itself',
    seen: 'On the page',
    seenOptions: { any: 'Any', visible: 'Visible', hidden: 'Hidden on page' },
    minWidth: 'Width at least (pixels)',
    minHeight: 'Height at least (pixels)',
    shown: (n: number, of: number): string =>
      n === of
        ? n === 1
          ? '1 image'
          : `${number(n)} images`
        : `${number(n)} of ${number(of)} images`,
    noneMatch: 'No image matches these filters.',
    unsized: (n: number): string =>
      n === 1
        ? 'The size of 1 more isn’t known, so it may match too.'
        : `The size of ${number(n)} more isn’t known, so they may match too.`,
    showUnsized: 'Show those too, at the end of the list',
    measure: (n: number): string =>
      n === 1 ? 'Measure sizes: 1 request' : `Measure sizes: ${number(n)} requests`,
    measuring: (done: number, of: number): string =>
      `Measuring sizes: ${number(done)} of ${number(of)}`,
    stopMeasuring: 'Stop measuring',
    notMeasurable: (n: number): string =>
      n === 1
        ? '1 more is on a site Store Scan has no access to, so it can’t be measured.'
        : `${number(n)} more are on sites Store Scan has no access to, so they can’t be measured.`,
    selected: (n: number): string => `${number(n)} selected`,
    selectAll: 'Select all',
    selectShown: (n: number): string => `Select the ${number(n)} shown`,
    selectNone: 'Select none',
    select: (name: string): string => `Select ${name}`,
    list: 'Images found',
    size: (width: number, height: number): string => `${width} × ${height}`,
    sizeUnknown: 'size unknown',
    hidden: 'hidden on page',
    more: (n: number): string => (n === 1 ? '1 other size' : `${number(n)} other sizes`),
    tooLarge: 'too large to read from the page',
    noPreview: 'Preview not available',
    noPreviewShort: 'No preview',
    inPage: 'in the page itself',
    unnamed: (n: number): string => `Image ${n}`,
    save: 'Save images…',
    saveHeading: 'Save images of this page',
    chooseFirst: 'Select images to save them.',
    readingPage: 'The page is still being read.',
    templateHint:
      'Use {site}, {page} (its title), {alt}, {index} or {original}. The number {index} stands in for one that is empty.',
    nameRules: { original: 'As the page names them', template: 'From a template' },
    formatsAsIs: 'As the site sends them',
    colours: 'Colours set by the page’s CSS may differ in the saved file.',
    drawingWidth: (pixels: number): string =>
      `Drawings (SVG) without a size of their own are drawn ${number(pixels)} pixels wide.`,
    copyright: 'Images belong to their owners: check that you may use them.',
    moved: (n: number): string =>
      n === 1
        ? 'Your URL rules lead to another site for 1 of these images. If you leave that site out, the page’s own address is used.'
        : `Your URL rules lead to other sites for ${number(n)} of these images. If you leave those sites out, the page’s own addresses are used.`,
    applyingRules: 'Applying your URL rules…',
    blobs: 'Keep the page open until they are saved: some of these images exist only in it.',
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
    verify: 'Check for missed products',
    missed: 'Missed products',
    images: 'Product images',
    pageImages: 'Images on a page',
    collection: (title: string): string => `Collection: ${title}`,
    progress: (done: number, total: number | undefined, unit: string): string => {
      const what = unit === 'collections' || unit === 'images' ? unit : 'products';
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
    /** What a load that is running waits for (B7). */
    wait: {
      limited: (time: string): string =>
        `The store asked Store Scan to wait. It goes on by itself at ${time}.`,
      retry: 'The store didn’t answer. Store Scan is trying again.',
      slow: 'The store is slow to answer: more than 10 seconds. Store Scan goes on by itself.',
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
      'site-access-removed': 'Access to a site was removed.',
      'folder-unavailable':
        'Store Scan can’t save to the folder you chose. Check that it is still there, then Resume.',
      'stopped-by-store': 'The store stopped it (a password page or bot protection).',
      refused: 'The store refused it (error 403).',
      'not-resumed-in-time': 'Not resumed in time.',
      'older-version': 'Made by an older Store Scan.',
      'data-deleted': 'Its data was deleted.',
      'catalog-unavailable': 'The store’s product list couldn’t be read.',
      'needs-approval': 'Waiting for your OK before it makes more requests.',
      'graphql-unavailable': 'Shopify’s Storefront API gave no product list for this store.',
      'sitemap-unavailable': 'The store’s sitemap couldn’t be read.',
      'headless-unavailable':
        'Neither Shopify’s Storefront API nor the store’s sitemap gave its products’ details.',
      'collections-unavailable': 'The store’s collection list couldn’t be read.',
      'collection-unavailable': 'This collection’s product list couldn’t be read.',
      'collection-not-published':
        'This collection isn’t published to the online store, so it has no public product list.',
      'load-too-old': 'This load is over a day old. Load the products again instead.',
      'other-currency':
        'The store’s prices may not be in this load’s currency any more, so nothing was added.',
      'format-changed': 'Shopify’s answer changed.',
      finished: '',
      'finished-with-gaps': 'Something is missing — see the load’s report.',
      'nothing-saved': 'Nothing was saved.',
      // The row says what was found instead (§8.5).
      'import-errors': '',
      'download-failed':
        'Chrome didn’t save the file. Its Downloads page says why; then export again.',
      'images-unreachable':
        'Several images in a row didn’t answer. Check your connection, then Resume.',
    },
    resumeAt: (time: string): string => `Resumes by itself at ${time} if the panel stays open.`,
    held: 'It can carry on once the store answers normally again.',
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
  screenshots: {
    heading: 'Screenshots',
    intro:
      'Look at a picture before you share it: it may show things only you can see, such as your account.',
    about: 'About screenshots',
    aboutFile:
      'A picture goes straight to a file or your clipboard: Store Scan keeps no copy. The page’s scrollbars aren’t in it.',
    aboutPage:
      'For the whole page, or a part higher than the window, Store Scan scrolls through the page and then puts it back as it was.',
    width: (pixels: number): string => `The page is ${number(pixels)} px wide now.`,
    narrow: (desktop: number): string =>
      `The side panel narrows the page: below ${number(desktop)} px many sites show their tablet layout. For the desktop layout, take it at the window’s full width, or make the panel narrower or the window wider.`,
    fullWidth: 'Take it at the window’s full width',
    /** Said before the panel is closed (F12 "Capture at full width"). */
    fullWidthHint:
      'This panel will close. The screenshot is saved to Downloads; click the Store Scan icon to see it.',
    fullWidthPauses:
      'What this panel is working on pauses: press Resume when you have opened it again.',
    fullWidthMore:
      'The icon shows how far it is, then “done”. A click before that ends the picture there. A part, an area or a copy can only be taken with the panel open.',
    /** On the icon while the panel is closed. A badge has room for four letters. */
    icon: {
      waiting: '…',
      done: 'done',
      failed: '!',
      takingTitle: 'Store Scan is taking a screenshot. Click to end it here.',
      waitingTitle:
        'Store Scan waits until the page is shown again. Click to end the screenshot here.',
      doneTitle: 'Store Scan saved the screenshot. Click to see it.',
      failedTitle: 'Store Scan has no screenshot. Click to see why.',
    },
    save: 'Save what is shown',
    savePage: 'Save the whole page',
    savePart: { element: 'Save a part I click', area: 'Save an area I draw' },
    copy: 'Copy what is shown',
    /** While the user chooses on the page: in the panel, and on the page itself. */
    choosing: {
      element:
        'Click the part of the page you want. The up arrow key takes more of what is around it, the down arrow key less. A part higher than the window is scrolled through.',
      area: 'Hold the mouse button on the page and draw over the area you want.',
    },
    hints: {
      element: 'Store Scan: click the part you want. ↑ takes more, ↓ less, Esc cancels.',
      area: 'Store Scan: draw over the area you want. Esc cancels.',
    },
    pageHint:
      'While Store Scan scrolls for the whole page or a high part, keep the page in front and don’t use it: a click, a key or the mouse wheel there ends the picture.',
    movingHint:
      'Videos and animations run by scripts can’t be paused, and parallax effects may look different.',
    options: 'Screenshot options',
    format: 'File type',
    formats: { png: 'PNG: exact', jpg: 'JPG: smaller, slightly less sharp' },
    copyHint: 'A copied screenshot is always a PNG.',
    oneX: 'Page size (1×): one pixel for each of the page’s, on a sharper display',
    caption: 'Add the page’s address and the time above the picture',
    hideFixed: 'Hide what stays in place on the screen, such as cookie banners and chat bubbles',
    hideFixedHint:
      'Without this, they are in the picture once, where the page begins. Nothing is clicked.',
    lengthCap: 'Whole page: at most this many screens',
    scrolling: 'Wait until Store Scan has finished scrolling this page.',
    taking: 'Taking the screenshot…',
    takingPage: 'Taking the whole page…',
    takingPart: 'Taking the part you clicked…',
    takingAgain: 'The page or its window changed: starting again from the top.',
    waiting: 'Waiting until the page is shown again. Go back to its tab to continue.',
    progress: (done: number, of: number, leftMs: number): string =>
      `Screen ${number(done)} of ${number(of)}, about ${number(Math.max(1, Math.round(leftMs / 1_000)))} s left`,
    stop: 'Stop and keep what there is',
    busyPage: 'Wait until the screenshot of this page is finished.',
    saving: 'Saving…',
    savedParts: (count: number, first: string, folder: string): string =>
      `Saved as ${number(count)} files in ${folder}, the first is ${first}`,
    saved: (name: string, folder: string): string => `Saved as ${name} in ${folder}`,
    copied: 'Copied. Paste it wherever you need it.',
    /** Every capture says its width and scale (F12). */
    size: (width: number, height: number, bytes: number): string =>
      `${number(width)} × ${number(height)} pixels, ${sizeText(bytes)}`,
    laidOut: (width: number): string => `The page was ${number(width)} px wide.`,
    laidOutNarrow: (width: number): string =>
      `The page was ${number(width)} px wide: the side panel narrows it.`,
    scale: (scale: number): string =>
      scale === 1
        ? 'One pixel for each pixel of the page.'
        : `${(Math.round(scale * 100) / 100).toLocaleString()} pixels for each pixel of the page.`,
    scaledDown: (scale: number): string =>
      `Scaled down to the page’s size, from ${(Math.round(scale * 100) / 100).toLocaleString()} pixels for each of its pixels.`,
    large: 'As a JPG it would be many times smaller.',
    /** What the picture is of, where the user chose it. */
    of: {
      element: (name: string): string => `Of the part you clicked: ${name}`,
      area: 'Of the area you drew.',
    },
    cut: {
      element:
        'Some of that part can’t be seen on the page at this width, so it isn’t in the picture.',
      area: 'Some of that area was outside the window, so it isn’t in the picture.',
    },
    screens: (count: number): string => (count === 1 ? '1 screen' : `${number(count)} screens`),
    seams: 'The page changed while it was taken: there may be seams.',
    unloaded: (count: number): string =>
      count === 1 ? '1 image hadn’t loaded.' : `${number(count)} images hadn’t loaded.`,
    grew: (screens: number): string =>
      `The page kept growing: the picture ends after ${number(screens)} screens.`,
    /** Why the picture is shorter than the page. */
    ends: {
      length: 'The page is longer than you allow in the options: the picture ends there.',
      stuck: 'The page wouldn’t scroll any further where it was told to: the picture ends there.',
      changed: 'The window’s size or zoom kept changing: the picture ends there.',
      input: 'You used the page: the picture ends there.',
      stopped: 'You stopped it: the picture ends there.',
      moved: 'The tab went to another page: the picture ends there.',
      gone: 'That part isn’t on the page any more: the picture ends there.',
      refused:
        'Chrome ended Store Scan’s access to this page: the picture ends there. Click the Store Scan icon and take it again.',
      forbidden: 'Chrome was told not to take any more screenshots: the picture ends there.',
      pinched: 'The page was made larger with two fingers: the picture ends there.',
      'no-answer': 'The page stopped answering: the picture ends there.',
      'not-shown': 'The page wasn’t shown any more: the picture ends there.',
      failed: 'Chrome couldn’t take any more: the picture ends there.',
      'not-saved': 'The rest couldn’t be saved',
    },
    failures: {
      'not-shown':
        'Nothing was taken: the page has to be the tab its window shows. Go back to it and try again.',
      refused:
        'Chrome ended Store Scan’s access to this page. Click the Store Scan icon and try again.',
      forbidden: 'Whoever manages this Chrome has switched screenshots off.',
      'no-answer': 'The page didn’t answer in time. Try again.',
      moved: 'The page changed while the screenshot was taken, so it was thrown away. Try again.',
      failed: 'Chrome couldn’t take the screenshot. Try again.',
      input: 'Nothing was taken: you used the page before its first screen was ready. Try again.',
      stopped: 'Nothing was taken.',
      gone: 'Nothing was taken: that part of the page isn’t there any more, or can’t be seen.',
      pinched:
        'The page is made larger with two fingers. Make it its usual size again, then try once more.',
      interrupted:
        'Chrome ended Store Scan while it took the screenshot. Files that were finished by then are in Downloads. Try again.',
      busy: 'Store Scan is still taking another screenshot at full width. Try again when its icon says “done”.',
      'not-copied': 'Chrome didn’t copy it. Click in this panel and try again, or save it instead.',
      'not-saved': 'The screenshot couldn’t be saved',
    },
    /** Beside the reasons images have (`images.writeReasons`). */
    saveReasons: {
      FILE_NO_SPACE: 'the disk is full',
      FOLDER_ACCESS: 'Chrome wants your OK for that folder again',
      FOLDER_GONE: 'that folder is gone',
    },
  },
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
