// A host's lowered limit and its wait after a 429, shared with every window (docs/DESIGN.md §5.2,
// D36): sent over a BroadcastChannel to panels already open, and kept in `storage.session` (memory
// only) for a panel opened later. Only our own extension's pages can join the channel.

export interface HostLimits {
  target: number;
  waitUntil: number;
}

const CHANNEL = 'storescan:limits';
const KEY_PREFIX = 'limits:';

const isHostLimits = (value: unknown): value is HostLimits => {
  if (typeof value !== 'object' || value === null) return false;
  const { target, waitUntil } = value as Record<string, unknown>;
  return (
    Number.isInteger(target) && (target as number) >= 1 && Number.isFinite(waitUntil as number)
  );
};

export async function readHostLimits(host: string): Promise<HostLimits | null> {
  const key = KEY_PREFIX + host;
  const stored: unknown = (await chrome.storage.session.get(key))[key];
  return isHostLimits(stored) ? stored : null;
}

export function shareHostLimits(host: string, limits: HostLimits): void {
  void chrome.storage.session.set({ [KEY_PREFIX + host]: limits });
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ v: 1, type: 'limits', host, ...limits });
  channel.close();
}

export function followHostLimits(onLimits: (host: string, limits: HostLimits) => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const data = event.data;
    if (typeof data !== 'object' || data === null) return;
    const { v, type, host, target, waitUntil } = data as Record<string, unknown>;
    if (v !== 1 || type !== 'limits' || typeof host !== 'string') return;
    const limits = { target, waitUntil };
    if (isHostLimits(limits)) onLimits(host, limits);
  };
  return () => channel.close();
}
