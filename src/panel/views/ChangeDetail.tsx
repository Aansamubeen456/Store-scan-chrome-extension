// What changed in one product or collection between two loads (SRS F13): its own changes, then those of
// each variant, or the products that came into it and went out. Compared again from the saved data, as
// the list keeps only the kinds of change. Store text is shown as plain text only.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  compareCollection,
  compareProduct,
  type ComparedCollectionDetail,
  type ComparedDetail,
  type ComparePair,
} from '../../app/compare';
import type { NamedProduct } from '../../core/export/changes';
import type { Change, CompareRules } from '../../core/history/compare';
import type { ChangedItem } from '../../core/history/changes';
import { groupText, type ChangeWords } from '../../core/history/compare-words';
import { dayOf } from '../../core/model/browse';
import { productPrice } from '../../core/model/definitions';
import type { StoreScanDb } from '../../db/open';
import { STRINGS } from '../../shared/strings';
import { changeText } from './change-words';
import { priceText } from './money';

const W = STRINGS.compare;
/** A product can hold 2,048 variants, and a collection every product of the store. */
const FIRST = 50;

interface VariantChanges {
  id: string;
  name: string;
  changes: Change[];
}

/** The product's own changes, and those of each variant, in the order given. */
function byVariant(changes: readonly Change[]): { own: Change[]; variants: VariantChanges[] } {
  const own: Change[] = [];
  const variants = new Map<string, VariantChanges>();
  for (const change of changes) {
    const variant = 'variant' in change ? change.variant : undefined;
    if (variant === undefined) {
      own.push(change);
      continue;
    }
    const known = variants.get(variant.id);
    if (known === undefined) variants.set(variant.id, { ...variant, changes: [change] });
    else known.changes.push(change);
  }
  return { own, variants: [...variants.values()] };
}

function Lines({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="panel__list">
      {lines.map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ul>
  );
}

/** A product only one of the loads has. */
function OnlyIn({
  item: { groups, dates, sameHandle },
  detail,
  words,
}: {
  item: ChangedItem;
  detail: ComparedDetail;
  words: ChangeWords;
}) {
  const saved = detail.after ?? detail.before;
  const [group] = groups;
  return (
    <>
      {group === undefined ? null : <p>{groupText(group, words)}</p>}
      {sameHandle === true ? <p>{W.sameHandle}</p> : null}
      <Lines
        lines={[
          ...(saved === null ? [] : [priceText(productPrice(saved.product), words.currency)]),
          ...(dates?.created ? [STRINGS.browse.detail.created(dates.created)] : []),
          ...(dates?.published ? [STRINGS.browse.detail.published(dates.published)] : []),
        ]}
      />
      {group === 'gone' && words.of === 'products' ? (
        <p className="panel__muted">{W.goneHint}</p>
      ) : null}
    </>
  );
}

function Changed({ changes, words }: { changes: readonly Change[]; words: ChangeWords }) {
  const [all, setAll] = useState(false);
  const { own, variants } = byVariant(changes);
  const shown = all ? variants : variants.slice(0, FIRST);
  const text = (change: Change): string => changeText(change, words);
  return (
    <>
      <Lines lines={own.map(text)} />
      {variants.length === 0 ? null : (
        <h4 className="browse__subheading">{STRINGS.browse.detail.variants}</h4>
      )}
      <ul className="changes__variants">
        {shown.map((variant) => (
          <li key={variant.id}>
            {variant.name === '' ? W.unnamed : variant.name}
            <Lines lines={variant.changes.map(text)} />
          </li>
        ))}
      </ul>
      {shown.length < variants.length ? (
        <button type="button" onClick={() => setAll(true)}>
          {W.allVariants(variants.length)}
        </button>
      ) : null}
    </>
  );
}

/** The products that came into a collection, or went out of it; one no saved list has by its id. */
function Members({ heading, products }: { heading: string; products: readonly NamedProduct[] }) {
  const [all, setAll] = useState(false);
  if (products.length === 0) return null;
  const shown = all ? products : products.slice(0, FIRST);
  return (
    <>
      <h4 className="browse__subheading">{heading}</h4>
      <ul className="panel__list">
        {shown.map(({ id, title, handle }) => (
          <li key={id}>{title || handle || W.unknownProduct(id)}</li>
        ))}
      </ul>
      {shown.length < products.length ? (
        <button type="button" onClick={() => setAll(true)}>
          {W.allMembers(products.length)}
        </button>
      ) : null}
    </>
  );
}

function CollectionChanges({
  item,
  detail: { compared, members },
  words,
}: {
  item: ChangedItem;
  detail: ComparedCollectionDetail;
  words: ChangeWords;
}) {
  const { before, after, changes } = compared;
  const [group] = item.groups;
  if (before === null || after === null) {
    const record = after ?? before;
    const published = dayOf(record?.publishedAt);
    return (
      <>
        {group === undefined ? null : <p>{groupText(group, words)}</p>}
        <Lines
          lines={[
            ...(record?.productsCountReported === undefined
              ? []
              : [W.onlyCount(record.productsCountReported)]),
            ...(published === null ? [] : [STRINGS.browse.detail.published(published)]),
          ]}
        />
      </>
    );
  }
  return (
    <>
      <Lines lines={changes.map((change) => changeText(change, words))} />
      {members === 'unread' ? <p>{W.membersUnread}</p> : null}
      {members === null || members === 'unread' ? null : (
        <>
          <Members heading={W.membersAddedHeading} products={members.added} />
          <Members heading={W.membersGoneHeading} products={members.gone} />
        </>
      )}
    </>
  );
}

/** Reads what the view shows. It is made afresh for each item it opens, so it starts as "reading". */
function useDetail<Detail extends object>(
  read: () => Promise<Detail | null>,
): Detail | 'reading' | 'failed' {
  const [detail, setDetail] = useState<Detail | 'reading' | 'failed'>('reading');
  useEffect(() => {
    let live = true;
    read().then(
      (found) => {
        if (live) setDetail(found ?? 'failed');
      },
      () => {
        if (live) setDetail('failed');
      },
    );
    return () => {
      live = false;
    };
  }, [read]);
  return detail;
}

function Shell<Detail extends object>({
  item,
  detail,
  onBack,
  children,
}: {
  item: ChangedItem;
  detail: Detail | 'reading' | 'failed';
  onBack(): void;
  children(detail: Detail): ReactNode;
}) {
  const back = useRef<HTMLButtonElement>(null);
  // The view replaces the list: focus moves to its first control, not back to the page's top.
  useEffect(() => back.current?.focus(), []);
  const title = item.title === '' ? STRINGS.browse.untitled : item.title;
  return (
    <article className="browse__detail" aria-label={title}>
      <button ref={back} type="button" onClick={onBack}>
        {W.back}
      </button>
      <h4 className="profile__subheading">{title}</h4>
      <p className="panel__muted">{STRINGS.browse.detail.handle(item.handle)}</p>
      {detail === 'reading' ? (
        <p className="panel__muted">{STRINGS.browse.reading}</p>
      ) : detail === 'failed' ? (
        <p>{STRINGS.browse.detail.readFailed}</p>
      ) : (
        children(detail)
      )}
    </article>
  );
}

export interface ChangeDetailProps {
  db: StoreScanDb;
  pair: ComparePair;
  item: ChangedItem;
  rules: CompareRules;
  /** Its variants past 250 weren't read. */
  cut: boolean;
  words: ChangeWords;
  onBack(): void;
}

function ProductDetail({ db, pair, item, rules, cut, words, onBack }: ChangeDetailProps) {
  const { id } = item;
  const read = useCallback(
    () => compareProduct(db, pair, id, rules, cut),
    [db, pair, id, rules, cut],
  );
  return (
    <Shell item={item} detail={useDetail(read)} onBack={onBack}>
      {(detail) =>
        detail.before === null || detail.after === null ? (
          <OnlyIn item={item} detail={detail} words={words} />
        ) : (
          <Changed changes={detail.changes} words={words} />
        )
      }
    </Shell>
  );
}

function CollectionDetail({ db, pair, item, rules, words, onBack }: ChangeDetailProps) {
  const { id } = item;
  const read = useCallback(() => compareCollection(db, pair, id, rules), [db, pair, id, rules]);
  return (
    <Shell item={item} detail={useDetail(read)} onBack={onBack}>
      {(detail) => <CollectionChanges item={item} detail={detail} words={words} />}
    </Shell>
  );
}

export function ChangeDetail(props: ChangeDetailProps) {
  return props.words.of === 'collections' ? (
    <CollectionDetail {...props} />
  ) : (
    <ProductDetail {...props} />
  );
}
