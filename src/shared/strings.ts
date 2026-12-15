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
  storeNext: 'The catalog comes in a later build.',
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
