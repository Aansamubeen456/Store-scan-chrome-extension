// The click's access to a store (docs/DESIGN.md §12.3, D56). Chrome ends it when the clicked tab
// goes to another site or closes, never says so, and `permissions.contains` can't see it. So the
// panel keeps its own record: a store tab it could read has access; once that tab is closed, or a
// finished load in it can't be read or shows another site, the access to that store has ended —
// unless the store has lasting access. Jobs ask `hasEnded` when a request fails (§5.4).
import { hasLastingAccess } from '../platform/permissions';

export class ClickAccess {
  /** The store origin each tab was last read on. */
  private readonly tabs = new Map<number, string>();
  private readonly ended = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly lasting: (origin: string) => Promise<boolean> = hasLastingAccess) {}

  /** The panel read a store page in this tab: there is access to its origin. */
  readable(tabId: number, origin: string): void {
    const before = this.tabs.get(tabId);
    this.tabs.set(tabId, origin);
    const changed = this.ended.delete(origin);
    if (before !== undefined && before !== origin) void this.lose(before);
    if (changed) this.notify();
  }

  /** The tab closed, or a finished load in it couldn't be read or isn't a store we know. */
  async lost(tabId: number): Promise<void> {
    const origin = this.tabs.get(tabId);
    if (origin === undefined) return;
    this.tabs.delete(tabId);
    await this.lose(origin);
  }

  /** Lasting access to this site was given (§12.2): jobs that missed it can go on. */
  given(origin: string): void {
    if (this.ended.delete(origin)) this.notify();
  }

  /** Lasting access was taken away: only a tab still on the site keeps its click's access. */
  takenAway(origin: string): Promise<void> {
    return this.lose(origin);
  }

  /** Tabs whose loads are worth reading again in the background, to notice a store left. */
  watches(tabId: number): boolean {
    return this.tabs.has(tabId);
  }

  hasEnded(origin: string): boolean {
    return this.ended.has(origin);
  }

  follow(onChange: () => void): () => void {
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
    };
  }

  private async lose(origin: string): Promise<void> {
    // Another tab still on the store keeps its own click's access.
    for (const other of this.tabs.values()) if (other === origin) return;
    if (await this.lasting(origin)) return;
    if (this.ended.has(origin)) return;
    for (const other of this.tabs.values()) if (other === origin) return;
    this.ended.add(origin);
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
