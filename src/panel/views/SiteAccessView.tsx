// "Site access" in Settings (SRS F11, F14; docs/DESIGN.md §12.2): every site Store Scan may read, each
// with Revoke. The store's own access comes from the click and isn't here.
import { useRef, useSyncExternalStore } from 'react';
import type { SiteAccess } from '../../app/site-access';
import { STRINGS } from '../../shared/strings';

const A = STRINGS.siteAccess;

export function SiteAccessView({ sites }: { sites: SiteAccess }) {
  const origins = useSyncExternalStore(sites.follow, sites.list);
  const all = useRef<HTMLDivElement>(null);
  const revoke = (origin: string): void => {
    // The button goes with its site: the keyboard's place stays in this list.
    all.current?.focus();
    void sites.revoke(origin).catch(() => undefined);
  };
  return (
    <div ref={all} role="group" aria-label={A.heading} tabIndex={-1}>
      {origins.length === 0 ? (
        <p>{A.none}</p>
      ) : (
        <>
          <p className="panel__muted">{A.hint}</p>
          <ul className="panel__list">
            {origins.map((origin) => (
              <li key={origin}>
                {origin}{' '}
                <button
                  type="button"
                  aria-label={A.revokeOne(origin)}
                  onClick={() => revoke(origin)}
                >
                  {A.revoke}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
