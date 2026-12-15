// The panel's window and its tabs (docs/DESIGN.md §4.2). Without the `tabs` permission Chrome gives
// tab ids and load status here, never addresses — by design (SRS F1).

export type TabStatus = 'loading' | 'complete' | 'gone';

export async function currentWindowId(): Promise<number | null> {
  const current = await chrome.windows.getCurrent();
  return current.id ?? null;
}

export async function activeTabId(windowId: number): Promise<number | null> {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  return tab?.id ?? null;
}

export async function tabStatus(tabId: number): Promise<TabStatus> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab.status === 'loading' ? 'loading' : 'complete';
  } catch {
    return 'gone';
  }
}

export interface TabEvents {
  /** Another tab became active in this window. */
  activated(tabId: number): void;
  /** A tab in any window started or finished loading. */
  status(tabId: number, status: 'loading' | 'complete'): void;
  /** A tab closed or moved to another window. */
  left(tabId: number): void;
  /** A tab closed (moving to another window keeps a click's access). */
  closed?(tabId: number): void;
}

/** Follows the tabs of one window; returns a function that stops. */
export function followTabs(windowId: number, events: TabEvents): () => void {
  const onActivated = (info: chrome.tabs.OnActivatedInfo): void => {
    if (info.windowId === windowId) events.activated(info.tabId);
  };
  const onUpdated = (tabId: number, change: chrome.tabs.OnUpdatedInfo): void => {
    if (change.status === 'loading' || change.status === 'complete') {
      events.status(tabId, change.status);
    }
  };
  const onRemoved = (tabId: number): void => {
    events.left(tabId);
    events.closed?.(tabId);
  };
  const onDetached = (tabId: number, info: chrome.tabs.OnDetachedInfo): void => {
    if (info.oldWindowId === windowId) events.left(tabId);
  };
  chrome.tabs.onActivated.addListener(onActivated);
  chrome.tabs.onUpdated.addListener(onUpdated);
  chrome.tabs.onRemoved.addListener(onRemoved);
  chrome.tabs.onDetached.addListener(onDetached);
  return () => {
    chrome.tabs.onActivated.removeListener(onActivated);
    chrome.tabs.onUpdated.removeListener(onUpdated);
    chrome.tabs.onRemoved.removeListener(onRemoved);
    chrome.tabs.onDetached.removeListener(onDetached);
  };
}
