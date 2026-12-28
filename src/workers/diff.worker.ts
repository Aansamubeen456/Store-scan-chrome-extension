// The comparison worker (docs/DESIGN.md §4.5, §7.6; SRS F13): reads two saved loads itself, a step at
// a time, and answers with what changed, or with a file of it. One comparison each: the panel ends it
// afterwards, or at once on Cancel.
import { ChangesText, type ChangesContent, type FileChange } from '../core/export/changes';
import { onlyIn, Tally } from '../core/history/changes';
import { productChanges, type Change } from '../core/history/compare';
import type { CompareMessage, CompareRequest } from '../core/history/compare-protocol';
import { tallyCollections } from '../core/history/lists';
import { getListSnapshot } from '../db/collections';
import { comparedSteps } from '../db/compare';
import { compareLists, ProductNames, type ComparedLists } from '../db/compare-lists';
import { openExact, type StoreScanDb } from '../db/open';
import { errorName } from '../shared/diagnostics';

type Answer = Extract<CompareMessage, { kind: 'compared' | 'written' }>;

const say = (message: CompareMessage): void => self.postMessage(message);

/** The file's pieces, in the order the list on the screen has. */
class ChangesFile {
  private readonly text: ChangesText;
  private readonly pieces: { place: number; bytes: Uint8Array<ArrayBuffer> }[] = [];
  private readonly encoder = new TextEncoder();

  constructor(private readonly content: ChangesContent) {
    this.text = new ChangesText(content);
  }

  /** Its changes are written now and kept as bytes: a large comparison writes hundreds of MB. */
  add(
    place: number,
    item: { id: string; handle: string; title?: string },
    changes: readonly FileChange[],
  ): void {
    const { id, handle, title = '' } = item;
    const text = this.text.item({ id, handle, title }, changes);
    if (text !== '') this.pieces.push({ place, bytes: this.encoder.encode(text) });
  }

  end(): Answer {
    this.pieces.sort((a, b) => a.place - b.place);
    const type = this.content.format === 'json' ? 'application/json' : 'text/csv';
    const parts = this.pieces.flatMap(({ bytes }, i) => [this.text.between(i === 0), bytes]);
    const file = new Blob([this.text.head(), ...parts, this.text.tail()], { type });
    return { kind: 'written', file, counts: this.text.counts };
  }
}

/** Those only in the earlier load come after the others. */
const LATER = 1_000_000_000;

async function compareProducts(db: StoreScanDb, request: CompareRequest): Promise<Answer> {
  const { before, after, rules, file } = request;
  const cut = new Set(request.cut);
  const tally = new Tally(rules, cut);
  const written = file === null ? null : new ChangesFile(file);
  for await (const step of comparedSteps(db, before, after)) {
    if (written === null) {
      tally.addSame(step.same);
      tally.addUnread(step.unread);
      for (const pair of step.both)
        tally.addBoth(pair.before, pair.after, pair.after.row.fetchIndex);
      for (const one of step.onlyBefore) tally.addOne('before', one, one.row.fetchIndex);
      for (const one of step.onlyAfter) tally.addOne('after', one, one.row.fetchIndex);
    } else {
      for (const pair of step.both) {
        const { product, row } = pair.after;
        const changes = productChanges(pair.before, pair.after, rules, cut.has(product.id));
        written.add(
          row.fetchIndex,
          product,
          changes.map((change) => ({ change })),
        );
      }
      for (const { product, row } of step.onlyAfter) {
        written.add(row.fetchIndex, product, [{ group: onlyIn('after', rules) }]);
      }
      for (const { product, row } of step.onlyBefore) {
        written.add(LATER + row.fetchIndex, product, [{ group: onlyIn('before', rules) }]);
      }
    }
    say({ kind: 'progress', done: step.done });
  }
  return written === null ? { kind: 'compared', comparison: tally.end() } : written.end();
}

/** Its products have rows of their own in the file, in place of how many there were. */
const isCounted = ({ field }: Change): boolean =>
  field === 'membersAdded' || field === 'membersGone';

async function writeLists(
  { collections, members }: ComparedLists,
  { rules }: CompareRequest,
  content: ChangesContent,
  names: ProductNames,
): Promise<Answer> {
  const written = new ChangesFile(content);
  const wanted = (group: string): boolean => content.group === null || content.group === group;
  const moved = async (
    ids: readonly string[] | undefined,
    group: 'members-added' | 'members-gone',
  ): Promise<FileChange[]> =>
    ids === undefined || !wanted(group)
      ? []
      : (await names.of(ids)).map((product) => ({ group, product }));
  for (const [place, { id, before, after, changes }] of collections.entries()) {
    const record = after ?? before;
    if (record === null) continue;
    const { added, gone } = members.get(id) ?? {};
    written.add(place, { ...record, id }, [
      ...(before === null ? [{ group: onlyIn('after', rules) }] : []),
      ...(after === null ? [{ group: onlyIn('before', rules) }] : []),
      ...changes.filter((change) => !isCounted(change)).map((change) => ({ change })),
      ...(await moved(added, 'members-added')),
      ...(await moved(gone, 'members-gone')),
    ]);
  }
  return written.end();
}

async function compareCollectionLists(db: StoreScanDb, request: CompareRequest): Promise<Answer> {
  const { rules, file } = request;
  const [before, after] = await Promise.all([
    getListSnapshot(db, request.before),
    getListSnapshot(db, request.after),
  ]);
  if (before === null || after === null) throw new DOMException('A list is gone', 'NotFoundError');
  let done = 0;
  const compared = await compareLists(db, before, after, rules, (entries) => {
    done += entries;
    say({ kind: 'progress', done });
  });
  return file === null
    ? {
        kind: 'compared',
        comparison: tallyCollections(compared.collections, rules, compared.unsure),
      }
    : writeLists(compared, request, file, new ProductNames(db, after.storeKey));
}

async function answer(request: CompareRequest): Promise<Answer> {
  const db = await openExact();
  try {
    return await (request.what === 'lists'
      ? compareCollectionLists(db, request)
      : compareProducts(db, request));
  } finally {
    db.close();
  }
}

self.addEventListener('message', ({ data }: MessageEvent<CompareRequest>) => {
  answer(data).then(say, (error: unknown) => say({ kind: 'failed', errorName: errorName(error) }));
});
