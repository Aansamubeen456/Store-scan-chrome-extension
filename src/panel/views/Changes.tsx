// What changed between two loads (SRS F13 "Comparison output"): how many of each kind first, each a
// button that narrows the list, then the products, of which only those on screen are drawn (B8).
import { useMemo, useState } from 'react';
import type { ComparePair } from '../../app/compare';
import {
  CHANGE_GROUPS,
  type ChangedItem,
  type ChangeGroup,
  type Comparison,
} from '../../core/history/changes';
import type { CompareRules } from '../../core/history/compare';
import { countText, cutText, groupText, type ChangeWords } from '../../core/history/compare-words';
import type { StoreScanDb } from '../../db/open';
import { STRINGS } from '../../shared/strings';
import { changesScroll, rememberChangesScroll, useChangesView } from '../compare';
import { ChangeDetail } from './ChangeDetail';
import { rowText } from './change-words';
import { RowList } from './RowList';
import { SaveChanges } from './SaveChanges';

const W = STRINGS.compare;

function GroupButtons({
  comparison: { items, counts },
  chosen,
  words,
  onChoose,
}: {
  comparison: Comparison;
  chosen: ChangeGroup | null;
  words: ChangeWords;
  onChoose(group: ChangeGroup | null): void;
}) {
  const button = (group: ChangeGroup | null, text: string) => (
    <li key={group ?? 'all'}>
      <button type="button" aria-pressed={chosen === group} onClick={() => onChoose(group)}>
        {text}
      </button>
    </li>
  );
  return (
    <ul className="changes__groups">
      {button(null, countText(W.all, { items: items.length, parts: 0 }, words))}
      {CHANGE_GROUPS.map((group) => {
        const count = counts[group];
        return count === undefined
          ? null
          : button(group, countText(groupText(group, words), count, words));
      })}
    </ul>
  );
}

function Row({ item, words, onOpen }: { item: ChangedItem; words: ChangeWords; onOpen(): void }) {
  return (
    <div className="browse__text">
      <button type="button" className="browse__open" data-product={item.id} onClick={onOpen}>
        {item.title === '' ? STRINGS.browse.untitled : item.title}
      </button>
      <span className="browse__facts panel__muted">{rowText(item, words)}</span>
    </div>
  );
}

export function Changes({
  db,
  compareKey,
  pair,
  comparison,
  rules,
  cut,
  words,
}: {
  db: StoreScanDb;
  compareKey: string;
  pair: ComparePair;
  comparison: Comparison;
  rules: CompareRules;
  cut: ReadonlySet<string>;
  words: ChangeWords;
}) {
  const [view, setView] = useChangesView(compareKey);
  const [closed, setClosed] = useState<string | null>(null);
  const { items } = comparison;
  const { group } = view;
  const shown = useMemo(
    () => (group === null ? items : items.filter(({ groups }) => groups.includes(group))),
    [items, group],
  );
  const open = view.open === null ? undefined : items.find(({ id }) => id === view.open);
  if (open !== undefined) {
    return (
      <ChangeDetail
        key={open.id}
        db={db}
        pair={pair}
        item={open}
        rules={rules}
        cut={cut.has(open.id)}
        words={words}
        onBack={() => {
          setClosed(open.id);
          setView({ open: null });
        }}
      />
    );
  }
  return (
    <>
      {comparison.cut > 0 ? <p>{cutText(comparison.cut, words)}</p> : null}
      {comparison.unread > 0 ? <p>{STRINGS.browse.missing(comparison.unread)}</p> : null}
      {items.length === 0 ? null : (
        <>
          <GroupButtons
            comparison={comparison}
            chosen={group}
            words={words}
            onChoose={(next) => {
              rememberChangesScroll(compareKey, 0);
              setView({ group: next });
            }}
          />
          <RowList
            key={group ?? 'all'}
            items={shown}
            focusOn={closed}
            startAt={changesScroll(compareKey)}
            onScroll={(top) => rememberChangesScroll(compareKey, top)}
          >
            {(item) => <Row item={item} words={words} onOpen={() => setView({ open: item.id })} />}
          </RowList>
          <SaveChanges
            db={db}
            compareKey={compareKey}
            pair={pair}
            comparison={comparison}
            group={group}
            words={words}
          />
        </>
      )}
    </>
  );
}
