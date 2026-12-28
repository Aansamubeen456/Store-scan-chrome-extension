// A comparison as a file (SRS F13 "Comparison export"; docs/DESIGN.md §7.6, §8.4): one row, or one JSON
// line, per change, written by the same rules as the analysis CSV. No database here: the comparison
// worker brings each product's or collection's changes.
import { groupOf, type ChangeGroup } from '../history/changes';
import type { Change, ChangedVariant } from '../history/compare';
import { groupText, type ChangeWords } from '../history/compare-words';
import { isDecimal } from '../model/definitions';
import { STRINGS } from '../../shared/strings';
import { analysisProfile, BYTE_ORDER_MARK, csvRow, type Cell } from './csv-writer';
import { JSON_TAIL, jsonFileHead } from './json';
import { localTime } from './names';
import { countTexts, newTextCounts, type TextCounts } from './text';

const F = STRINGS.compare.file;

export type ChangesFormat = 'analysis-csv' | 'json';

/** One of the two loads, as the file's header names it. */
export interface ComparedLoadMeta {
  /** ISO times in UTC. */
  startedAt: string;
  finishedAt: string;
  status: string;
  marketPrefix: string;
  extensionVersion: string;
  /** Products or collections it holds. */
  count: number;
  /** Products only: what they were read from, and the currency they were read in. */
  sources?: readonly string[];
  currency?: { code: string | null; confirmed: boolean };
}

export interface ChangesMeta {
  store: { host: string; origin: string };
  compared: { kind: ChangeWords['of']; collection?: { handle: string; title?: string } };
  /** One kind of change, or all of them. */
  changes: ChangeGroup | 'all';
  earlierLoad: ComparedLoadMeta;
  laterLoad: ComparedLoadMeta;
}

/** What a file of changes needs besides the changes. */
export interface ChangesContent {
  format: ChangesFormat;
  separator: 'comma' | 'semicolon';
  words: ChangeWords;
  /** Only this kind of change; null for all. */
  group: ChangeGroup | null;
  /** When the earlier load was over and the later one began: the time the changes happened in. */
  between: { before: number; after: number };
  meta: ChangesMeta;
  exportedAt: number;
  version: string;
}

/** A product that came into a collection or left it; without a name if no saved list has it. */
export interface NamedProduct {
  id: string;
  handle?: string;
  title?: string;
}

/** A change as the file writes it: of the item itself, or of one product in a collection. */
export type FileChange =
  | { change: Change }
  /** It is in one of the loads only. */
  | { group: ChangeGroup }
  | { group: 'members-added' | 'members-gone'; product: NamedProduct };

export interface FileItem {
  id: string;
  handle: string;
  title: string;
}

export interface ChangesCounts extends TextCounts {
  /** Rows written: one per change, or two for one that added something and took something away. */
  rows: number;
  /** Products or collections with a row. */
  items: number;
}

const COLUMNS = {
  products: [
    'change',
    'productId',
    'variantId',
    'handle',
    'title',
    'variant',
    'field',
    'before',
    'after',
    'currency',
    'beforeAt',
    'afterAt',
  ],
  collections: [
    'change',
    'collectionId',
    'handle',
    'title',
    'field',
    'before',
    'after',
    'productId',
    'productHandle',
    'productTitle',
    'beforeAt',
    'afterAt',
  ],
} as const satisfies Record<string, readonly (keyof typeof F.columns)[]>;
type Column = keyof typeof F.columns;

interface Values {
  field: string;
  before?: Cell;
  after?: Cell;
  money?: true;
}

const yesNo = (value: string | null): string =>
  value === null ? '' : value === 'yes' ? F.yes : F.no;
const count = (n: number): Cell => ({ decimal: String(n) });
/** A number stays a number for a spreadsheet; anything else is text. */
const plain = (value: string | null): Cell =>
  value === null ? '' : isDecimal(value) ? { decimal: value } : value;

/** What a change has in the columns for the field and its values. */
function valuesOf(change: Change): Values[] {
  switch (change.field) {
    case 'price':
    case 'compareAtPrice':
      return [
        {
          field: STRINGS.compare.fields[change.field],
          before: plain(change.before),
          after: plain(change.after),
          money: true,
        },
      ];
    case 'grams':
    case 'productsCount':
      return [
        {
          field: STRINGS.compare.fields[change.field],
          before: plain(change.before),
          after: plain(change.after),
        },
      ];
    case 'onSale':
    case 'available':
      return [
        { field: F.fields[change.field], before: yesNo(change.before), after: yesNo(change.after) },
      ];
    case 'requiresShipping':
    case 'taxable':
      return [
        {
          field: STRINGS.compare.fields[change.field],
          before: yesNo(change.before),
          after: yesNo(change.after),
        },
      ];
    case 'handle':
      return [{ field: F.fields.handle, before: change.before ?? '', after: change.after ?? '' }];
    // Text isn't compared (F13): only that it changed.
    case 'description':
    case 'variantOrder':
      return [{ field: F.fields[change.field] }];
    case 'variantImage':
    case 'collectionImage':
      return [{ field: F.fields.image }];
    case 'tags':
      return [
        ...(change.added.length === 0
          ? []
          : [{ field: F.fields.tagsAdded, after: change.added.join(', ') }]),
        ...(change.gone.length === 0
          ? []
          : [{ field: F.fields.tagsGone, before: change.gone.join(', ') }]),
      ];
    case 'images':
      return [
        ...(change.added === 0
          ? []
          : [{ field: F.fields.imagesAdded, after: count(change.added) }]),
        ...(change.gone === 0 ? [] : [{ field: F.fields.imagesGone, before: count(change.gone) }]),
        ...(change.replaced === 0
          ? []
          : [{ field: F.fields.imagesReplaced, after: count(change.replaced) }]),
        ...(change.moved ? [{ field: F.fields.imagesMoved }] : []),
      ];
    // The change says it all; the products that moved have rows of their own.
    case 'variantAdded':
    case 'variantGone':
    case 'membersAdded':
    case 'membersGone':
      return [{ field: '' }];
    default:
      return [
        {
          field: STRINGS.compare.fields[change.field],
          before: change.before ?? '',
          after: change.after ?? '',
        },
      ];
  }
}

const variantOf = (change: Change): ChangedVariant | undefined =>
  'variant' in change ? change.variant : undefined;

/** The file's text, product by product or collection by collection. */
export class ChangesText {
  readonly counts: ChangesCounts = { ...newTextCounts(), rows: 0, items: 0 };
  private readonly profile;
  private readonly columns: readonly Column[];
  private readonly times: { beforeAt: string; afterAt: string };

  constructor(private readonly content: ChangesContent) {
    this.profile = analysisProfile(content.separator);
    this.columns = COLUMNS[content.words.of === 'collections' ? 'collections' : 'products'];
    this.times = {
      beforeAt: localTime(content.between.before),
      afterAt: localTime(content.between.after),
    };
  }

  head(): string {
    const { format, meta, exportedAt, version } = this.content;
    if (format === 'json') {
      return jsonFileHead('store-scan-changes', 'changes', meta, exportedAt, version);
    }
    const names = this.columns.map((column) => F.columns[column]);
    return `${this.profile.bom ? BYTE_ORDER_MARK : ''}${csvRow(names, this.profile)}`;
  }

  /** What stands before an item's text: nothing, or what JSON needs between two of them. */
  between(first: boolean): string {
    return this.content.format === 'json' ? (first ? '\n' : ',\n') : '';
  }

  tail(): string {
    return this.content.format === 'json' ? JSON_TAIL : '';
  }

  /** The rows of one product or collection; empty when none of its changes is of the kind wanted. */
  item(item: FileItem, changes: readonly FileChange[]): string {
    const { format, group } = this.content;
    const wanted = changes
      .map((one) => ({ one, of: 'change' in one ? groupOf(one.change) : one.group }))
      .filter(({ of }) => group === null || of === group);
    if (wanted.length === 0) return '';
    this.counts.items += 1;
    // JSON writes broken and control characters as escapes: nothing is swapped, nothing breaks.
    if (format === 'json') {
      countTexts(this.counts, item.handle, item.title, []);
      const lines = wanted.map(({ one, of }) => this.json(item, one, of));
      this.counts.rows += lines.length;
      return lines.join(',\n');
    }
    const rows = wanted.flatMap(({ one, of }) => this.rows(item, one, of));
    this.counts.rows += rows.length;
    const texts = new Set(rows.flat().filter((cell) => typeof cell === 'string'));
    countTexts(this.counts, item.handle, item.title, texts);
    return rows.map((row) => csvRow(row, this.profile)).join('');
  }

  private rows(item: FileItem, one: FileChange, group: ChangeGroup): Cell[][] {
    const { words } = this.content;
    const change = 'change' in one ? one.change : undefined;
    const product = 'product' in one ? one.product : undefined;
    const variant = change === undefined ? undefined : variantOf(change);
    const lists = words.of === 'collections';
    const values = change === undefined ? [{ field: '' }] : valuesOf(change);
    return values.map((value: Values) => {
      const cells: Record<Column, Cell> = {
        change: groupText(group, words),
        productId: lists ? (product?.id ?? '') : item.id,
        collectionId: item.id,
        variantId: variant?.id ?? '',
        handle: item.handle,
        title: item.title,
        variant: variant?.name ?? '',
        field: value.field,
        before: value.before ?? '',
        after: value.after ?? '',
        currency: value.money === true ? (words.currency ?? F.unconfirmed) : '',
        productHandle: product?.handle ?? '',
        productTitle: product?.title ?? '',
        ...this.times,
      };
      return this.columns.map((column) => cells[column]);
    });
  }

  /** The same facts with fixed names, whatever language the panel is in one day. */
  private json(item: FileItem, one: FileChange, group: ChangeGroup): string {
    const lists = this.content.words.of === 'collections';
    const head = {
      change: group,
      [lists ? 'collectionId' : 'productId']: item.id,
      handle: item.handle,
      title: item.title,
    };
    if ('product' in one) {
      const { id, handle, title } = one.product;
      return JSON.stringify({
        ...head,
        productId: id,
        productHandle: handle,
        productTitle: title,
      });
    }
    if (!('change' in one)) return JSON.stringify(head);
    const { variant, ...change } = { variant: undefined, ...one.change };
    return JSON.stringify({
      ...head,
      ...(variant === undefined ? {} : { variantId: variant.id, variant: variant.name }),
      ...change,
    });
  }
}
