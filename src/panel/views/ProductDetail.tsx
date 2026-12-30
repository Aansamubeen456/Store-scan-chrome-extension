// A product's details (SRS F7 detail view): its facts, the gallery, the variants table (options,
// price, compare-at, SKU, available to buy), tags and the description. Store text is shown as text
// only (F2). The description is plain text by default — its HTML parsed into an inert document and
// only its text kept (panel/dom/text.ts) — or, on request, formatted in a sandboxed frame (§11.3).
import { useEffect, useMemo, useRef, useState } from 'react';
import { readProduct } from '../../app/browse';
import type { ImageRecord } from '../../core/catalog/record';
import type { SavedProduct } from '../../db/browse';
import type { ProductsSnapshotRow } from '../../db/schema';
import { productAvailability, productPrice } from '../../core/model/definitions';
import { GALLERY_WIDTH } from '../../core/shopify/images';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';
import { htmlToText } from '../dom/text';
import { useSetting } from '../settings';
import { FormattedDescription } from './FormattedDescription';
import { ImagesBlock, type ImagesBusy, type ImagesChoice } from './ImagesBlock';
import { Icon } from './Icon';
import { timeOf } from './JobRow';
import { amountText, priceText } from './money';
import { RemoteImage } from './RemoteImage';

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

/** Shown at first: a product may list up to 250 images, and each is a request. */
const GALLERY_FIRST = 12;

function Gallery({
  images,
  origin,
  title,
}: {
  images: readonly ImageRecord[];
  origin: string;
  title: string;
}) {
  const [all, setAll] = useState(false);
  if (images.length === 0) return null;
  const shown = all ? images : images.slice(0, GALLERY_FIRST);
  return (
    <>
      <h4 className="browse__subheading">{D.gallery}</h4>
      <ul className="browse__gallery">
        {shown.map((image, i) => (
          <li key={`${i}:${image.src}`}>
            <RemoteImage
              key={image.src}
              src={image.src}
              origin={origin}
              width={GALLERY_WIDTH}
              alt={image.alt ? image.alt : D.imageAlt(title, i + 1, images.length)}
              className="browse__picture"
            />
          </li>
        ))}
      </ul>
      {shown.length < images.length ? (
        <button type="button" onClick={() => setAll(true)}>
          {D.showAllImages(images.length)}
        </button>
      ) : null}
    </>
  );
}

function Variants({ saved, currency }: { saved: SavedProduct; currency: string | null }) {
  const { product, row } = saved;
  const flag = (value: boolean | undefined) =>
    value === undefined ? D.notGiven : value ? D.yes : D.no;
  // `products.json` has no barcodes: the column shows once enrichment found some (F5, D78).
  const barcodes = product.variants.some((variant) => (variant.barcode ?? '') !== '');
  return (
    <>
      <h4 className="browse__subheading">{D.variants}</h4>
      {row.variantsMayBeCut ? <p>{D.variantsCut}</p> : null}
      {row.moreVariants !== undefined ? (
        <p className="panel__muted">{D.moreVariants(row.moreVariants.added)}</p>
      ) : null}
      {row.enriched !== undefined ? (
        <p className="panel__muted">
          {D.enriched(timeOf(row.enriched.at), row.enriched.fields.length > 0)}
        </p>
      ) : null}
      <div className="browse__table">
        <table>
          <thead>
            <tr>
              <th scope="col">{D.option}</th>
              <th scope="col">{D.price}</th>
              <th scope="col">{D.compareAt}</th>
              <th scope="col">{D.sku}</th>
              {barcodes ? <th scope="col">{D.barcode}</th> : null}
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
                {barcodes ? <td>{variant.barcode ?? ''}</td> : null}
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
  tools,
  snapshot,
  productId,
  imagesBusy,
  onBack,
}: {
  tools: CatalogTools;
  /** Its origin is the connected address: images are judged against it (§9.8, §11.3). */
  snapshot: ProductsSnapshotRow;
  productId: string;
  imagesBusy: ImagesBusy;
  onBack(): void;
}) {
  const { db } = tools;
  const { id: snapshotId, origin, currency } = snapshot;
  // The load may still be adding this product's variants past 250 (F5 step 2b).
  const cut = snapshot.report.variantsMayBeCut.includes(productId);
  const [saved, setSaved] = useState<SavedProduct | null | 'reading' | 'failed'>('reading');
  /** Null until the user says so: then the setting decides (F14). */
  const [chosen, setFormatted] = useState<boolean | null>(null);
  const view = useSetting('descriptionView');
  const formatted = chosen ?? view === 'formatted';
  const back = useRef<HTMLButtonElement>(null);
  const imageChoices = useMemo<ImagesChoice[]>(
    () => [{ kind: 'product', count: 1, productIds: [productId] }],
    [productId],
  );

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
  }, [db, snapshotId, productId, cut]);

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
      <button ref={back} type="button" className="quiet" onClick={onBack}>
        <Icon name="back" />
        {D.back}
      </button>
      {saved === 'reading' ? <p className="panel__muted">{STRINGS.browse.reading}</p> : null}
      {saved === 'failed' || saved === null ? <p>{D.readFailed}</p> : null}
      {product !== null && typeof saved === 'object' && saved !== null ? (
        <>
          <h3 className="browse__title">{title}</h3>
          <Facts saved={saved} currency={currency} />
          <Gallery images={product.images} origin={origin} title={title} />
          {product.images.length > 0 ? (
            <ImagesBlock
              label={STRINGS.images.openProduct}
              tools={tools}
              snapshot={snapshot}
              choices={imageChoices}
              busy={imagesBusy}
              handle={product.handle}
            />
          ) : null}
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
              <button
                type="button"
                aria-pressed={formatted}
                onClick={() => setFormatted(!formatted)}
              >
                {D.formatted}
              </button>
              {formatted ? (
                <FormattedDescription
                  key={product.id}
                  html={product.bodyHtml ?? ''}
                  origin={origin}
                />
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
          )}
        </>
      ) : null}
    </article>
  );
}
