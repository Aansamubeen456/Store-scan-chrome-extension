// Chrome's permissions for other sites (SRS F11 "Host permission rule"; docs/DESIGN.md §12.2), with a
// stand-in for Chrome's API: exact sites only, never a wildcard.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  followAccess,
  hasLastingAccess,
  lastingOrigins,
  removeAccess,
  requestNow,
} from '../../src/platform/permissions';

const A = 'https://a.example';
const B = 'http://b.example:8080';

type Change = (now: chrome.permissions.Permissions) => void;
const event = () => {
  const listeners = new Set<Change>();
  return {
    listeners,
    addListener: (listener: Change) => listeners.add(listener),
    removeListener: (listener: Change) => listeners.delete(listener),
  };
};

const permissions = {
  request: vi.fn((_what: object): Promise<boolean> => Promise.resolve(true)),
  contains: vi.fn((_what: object): Promise<boolean> => Promise.resolve(true)),
  remove: vi.fn((_what: object): Promise<boolean> => Promise.resolve(true)),
  getAll: vi.fn(() =>
    Promise.resolve({ permissions: ['downloads'], origins: [`${A}/*`, 'https://*/*', `${B}/*`] }),
  ),
  onAdded: event(),
  onRemoved: event(),
};

beforeEach(() => {
  vi.stubGlobal('chrome', { permissions });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('Chrome’s permissions', () => {
  it('[F11] [D57] asks for exact sites, in the same turn as the click', () => {
    void requestNow([A, B]);
    expect(permissions.request).toHaveBeenCalledExactlyOnceWith({ origins: [`${A}/*`, `${B}/*`] });
  });

  it('[F11] Chrome refusing to ask counts as a no', async () => {
    permissions.request.mockRejectedValueOnce(new Error('must be called during a user gesture'));
    expect(await requestNow([A])).toBe(false);
    permissions.contains.mockRejectedValueOnce(new Error('invalid pattern'));
    expect(await hasLastingAccess(A)).toBe(false);
    permissions.remove.mockRejectedValueOnce(new Error('required permission'));
    await expect(removeAccess(A)).resolves.toBeUndefined();
  });

  it('[F11] [F14] lists single sites only, and says which were given or taken away', async () => {
    expect(await lastingOrigins()).toEqual([A, B]);
    const heard = vi.fn();
    const stop = followAccess(heard);
    for (const tell of permissions.onAdded.listeners) tell({ origins: [`${A}/*`] });
    for (const tell of permissions.onRemoved.listeners) tell({ origins: [`${B}/*`, '*://*/*'] });
    for (const tell of permissions.onRemoved.listeners) tell({ permissions: ['downloads'] });
    expect(heard.mock.calls).toEqual([
      [{ added: [A], removed: [] }],
      [{ added: [], removed: [B] }],
      [{ added: [], removed: [] }],
    ]);
    stop();
    expect(permissions.onAdded.listeners.size + permissions.onRemoved.listeners.size).toBe(0);
  });
});
