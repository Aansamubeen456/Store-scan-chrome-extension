// The report beside a file of changes (SRS F13 "Comparison export", F8 "report.txt contents"; docs/
// DESIGN.md §8.6): what was compared, how the two loads ended, and why some of it may mean nothing.
import { STRINGS } from '../../shared/strings';
import { CHANGE_GROUPS, type ChangeGroup, type Comparison } from '../history/changes';
import type { Comparability, ComparedLoad } from '../history/compare';
import {
  comparisonNotes,
  countText,
  cutText,
  groupText,
  summaryText,
} from '../history/compare-words';
import type { ChangeWords } from '../history/compare-words';
import type { ChangesContent, ChangesCounts, ComparedLoadMeta } from './changes';
import { section, textLines, when } from './report';
import { forReport } from './text';

export interface ChangesReportInput {
  /** The file saved, by the name Chrome gave it. */
  files: readonly string[];
  content: ChangesContent;
  counts: ChangesCounts;
  /** What the panel showed: every kind of change is counted, also when the file holds one. */
  comparison: Comparison;
  before: ComparedLoad;
  after: ComparedLoad;
  how: Extract<Comparability, { kind: 'comparable' }>;
  myshopifyDomain: string | null;
}

function countLines(comparison: Comparison, words: ChangeWords): string[] {
  return CHANGE_GROUPS.flatMap((group: ChangeGroup) => {
    const count = comparison.counts[group];
    return count === undefined ? [] : [countText(groupText(group, words), count, words)];
  });
}

/** The report's text. `offset`: minutes east of UTC, for tests; otherwise this computer's. */
export function changesReport(input: ChangesReportInput, offset?: number): string {
  const { content, counts, comparison, before, after, how } = input;
  const { words, meta } = content;
  const R = STRINGS.export.report;
  const C = STRINGS.compare.report;
  const time = (at: number): string => when(at, offset);
  const { collection } = meta.compared;
  const facts: [string, string][] = [
    ...input.files.map((file): [string, string] => [R.file, file]),
    [
      R.format,
      content.format === 'json' ? R.formats.json : `${C.csv} (${R.separators[content.separator]})`,
    ],
    [R.scope, C.scopes[words.of]],
    ...(collection === undefined
      ? []
      : [[R.collection, forReport(collection.title ?? collection.handle)] as [string, string]]),
    [
      C.changes,
      content.group === null
        ? STRINGS.compare.all
        : STRINGS.compare.save.only(groupText(content.group, words)),
    ],
    [C.rows, String(counts.rows)],
    [R.store, meta.store.origin],
    [
      R.shopDomain,
      input.myshopifyDomain === null ? R.shopDomainUnknown : forReport(input.myshopifyDomain),
    ],
    [R.exported, time(content.exportedAt)],
    [R.extension, R.by(content.version)],
  ];
  const loadLines = (load: ComparedLoad, { count }: ComparedLoadMeta): string[] => {
    const lists = load.kind === 'collection-list';
    const H = STRINGS.history;
    return [
      `${R.started}: ${time(load.startedAt)}`,
      `${R.finished}: ${time(load.finishedAt)}`,
      `${C.status}: ${load.status === 'deleting' ? '' : H.status[load.status]}`,
      `${C.holds}: ${lists ? H.collections(count) : H.products(count)}`,
      `${R.scannedBy}: ${R.by(load.extensionVersion)}`,
      ...(lists
        ? []
        : [
            `${R.currency}: ${
              load.currency !== null && load.currencyConfirmed
                ? R.currencyConfirmed(load.currency)
                : R.currencyUnconfirmed(load.currency)
            }`,
          ]),
      `${R.language}: ${load.market === '/' ? R.languageRoot : forReport(load.market)}`,
      ...(load.kind === 'collection-list'
        ? [STRINGS.export.collections.report.read]
        : load.source.map((from) => STRINGS.catalog.source[from])
      ).map((from) => `${R.read}: ${from}`),
    ];
  };
  const text = textLines(counts, C.broken, C.control);
  return [
    R.title,
    '='.repeat(R.title.length),
    '',
    ...facts.map(([label, value]) => `${label}: ${value}`),
    ...section(C.before, loadLines(before, meta.earlierLoad)),
    ...section(C.after, loadLines(after, meta.laterLoad)),
    ...section(C.counts, [
      summaryText(comparison, words),
      ...countLines(comparison, words),
      ...(comparison.cut > 0 ? [cutText(comparison.cut, words)] : []),
      ...(comparison.unread > 0 ? [STRINGS.browse.missing(comparison.unread)] : []),
    ]),
    ...section(C.about, comparisonNotes(before, after, how, time)),
    ...section(R.text, text.length === 0 ? [R.textFine] : text),
    '',
  ].join('\n');
}
