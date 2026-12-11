// Running the probe in a tab's top frame (docs/DESIGN.md §4.2 step 4, §4.4, D14).

export type ProbeOutcome =
  /** The probe ran; its value is untrusted page data, checked by core/page. */
  | { kind: 'read'; value: unknown }
  /** Chrome refused to run it; the message says why (core/page/injection reads it). */
  | { kind: 'refused'; message: string }
  /** The page didn't answer within the limit. */
  | { kind: 'timeout' };

const PROBE_FILE = 'inject/probe.main.js';

/**
 * Injects the probe into frame 0 of the tab, in the page's own world. A probe still running after
 * `timeoutMs` counts as "the page didn't answer": it runs in the page's process, so a page that
 * loops forever freezes only its own tab, never the panel.
 */
export async function runProbe(tabId: number, timeoutMs: number): Promise<ProbeOutcome> {
  const injection = chrome.scripting
    .executeScript({
      target: { tabId, frameIds: [0] },
      world: 'MAIN',
      files: [PROBE_FILE],
      // "Scan anyway" reads a page that is still loading, so don't wait for it to settle.
      injectImmediately: true,
    })
    .then(
      (results): ProbeOutcome => ({ kind: 'read', value: results[0]?.result }),
      (error: unknown): ProbeOutcome => ({
        kind: 'refused',
        // The message is matched once and dropped: it can name the page's address (never logged).
        message: error instanceof Error ? error.message : String(error),
      }),
    );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ProbeOutcome>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs);
  });
  try {
    return await Promise.race([injection, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
