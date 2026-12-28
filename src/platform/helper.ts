// The panel's port to its helper in a tab's page (docs/DESIGN.md §4.3, §4.4; D13): put there when it
// is needed, and gone with the port. The panel opens the port, so it closes when the panel does.
import { HELPER_PORT, PROTOCOL_VERSION } from '../shared/protocol';

const HELPER_FILE = 'inject/helper.isolated.js';

export interface HelperPort {
  send(message: { type: string } & Record<string, unknown>): void;
  close(): void;
}

export interface HelperEvents {
  /** A message of this build's helper. It read the page, so what it says is page data. */
  message(message: Record<string, unknown>): void;
  /** The page went away, or the helper was replaced: not called after `close()`. */
  closed(): void;
}

export type HelperOutcome =
  | { kind: 'open'; port: HelperPort }
  /** Chrome doesn't let us into the page, or the tab is gone. */
  | { kind: 'refused' };

/** Told apart from other windows' panels by this. */
const session = `${HELPER_PORT}${crypto.randomUUID()}`;

export async function openHelper(tabId: number, events: HelperEvents): Promise<HelperOutcome> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'ISOLATED',
      injectImmediately: true,
      files: [HELPER_FILE],
    });
  } catch {
    return { kind: 'refused' };
  }
  const port = chrome.tabs.connect(tabId, { name: session, frameId: 0 });
  let open = true;
  port.onDisconnect.addListener(() => {
    // Read, or Chrome reports it as an error nobody looked at.
    void chrome.runtime.lastError;
    if (open) events.closed();
    open = false;
  });
  port.onMessage.addListener((message: unknown) => {
    if (typeof message !== 'object' || message === null) return;
    const fields = message as Record<string, unknown>;
    if (open && fields['v'] === PROTOCOL_VERSION) events.message(fields);
  });
  return {
    kind: 'open',
    port: {
      send: (message) => {
        if (open) port.postMessage({ v: PROTOCOL_VERSION, ...message });
      },
      close: () => {
        open = false;
        port.disconnect();
      },
    },
  };
}
