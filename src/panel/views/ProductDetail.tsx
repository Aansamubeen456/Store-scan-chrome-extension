// A product's details (SRS F7 detail view): its facts, the variants table (options, price,
// compare-at, SKU, available to buy) and tags, and the description as plain text. Store text is
// shown as text only (F2); the description's HTML is parsed into an inert document and only its
// text is kept (panel/dom/text.ts), so nothing in it is fetched or run.
import { useEffect, useMemo, useRef, useState } from 'react';
import { readProduct } from '../../app/browse';
import type { SavedProduct } from '../../db/browse';
import type { StoreScanDb } from '../../db/open';
import { productAvailability, productPrice } from '../../core/model/definitions';
import { STRINGS } from '../../shared/strings';
import { htmlToText } from '../dom/text';
import { amountText, priceText } from './money';

const D = STRINGS.browse.detail;

function Facts({ saved, currency }: { saved: SavedProduct; currency: string | null }) {
  const { product } = saved;
  const lines = [
    D.handle(product.handle),
    priceText(productPrice(product), currency),
    STRINGS.browse.availabilityOf[productAvailability(product)],
    ...(product.vendor ? [D.vendor(product.vendor)] : []),
    ...(product.productType ? [D.productType(product.productType)] : []),
    ...(product.createdAt ? [D.created(product.createdAt.slice(0, 10))] : []),
    ...(product.publishedAt ? [D.published(product.publishedAt.slice(0, 10))] : []),
    D.images(product.images.length),
  ];
  return (
    <ul className="panel__list">
      {lines.map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ul>
  );
}

function Variants({ saved, currency }: { saved: SavedProduct; currency: string | null }) {
  const { product, row } = saved;
  const flag = (value: boolean | undefined) =>
    value === undefined ? D.notGiven : value ? D.yes : D.no;
  return (
    <>
      <h4 className="browse__subheading">{D.variants}</h4>
      {row.variantsMayBeCut ? <p>{D.variantsCut}</p> : null}
      <div className="browse__table">
        <table>
          <thead>
            <tr>
              <th scope="col">{D.option}</th>
              <th scope="col">{D.price}</th>
              <th scope="col">{D.compareAt}</th>
              <th scope="col">{D.sku}</th>
              <th scope="col">{D.available}</th>
            </tr>
          </thead>
          <tbody>
            {product.variants.map((variant) => (
              <tr key={variant.id}>
                <td>
                  {variant.options.length > 0 ? variant.options.join(' / ') : (variant.title ?? '')}
                </td>
                <td>{amountText(variant.price, currency)}</td>
                <td>{amountText(variant.compareAtPrice, currency)}</td>
                <td>{variant.sku ?? ''}</td>
                <td>{flag(variant.available)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function ProductDetail({
  db,
  snapshotId,
  productId,
  currency,
  onBack,
}: {
  db: StoreScanDb;
  snapshotId: string;
  productId: string;
  currency: string | null;
  onBack(): void;
}) {
  const [saved, setSaved] = useState<SavedProduct | null | 'reading' | 'failed'>('reading');
  const back = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // The view is made afresh for each product it opens, so it starts as "reading".
    let current = true;
    readProduct(db, snapshotId, productId).then(
      (found) => {
        if (current) setSaved(found);
      },
      () => {
        if (current) setSaved('failed');
      },
    );
    return () => {
      current = false;
    };
  }, [db, snapshotId, productId]);

  // The view replaces the list: focus moves to its first control, not back to the page's top.
  useEffect(() => back.current?.focus(), []);

  const description = useMemo(
    () =>
      typeof saved === 'object' && saved !== null && saved.product.bodyHtml
        ? htmlToText(saved.product.bodyHtml)
        : '',
    [saved],
  );

  const product = typeof saved === 'object' && saved !== null ? saved.product : null;
  const title = product?.title ? product.title : STRINGS.browse.untitled;
  return (
    <article className="browse__detail" aria-label={product === null ? undefined : title}>
      <button ref={back} type="button" onClick={onBack}>
        {D.back}
      </button>
      {saved === 'reading' ? <p className="panel__muted">{STRINGS.browse.reading}</p> : null}
      {saved === 'failed' || saved === null ? <p>{D.readFailed}</p> : null}
      {product !== null && typeof saved === 'object' && saved !== null ? (
        <>
          <h3 className="profile__subheading">{title}</h3>
          <Facts saved={saved} currency={currency} />
          <Variants saved={saved} currency={currency} />
          <h4 className="browse__subheading">{D.tags}</h4>
          {product.tags.length === 0 ? (
            <p className="panel__muted">{D.noTags}</p>
          ) : (
            <ul className="browse__tags">
              {product.tags.map((tag, i) => (
                <li key={i}>{tag}</li>
              ))}
            </ul>
          )}
          <h4 className="browse__subheading">{D.description}</h4>
          {description === '' ? (
            <p className="panel__muted">{D.noDescription}</p>
          ) : (
            <>
              <p className="panel__muted">{D.plainText}</p>
              <div
                className="browse__description"
                role="region"
                aria-label={D.description}
                tabIndex={0}
              >
                {description}
              </div>
            </>
          )}
        </>
      ) : null}
    </article>
  );
}
