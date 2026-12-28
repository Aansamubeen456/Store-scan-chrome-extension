// Service worker: opens the panel, adds the menu item and opens the welcome page on install (docs/
// DESIGN.md §4.1, D30), and takes a screenshot at the window's full width, for which the panel has to
// be closed (§10.5, D65) — nothing else.
// It holds no other state, fetches no store data and never listens for outside messages (§11.8, D54).
import { FullWidth } from '../app/full-width';
import { followFullWidthOrders } from '../platform/full-width';
import { connectKey, type ConnectHandoff, type ConnectMessage } from '../shared/connect';
import { PROTOCOL_VERSION } from '../shared/protocol';
import { STRINGS } from '../shared/strings';

const MENU_ID = 'storescan-connect';

const fullWidth = new FullWidth();
followFullWidthOrders({
  begin: (order) => fullWidth.begin(order),
  stop: () => fullWidth.stop(),
});
void fullWidth.recover().catch(() => undefined);

chrome.runtime.onInstalled.addListener((details) => {
  // F0: a fresh install opens the local welcome page — no outside address (D30).
  if (details.reason === chrome.runtime.OnInstalledReason.INSTALL) {
    void chrome.tabs.create({ url: chrome.runtime.getURL('welcome/index.html') }).catch(() => {
      // The welcome page can be opened again from the panel's About section (F14).
    });
  }
  // Menu items are dropped when the extension updates or reloads, so they are created again here.
  void chrome.contextMenus.removeAll().then(() => {
    chrome.contextMenus.create(
      { id: MENU_ID, title: STRINGS.menuScan, contexts: ['page', 'selection', 'link', 'image'] },
      () => void chrome.runtime.lastError,
    );
  });
});

// The toolbar icon and the keyboard shortcut (`_execute_action`) both arrive here.
chrome.action.onClicked.addListener((tab) => connect(tab));

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID && tab) connect(tab);
});

/** Clicking always means "connect to this tab" (D35); the click is what grants activeTab. */
function connect(tab: chrome.tabs.Tab): void {
  const tabId = tab.id;
  if (tabId === undefined || tabId < 0) return;

  // Called synchronously inside the click: the user gesture is lost after the first await (§4.2).
  chrome.sidePanel.open({ tabId }).catch(() => {
    // Chrome refused to open the panel; the user can click again.
  });
  fullWidth.panelOpens(tab.windowId);

  const handoff: ConnectHandoff = { tabId, windowId: tab.windowId, at: Date.now() };
  const message: ConnectMessage = { v: PROTOCOL_VERSION, type: 'connect', ...handoff };
  void chrome.storage.session
    .set({ [connectKey(tab.windowId)]: handoff })
    .then(() => chrome.runtime.sendMessage(message))
    .catch(() => {
      // No panel listening yet is expected: a panel that is still opening reads storage.session.
    });
}
