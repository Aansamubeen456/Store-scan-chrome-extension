// The panel's side of the click hand-off (docs/DESIGN.md §4.2). Only src/platform calls chrome.*.
import {
  connectKey,
  isConnectHandoff,
  isConnectMessage,
  type ConnectHandoff,
} from '../shared/connect';

/**
 * Calls `onHandoff` for every hand-off meant for this panel's window: the stored one (a panel that
 * is just opening missed the message) and each message after it. Returns a function that stops.
 */
export function followConnectHandoff(onHandoff: (handoff: ConnectHandoff) => void): () => void {
  let windowId: number | undefined;
  let active = true;

  const onMessage = (message: unknown, sender: chrome.runtime.MessageSender): void => {
    // Only our own extension can reach the panel; anything else is dropped (§11.8, D54).
    if (sender.id !== chrome.runtime.id) return;
    if (!isConnectMessage(message) || message.windowId !== windowId) return;
    onHandoff({ tabId: message.tabId, windowId: message.windowId, at: message.at });
  };
  chrome.runtime.onMessage.addListener(onMessage);

  void (async () => {
    const current = await chrome.windows.getCurrent();
    if (!active || current.id === undefined) return;
    windowId = current.id;
    const key = connectKey(current.id);
    const stored: unknown = (await chrome.storage.session.get(key))[key];
    if (active && isConnectHandoff(stored)) onHandoff(stored);
  })();

  return () => {
    active = false;
    chrome.runtime.onMessage.removeListener(onMessage);
  };
}
