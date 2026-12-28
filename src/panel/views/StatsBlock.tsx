// The product list's statistics (SRS F7 "Stats panel"): of the products the list shows, worked out only
// while this is open. Prices carry their currency; shares say of how many. The months are drawn as
// columns, with every number in the table below them.
import { useId, useMemo, useState } from 'react';
import type { BrowseItem } from '../../core/model/browse';
import { statsOf, type ProductStats, type Top } from '../../core/model/stats';
import { STRINGS } from '../../shared/strings';

const S = STRINGS.browse.stats;

/** `2026-05` as the browser writes a month: "May 2026". */
function monthText(month: string): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year ?? 0, (number ?? 1) - 1, 1)).toLocaleDateString([], {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function Figures({ stats, currency }: { stats: ProductStats; currency: string | null }) {
  const { products, price, onSale, notAvailable, withoutPrice, availabilityUnknown } = stats;
  const money = (amount: string): string => STRINGS.browse.money(amount, currency);
  const figures: [string, string][] = [
    [S.products, products.toLocaleString()],
    ...(price === null
      ? []
      : ([
          [S.low, money(price.low)],
          [S.median, money(price.median)],
          [S.high, money(price.high)],
        ] as [string, string][])),
    [S.onSale, S.share(onSale, products)],
    [S.notAvailable, S.share(notAvailable, products - availabilityUnknown)],
  ];
  const notes = [
    ...(price === null ? [] : [S.priceNote]),
    ...(withoutPrice === 0 ? [] : [S.withoutPrice(withoutPrice)]),
    ...(availabilityUnknown === 0 ? [] : [S.availabilityUnknown(availabilityUnknown)]),
  ];
  return (
    <>
      <dl className="stats__figures">
        {figures.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {notes.length === 0 ? null : <p className="panel__muted">{notes.join(' ')}</p>}
    </>
  );
}

function TopTable({ kind, top, of }: { kind: keyof typeof S.noValues; top: Top; of: number }) {
  if (top.values.length === 0) return <p>{S.noValues[kind]}</p>;
  const rest = [
    ...(top.more === 0 ? [] : [S.more(top.more)]),
    ...(top.without === 0 ? [] : [S.without(top.without)]),
  ];
  return (
    <>
      <table className="stats__table">
        <thead>
          <tr>
            <th scope="col">{S[kind]}</th>
            <th scope="col">{S.count}</th>
          </tr>
        </thead>
        <tbody>
          {top.values.map(([name, count]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{S.share(count, of)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rest.length === 0 ? null : <p className="panel__muted">{rest.join(' · ')}</p>}
    </>
  );
}

type Months = ProductStats['created']['months'];

/** One column a month. The line under it names the tallest, or the one the pointer is over. */
function MonthColumns({ months }: { months: Months }) {
  const [over, setOver] = useState<number | null>(null);
  const highest = months.reduce((most, one) => (one.count > most.count ? one : most));
  const pointed = over === null ? undefined : months[over];
  const say = ({ month, count }: Months[number]): string => S.month(monthText(month), count);
  return (
    // For the eye and the mouse; the sentence and the table say the same in words.
    <>
      <div className="stats__chart" aria-hidden="true">
        <span className="stats__top">{highest.count.toLocaleString()}</span>
        <div
          className="stats__columns"
          data-many={months.length > 120 ? 'most' : months.length > 40 ? 'more' : undefined}
          onPointerMove={(event) => {
            // The nearest column: a month can be two pixels wide.
            const { left, width } = event.currentTarget.getBoundingClientRect();
            const at = Math.floor(((event.clientX - left) / width) * months.length);
            setOver(Math.min(months.length - 1, Math.max(0, at)));
          }}
          onPointerLeave={() => setOver(null)}
        >
          {months.map((one, i) => (
            <span key={one.month} data-over={i === over || undefined}>
              <span style={{ height: `${(one.count / highest.count) * 100}%` }} />
            </span>
          ))}
        </div>
        <div className="stats__ends">
          <span>{monthText(months[0]?.month ?? '')}</span>
          {months.length > 1 ? <span>{monthText(months.at(-1)?.month ?? '')}</span> : null}
        </div>
      </div>
      <p className="stats__say">
        {pointed === undefined ? S.most(say(highest)) : <strong>{say(pointed)}</strong>}
      </p>
    </>
  );
}

function Created({ created }: { created: ProductStats['created'] }) {
  const heading = useId();
  const { months, undated } = created;
  return (
    <section aria-labelledby={heading}>
      <h4 id={heading} className="profile__subheading">
        {S.created}
      </h4>
      {months.length === 0 ? (
        <p>{S.noDates}</p>
      ) : (
        <>
          <MonthColumns months={months} />
          <p className="panel__muted">
            {S.createdNote}
            {undated === 0 ? '' : ` ${S.undated(undated)}`}
          </p>
          <details>
            <summary>{S.asTable}</summary>
            <table className="stats__table">
              <thead>
                <tr>
                  <th scope="col">{S.monthHeading}</th>
                  <th scope="col">{S.count}</th>
                </tr>
              </thead>
              <tbody>
                {months
                  .filter(({ count }) => count > 0)
                  .map(({ month, count }) => (
                    <tr key={month}>
                      <th scope="row">{monthText(month)}</th>
                      <td>{count.toLocaleString()}</td>
                    </tr>
                  ))
                  .reverse()}
              </tbody>
            </table>
          </details>
        </>
      )}
    </section>
  );
}

function Stats({
  items,
  total,
  currency,
  partial,
  gaps,
}: {
  items: readonly BrowseItem[];
  total: number;
  currency: string | null;
  partial: string | null;
  gaps: boolean;
}) {
  const stats = useMemo(() => statsOf(items), [items]);
  const { products } = stats;
  if (products === 0) return <p>{S.nothing}</p>;
  return (
    <>
      <p>
        {products === total ? S.ofAll(total) : S.ofShown(products, total)}
        {partial === null ? '' : ` ${partial}`}
        {gaps ? ` ${S.gaps}` : ''}
      </p>
      <Figures stats={stats} currency={currency} />
      <TopTable kind="vendors" top={stats.vendors} of={products} />
      <TopTable kind="productTypes" top={stats.productTypes} of={products} />
      <TopTable kind="tags" top={stats.tags} of={products} />
      <Created created={stats.created} />
    </>
  );
}

export function StatsBlock({
  open,
  onOpen,
  ...of
}: {
  open: boolean;
  onOpen(open: boolean): void;
  /** The products the list shows. */
  items: readonly BrowseItem[];
  /** How many are loaded. */
  total: number;
  currency: string | null;
  /** "Results cover…", while the load runs (F7). */
  partial: string | null;
  /** The load is over, and not whole. */
  gaps: boolean;
}) {
  return (
    <details
      className="browse__filters stats"
      open={open}
      onToggle={(event) => onOpen(event.currentTarget.open)}
    >
      <summary>{S.heading}</summary>
      {open ? <Stats {...of} /> : null}
    </details>
  );
}
