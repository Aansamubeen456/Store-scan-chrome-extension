// A change in words (SRS F13): old and new values as text, prices with the loads' currency.
import type { Change, ValueField } from '../../core/history/compare';
import type { ChangedItem } from '../../core/history/changes';
import { groupText, type ChangeWords } from '../../core/history/compare-words';
import { STRINGS } from '../../shared/strings';
import { priceText } from './money';
import { dateTimeOf } from './ProfileCard';

const W = STRINGS.compare;

/** A row's line: its kinds of change, with the product's price if that moved. */
export function rowText({ groups, price, dates }: ChangedItem, words: ChangeWords): string {
  const texts = groups.map((group) => groupText(group, words));
  if (price !== undefined) {
    const [before, after] = [price.before, price.after].map((one) =>
      priceText(one, words.currency),
    );
    if (before !== undefined && after !== undefined && before !== after) {
      texts.unshift(W.fromTo(before, after));
    }
  }
  if (dates?.published) texts.push(W.publishedOn(dates.published));
  return texts.join(' · ');
}

function valueText(field: ValueField, value: string | null, { currency }: ChangeWords): string {
  if (value === null) return W.none;
  switch (field) {
    case 'price':
    case 'compareAtPrice':
      return STRINGS.browse.money(value, currency);
    case 'grams':
      return W.grams(Number(value));
    case 'productsCount':
      return Number(value).toLocaleString();
    case 'publishedAt':
      return dateTimeOf(Date.parse(value));
    case 'requiresShipping':
    case 'taxable':
      return value === 'yes' ? STRINGS.browse.detail.yes : STRINGS.browse.detail.no;
    default:
      return value;
  }
}

/** One change of a product or of one of its variants, as a sentence. */
export function changeText(change: Change, words: ChangeWords): string {
  switch (change.field) {
    case 'onSale':
      return change.after === 'yes' ? W.groups['sale-started'] : W.groups['sale-ended'];
    case 'available':
      return change.after === 'yes' ? W.groups.available : W.groups.unavailable;
    case 'description':
      return W.groups.description;
    case 'variantOrder':
      return W.variantOrder;
    case 'variantImage':
      return W.variantImage;
    case 'collectionImage':
      return W.groups.image;
    case 'membersAdded':
      return W.membersAdded(change.count);
    case 'membersGone':
      return W.membersGone(change.count);
    case 'variantAdded':
      return W.variantAdded;
    case 'variantGone':
      return W.variantGone;
    case 'tags':
      return W.tags(change.added, change.gone);
    case 'images':
      return W.images(change);
    default:
      return W.value(
        W.fields[change.field],
        valueText(change.field, change.before, words),
        valueText(change.field, change.after, words),
      );
  }
}
