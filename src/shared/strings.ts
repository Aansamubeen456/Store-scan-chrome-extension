// Every UI string in one English catalogue, so translation is possible later (SRS B8).

export const STRINGS = {
  appName: 'Store Scan',
  menuScan: 'Scan with Store Scan',
  // Page state S1 (SRS B5).
  notConnected: 'Click the Store Scan icon to connect this page.',
  connected: 'Connected to this tab.',
  connectedDetail: (tabId: number): string =>
    `Tab ${tabId}. Reading the page is the next build step.`,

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
