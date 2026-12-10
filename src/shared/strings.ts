// Every UI string in one English catalogue, so translation is possible later (SRS B8).

export const STRINGS = {
  appName: 'Store Scan',
  menuScan: 'Scan with Store Scan',
  // Page state S1 (SRS B5).
  notConnected: 'Click the Store Scan icon to connect this page.',
  connected: 'Connected to this tab.',
  connectedDetail: (tabId: number): string =>
    `Tab ${tabId}. Reading the page is the next build step.`,
} as const;
