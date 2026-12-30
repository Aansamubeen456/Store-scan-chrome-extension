// The store profile card (SRS F2 Output). Every value names its source, visibly and on hover (F2
// acceptance, R235); store-written text is shown as plain text only — React escapes it. The
// counts always show: "unknown" when the store didn't report them (F2 edge case "/meta.json
// 404"). The theme's labels are F3's; apps have their own tab (F4). The oldest product date is there
// once products were loaded (F5).
import { useContext, useState } from 'react';
import type { Sourced, StoreProfile } from '../../core/shopify/profile';
import { themeLabels, type ThemeLabel } from '../../core/shopify/theme';
import { COUNT_CAP } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { FingerprintsContext } from '../fingerprints';
import type { OldestProduct } from '../oldest-product';
import { dayOf } from './day';

type Row = Exclude<keyof StoreProfile, 'theme'>;

const ROWS: readonly Row[] = [
  'name',
  'domain',
  'myshopifyDomain',
  'productCount',
  'collectionCount',
  'country',
  'marketCountry',
  'baseCurrency',
  'viewingCurrency',
  'locale',
  'marketRoot',
];

/** Long ones have a line to themselves; the others stand two by two. */
const WIDE: readonly Row[] = ['name', 'domain', 'myshopifyDomain'];

/** Shown as "unknown" when no source gave them; other rows are left out. */
const ALWAYS_SHOWN: readonly Row[] = ['productCount', 'collectionCount'];

function valueText(field: Sourced<string | number>): string {
  if (typeof field.value === 'string') return field.value;
  return field.value === COUNT_CAP
    ? STRINGS.profile.countOver
    : field.value.toLocaleString('en-US');
}

export const dateTimeOf = (at: number): string =>
  new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

type ThemeSource = NonNullable<StoreProfile['theme']>['source'];

/** One F3 label: its text, its source, and for a Theme Store theme the link to its page. */
function ThemeLine({ label, source }: { label: ThemeLabel; source: ThemeSource | undefined }) {
  const fromList = label.kind === 'theme-store' || label.kind === 'update';
  const title = fromList
    ? STRINGS.theme.listSourceTitle(label.entry.checkedAt)
    : source === undefined
      ? undefined
      : STRINGS.profile.sourceTitle[source];
  const sourceText = fromList
    ? STRINGS.theme.listSource
    : source === undefined
      ? undefined
      : STRINGS.profile.source[source];
  return (
    <li title={title}>
      <span className="profile__value">{labelText(label)}</span>
      {sourceText === undefined ? null : (
        <>
          {' '}
          <span className="profile__source">({sourceText})</span>
        </>
      )}
      {label.kind === 'theme-store' && label.entry.url !== undefined ? (
        <>
          {' '}
          <a href={label.entry.url} target="_blank" rel="noreferrer">
            {STRINGS.theme.themeStoreLink}
          </a>
        </>
      ) : null}
    </li>
  );
}

function labelText(label: ThemeLabel): string {
  switch (label.kind) {
    case 'headless':
      return STRINGS.theme.headless;
    case 'reports':
      return STRINGS.theme.reports(label.schemaName, label.schemaVersion);
    case 'named':
      return STRINGS.theme.named(label.name);
    case 'theme-store':
      return STRINGS.theme.themeStore(label.entry.name, label.entry.developer);
    case 'unlisted':
      return STRINGS.theme.unlisted(label.themeStoreId);
    case 'outside':
      return STRINGS.theme.outside;
    case 'custom':
      return STRINGS.theme.custom;
    case 'renamed':
      return STRINGS.theme.renamed(label.name);
    case 'update':
      return STRINGS.theme.update(label.from, label.to);
    case 'not-live':
      return STRINGS.theme.notLive(label.role);
  }
}

/**
 * F3's labels for a theme, with the list start-up seeded. A headless store (S4) gets it on its own,
 * with no theme: whether or not the page gave any value for a profile card.
 */
export function ThemeSection({
  theme,
  headless,
}: {
  theme: StoreProfile['theme'];
  headless: boolean;
}) {
  const list = useContext(FingerprintsContext);
  // "Update available" depends on how old our entry is: measured when the card first shows.
  const [now] = useState(Date.now);
  const labels = themeLabels({ theme: theme?.value, headless }, list, now);
  if (labels.length === 0) return null;
  return (
    <section className="profile__theme" aria-label={STRINGS.theme.heading}>
      <h4 className="profile__subheading">{STRINGS.theme.heading}</h4>
      <ul className="profile__labels">
        {labels.map((label) => (
          <ThemeLine key={label.kind} label={label} source={theme?.source} />
        ))}
      </ul>
      {/* F3: theme A/B testing apps can serve different visitors different themes. */}
      {headless ? null : <p className="profile__note">{STRINGS.theme.served}</p>}
    </section>
  );
}

/** F2's "oldest product date": labelled as exactly that, since it isn't when the store began. */
function OldestRow({ oldest }: { oldest: OldestProduct }) {
  const { day, products, complete, at } = oldest;
  return (
    <div className="profile__row profile__row--wide">
      <dt>{STRINGS.profile.oldest.label}</dt>
      <dd title={STRINGS.profile.oldest.sourceTitle(dateTimeOf(at))}>
        <span className="profile__value">{dayOf(day)}</span>{' '}
        <span className="profile__source">
          ({STRINGS.profile.oldest.source(products, complete)})
        </span>
      </dd>
    </div>
  );
}

export function ProfileCard({
  profile,
  asOf,
  oldest = null,
  headless = false,
}: {
  profile: StoreProfile;
  asOf?: number;
  /** From the latest product load; null without one. */
  oldest?: OldestProduct | null;
  /** S4: the view shows "Headless — no Online Store theme" itself, so the card shows no theme. */
  headless?: boolean;
}) {
  return (
    <section className="profile card" aria-label={STRINGS.profile.heading}>
      <h3 className="profile__heading">
        {asOf === undefined ? STRINGS.profile.heading : STRINGS.profile.asOf(dateTimeOf(asOf))}
      </h3>
      <dl className="profile__list">
        {ROWS.map((row) => {
          const field = profile[row];
          if (field === undefined && !ALWAYS_SHOWN.includes(row)) return null;
          return (
            <div
              className={WIDE.includes(row) ? 'profile__row profile__row--wide' : 'profile__row'}
              key={row}
            >
              <dt>{STRINGS.profile.label[row]}</dt>
              {field === undefined ? (
                <dd title={STRINGS.profile.unknownTitle}>
                  <span className="profile__value">{STRINGS.profile.unknown}</span>
                </dd>
              ) : (
                <dd title={STRINGS.profile.sourceTitle[field.source]}>
                  <span className="profile__value">{valueText(field)}</span>{' '}
                  <span className="profile__source">({STRINGS.profile.source[field.source]})</span>
                </dd>
              )}
            </div>
          );
        })}
        {oldest === null ? null : <OldestRow oldest={oldest} />}
      </dl>
      {headless ? null : <ThemeSection theme={profile.theme} headless={false} />}
    </section>
  );
}
