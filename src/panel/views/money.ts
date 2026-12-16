// Prices as the panel shows them (SRS F7): the store's exact decimal text with the data currency,
// or "currency not confirmed" (F5 step 0) — never a price without its currency label.
import type { PriceRange } from '../../core/model/definitions';
import { STRINGS } from '../../shared/strings';

export function priceText(price: PriceRange | null, currency: string | null): string {
  if (price === null) return STRINGS.browse.noPrice;
  return price.min === price.max
    ? STRINGS.browse.money(price.min, currency)
    : STRINGS.browse.priceRange(price.min, price.max, currency);
}

export function amountText(amount: string | undefined, currency: string | null): string {
  return amount === undefined || amount === ''
    ? STRINGS.browse.detail.notGiven
    : STRINGS.browse.money(amount, currency);
}
