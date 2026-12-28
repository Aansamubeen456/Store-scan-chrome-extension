// Access to other sites, for the jobs that need it (SRS F11 "Host permission rule"; docs/DESIGN.md
// §12.2; D57). Chrome's permissions are the extension's, not a job's: `hostGrants` says which jobs
// use a site, and it is removed when none is left, unless the user wants it remembered. Checked and
// removed under one lock, so no window removes a site another one is starting to use.
import { forgetGrant, grants, settleGrants, useSites } from '../db/grants';
import type { StoreScanDb } from '../db/open';
import {
  followAccess,
  hasLastingAccess,
  lastingOrigins,
  removeAccess,
  requestNow,
} from '../platform/permissions';

const LOCK = 'permissions';

/** One question to Chrome, asked inside a click. */
export interface SiteAsk {
  origins: readonly string[];
  /** Those there was no access to before: only these are ours to remove again. */
  mine: ReadonlySet<string>;
  granted: Promise<boolean>;
}

export interface AccessChange {
  added: readonly string[];
  removed: readonly string[];
}

export interface SitePlatform {
  request: typeof requestNow;
  has: typeof hasLastingAccess;
  remove: typeof removeAccess;
  all: typeof lastingOrigins;
  follow: typeof followAccess;
}

const CHROME: SitePlatform = {
  request: requestNow,
  has: hasLastingAccess,
  remove: removeAccess,
  all: lastingOrigins,
  follow: followAccess,
};

/** One per panel page. */
export class SiteAccess {
  /** The sites we have lasting access to, kept at hand: a click can't wait to ask Chrome. */
  private readonly known = new Set<string>();
  private listed: readonly string[] = [];
  private readonly listeners = new Set<(change: AccessChange) => void>();
  private readonly unfollow: () => void;
  private sweeping: Promise<void> | null = null;
  private sweepAgain = false;

  constructor(
    private readonly db: StoreScanDb,
    private readonly platform: SitePlatform = CHROME,
    private readonly locks: LockManager = navigator.locks,
  ) {
    this.unfollow = platform.follow(({ added, removed }) => {
      for (const origin of added) this.known.add(origin);
      for (const origin of removed) {
        this.known.delete(origin);
        // Taken away, by us or on Chrome's own page: nothing is left to remove later.
        void platform
          .has(origin)
          .then((back) => (back ? undefined : forgetGrant(db, origin)))
          .catch(() => undefined);
      }
      this.notify({ added, removed });
    });
    void platform.all().then(
      (origins) => {
        for (const origin of origins) this.known.add(origin);
        this.notify({ added: origins, removed: [] });
      },
      () => undefined,
    );
  }

  /**
   * Asks for access to these sites: the first statement of a click, before any `await` (F11). The
   * whole list, always: another window may have removed one since the dialog opened, and Chrome
   * asks only about those we lack.
   */
  ask(origins: readonly string[]): SiteAsk {
    // As it is before the answer comes.
    const mine = new Set(origins.filter((one) => !this.known.has(one)));
    return { origins, mine, granted: this.platform.request(origins) };
  }

  /** Starts or resumes a job that uses these sites, if the user allowed them. */
  async use<T>(
    { origins, mine, granted }: SiteAsk,
    { jobId, remember }: { jobId: string; remember: boolean },
    begin: () => Promise<T>,
  ): Promise<T> {
    if (!(await granted)) return begin();
    return this.locks.request(LOCK, async () => {
      // A job that ended meanwhile may have had one removed; Chrome gives that back unasked.
      const kept = await Promise.all(origins.map((origin) => this.platform.has(origin)));
      if (kept.includes(false)) await this.platform.request(origins);
      await useSites(this.db, jobId, { origins, mine }, remember, Date.now());
      return begin();
    });
  }

  /** Which of these sites can be read right now. */
  async readable(origins: readonly string[]): Promise<Set<string>> {
    const has = await Promise.all(origins.map((origin) => this.platform.has(origin)));
    return new Set(origins.filter((_, at) => has[at]));
  }

  /** Every site with lasting access (F14 "Site access"); the same list until it changes. */
  readonly list = (): readonly string[] => this.listed;

  /** Takes a site's access away at once; the jobs that use it pause (F11 "Revoke"). */
  async revoke(origin: string): Promise<void> {
    await this.locks.request(LOCK, async () => {
      await forgetGrant(this.db, origin);
      await this.platform.remove(origin);
    });
  }

  /** Removes the access nothing needs any more. Called on every job change: cheap without any. */
  sweep(): Promise<void> {
    if (this.sweeping !== null) {
      this.sweepAgain = true;
      return this.sweeping;
    }
    this.sweeping = this.sweepNow().finally(() => {
      this.sweeping = null;
    });
    return this.sweeping;
  }

  private async sweepNow(): Promise<void> {
    do {
      this.sweepAgain = false;
      if ((await grants(this.db)).length === 0) continue;
      await this.locks.request(LOCK, async () => {
        for (const origin of await settleGrants(this.db)) {
          await this.platform.remove(origin);
          await forgetGrant(this.db, origin);
        }
      });
    } while (this.sweepAgain);
  }

  /** Called when access is given or taken away. */
  readonly follow = (onChange: (change: AccessChange) => void): (() => void) => {
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
    };
  };

  close(): void {
    this.unfollow();
    this.listeners.clear();
  }

  private notify(change: AccessChange): void {
    this.listed = [...this.known].toSorted();
    for (const listener of this.listeners) listener(change);
  }
}
