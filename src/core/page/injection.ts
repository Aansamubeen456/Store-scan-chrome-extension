// What Chrome's refusal to run the probe means (SRS B5). Without the `tabs` permission we can't
// read a tab's address, so the refusal itself is the signal. Chrome's error text is not a stable
// API: only the patterns below are recognised, and anything else means S1 ("click the icon"),
// which is the right advice either way.

export type Refusal =
  /** S0: Chrome never lets an extension into this page. */
  | 'restricted'
  /** S1: no access from a click for this page. */
  | 'not-connected'
  /** The tab or its page went away while we asked. */
  | 'gone';

const RESTRICTED = [
  /cannot access a chrome:\/\//i, // chrome:// pages, including the new tab page (spike S0)
  /chrome-extension:\/\//i, // our own and other extensions' pages
  /chrome-untrusted:\/\//i,
  /chrome-error:\/\//i, // Chrome's own error pages
  /devtools:\/\//i,
  /extensions gallery cannot be scripted/i, // the Chrome Web Store
  /"file:\/\//i, // a file:// page without "Allow access to file URLs"
  /"about:/i, // a blank tab (B5)
  /new tab page/i,
  /showing error page/i,
];

const GONE = [/no tab with id/i, /tab was closed/i, /frame with id \d+ was removed/i];

export function classifyRefusal(message: string): Refusal {
  if (GONE.some((pattern) => pattern.test(message))) return 'gone';
  if (RESTRICTED.some((pattern) => pattern.test(message))) return 'restricted';
  return 'not-connected';
}
