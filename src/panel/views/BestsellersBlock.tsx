// The store's best-selling order beside the product list (SRS F7b): the button for its first page and
// each next one, what was read, and why it can't be. Always said to be an order, never sales numbers.
import { isOffered } from '../../app/bestsellers';
import { STRINGS } from '../../shared/strings';
import type { BestsellersView } from '../bestsellers';

const B = STRINGS.browse.bestsellers;

const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function BestsellersBlock({
  order,
  onFirst,
}: {
  order: BestsellersView;
  /** The first page was read: the list can show it. */
  onFirst(): void;
}) {
  const { found, missed, reading, notLoaded, read } = order;
  const offered = isOffered(order);
  const more = found === null || !found.end;
  const status = [
    ...(reading === null
      ? []
      : [reading.wait === null ? B.reading : STRINGS.checkingWait[reading.wait]]),
    ...(found === null ? [] : [B.top(found.keys.length)]),
    ...(missed === null || reading !== null
      ? []
      : [(offered ? B.notRead : B.notOffered)(B.missed[missed])]),
  ].join(' ');
  return (
    <div role="group" aria-label={B.heading} className="browse__enrich">
      <p role="status">{status}</p>
      {found === null ? null : (
        <p className="panel__muted">
          {[
            B.readAt(found.pages, timeOf(found.at)),
            ...(found.by === 'handle' ? [B.byLinks] : []),
            ...(notLoaded === 0 ? [] : [B.notLoaded(notLoaded)]),
            ...(found.end ? [B.all] : []),
          ].join(' ')}
        </p>
      )}
      {offered ? (
        // Kept focusable while it reads and after the last page, so a keyboard user's focus isn't
        // lost with it.
        <button
          type="button"
          className="quiet"
          aria-disabled={reading !== null || !more}
          onClick={() => {
            const first = found === null;
            // A fault of ours is said too: the page "couldn't be loaded".
            void read().then(
              (done) => {
                if (done && first) onFirst();
              },
              () => undefined,
            );
          }}
        >
          {missed !== null && reading === null ? B.again : found === null ? B.read : B.readNext}
        </button>
      ) : null}
      {offered && more && reading === null ? (
        <p className="panel__muted">{found === null ? B.hint : B.nextHint(found.perPage)}</p>
      ) : null}
    </div>
  );
}
