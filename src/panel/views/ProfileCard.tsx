// The store profile card (SRS F2 Output). Every value names its source, visibly and on hover (F2
// acceptance, R235); store-written text is shown as plain text only — React escapes it. The
// counts always show: "unknown" when the store didn't report them (F2 edge case "/meta.json
// 404"). Theme labels are F3's (M1 slice E), apps F4's (M3), the oldest product date F5's (M2).
import { COUNT_CAP, type Sourced, type StoreProfile } from '../../core/shopify/profile';
import { STRINGS } from '../../shared/strings';

type Row = Exclude<keyof StoreProfile, 'theme'>;

const ROWS: readonly Row[] = [
  'name',
  'domain',
  'myshopifyDomain',
  'country',
  'marketCountry',
  'baseCurrency',
  'viewingCurrency',
  'locale',
  'marketRoot',
  'productCount',
  'collectionCount',
];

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

export function ProfileCard({ profile, asOf }: { profile: StoreProfile; asOf?: number }) {
  return (
    <section className="profile" aria-label={STRINGS.profile.heading}>
      <h3 className="profile__heading">
        {asOf === undefined ? STRINGS.profile.heading : STRINGS.profile.asOf(dateTimeOf(asOf))}
      </h3>
      <dl className="profile__list">
        {ROWS.map((row) => {
          const field = profile[row];
          if (field === undefined && !ALWAYS_SHOWN.includes(row)) return null;
          return (
            <div className="profile__row" key={row}>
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
      </dl>
    </section>
  );
}
