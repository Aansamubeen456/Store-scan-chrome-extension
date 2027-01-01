// What a load does beyond reading its own list (SRS F5-FB; docs/DESIGN.md §5.3, §6.3): it queries the
// Storefront API, and fetches the variants past 250 that Shopify's list leaves out (F5 step 2b).
// `app/pages-load.ts` and `app/catalog-fallback.ts` build on it.
import { recordHash, type ProductRecord, type VariantRecord } from '../core/catalog/record';
import {
  addVariants,
  askForVariants,
  sameMarket,
  settleVariants,
  variantMarkets,
  variantsPending,
  type VariantsCursor,
} from '../core/catalog/variants';
import { addError } from '../core/jobs/job';
import type { Warnings } from '../core/shopify/convert';
import {
  graphqlProblem,
  graphqlUrl,
  isGraphqlAnswer,
  isThrottled,
  readGraphqlVariantsPage,
  variantsQueryBody,
  type GraphqlMarket,
} from '../core/shopify/graphql';
import { STOREFRONT_API_VERSION } from '../core/shopify/versions';
import { readSavedProduct, type SavedProduct } from '../db/browse';
import type { SnapshotProductRow } from '../db/schema';
import { logDiagnostic } from '../platform/diagnostics';
import { VARIANT_PAGES_MAX } from '../shared/limits';
import type { JobOutcome } from './jobs';
import { SnapshotLoad, type LoadCursor } from './snapshot-load';
import { isReaderOff, type Step } from './store-run';

/** A GraphQL answer the load can read; errors alone are an "unexpected answer", retried once (§6.3). */
const acceptGraphql = (value: unknown): boolean =>
  isGraphqlAnswer(value) && graphqlProblem(value) !== 'errors-only';

/** What reading one product's variants came to. */
export type VariantsRead =
  | { kind: 'read'; variants: VariantRecord[]; currencies: string[]; complete: boolean }
  | { kind: 'refused' }
  | { kind: 'halt'; outcome: JobOutcome };

/** A load that may query the Storefront API. */
export abstract class AskingLoad<C extends LoadCursor> extends SnapshotLoad<C> {
  private versionNoted = false;

  /** One Storefront API query (§6.3). */
  protected async query(jsonBody: string, once = false): Promise<Step> {
    const step = await this.timed(() =>
      this.ask(graphqlUrl(this.scope.origin), {
        expect: 'json',
        accept: acceptGraphql,
        throttled: isThrottled,
        jsonBody,
        once,
      }),
    );
    if (step.kind === 'json') this.noteVersion(step.apiVersion);
    return step;
  }

  /**
   * Shopify answers a version it no longer offers with a newer one, without an error (§6.3). The load
   * goes on, guarded by the shape checks (§6.7); the log says so, once a load.
   */
  private noteVersion(answered: string | undefined): void {
    if (this.versionNoted || answered === undefined || answered === STOREFRONT_API_VERSION) return;
    this.versionNoted = true;
    logDiagnostic({
      area: 'catalog',
      code: 'graphql.other-version',
      storeDomain: new URL(this.scope.origin).hostname,
    });
  }

  /**
   * A product's variants after `from` (null: from the first), page by page. `go` is asked before each
   * page, with what was read so far: false leaves the rest unread.
   */
  protected async variantsAfter(
    product: Pick<ProductRecord, 'id' | 'handle' | 'options'>,
    from: string | null,
    market: GraphqlMarket,
    warnings: Warnings,
    go: (variants: VariantRecord[], currencies: string[]) => boolean,
  ): Promise<VariantsRead> {
    const optionNames = product.options.map((option) => option.name);
    const variants: VariantRecord[] = [];
    const currencies: string[] = [];
    let after = from;
    do {
      if (!go(variants, currencies)) return { kind: 'read', variants, currencies, complete: false };
      const step = await this.query(variantsQueryBody(product.id, after, market));
      const halted = await this.halt(step, `product ${product.handle}`);
      if (halted !== null) return { kind: 'halt', outcome: halted.outcome };
      if (step.kind === 'refused') return { kind: 'refused' };
      if (step.kind !== 'json' || graphqlProblem(step.value) !== null) {
        return { kind: 'read', variants, currencies, complete: false };
      }
      const read = readGraphqlVariantsPage(step.value, optionNames);
      variants.push(...read.variants);
      currencies.push(...read.currencies);
      for (const [kind, count] of Object.entries(read.warnings)) {
        const key = kind as keyof Warnings;
        warnings[key] = (warnings[key] ?? 0) + (count ?? 0);
      }
      after = read.after;
    } while (after !== null);
    return { kind: 'read', variants, currencies, complete: true };
  }
}

/** A load whose source cuts a product at 250 variants: it asks for the rest (F5 step 2b). */
export abstract class VariantsLoad<C extends LoadCursor & VariantsCursor> extends AskingLoad<C> {
  /** The market whose prices were the list's last time: asked first for the next product. */
  private fits = 0;

  protected override leftOff(cursor: C): C {
    return { ...cursor, variantsToRead: [] };
  }

  /**
   * The variants past 250 of every product listed with exactly 250, one product at a time, each saved
   * with the cursor. A product whose further variants can't be had stays as listed, and marked.
   */
  protected async readFurtherVariants(): Promise<JobOutcome | null> {
    if (!variantsPending(this.cursor)) return null;
    if (this.cursor.variantsToRead === null) {
      this.cursor = {
        ...this.freshCount(this.cursor),
        variantsToRead: this.cursor.variantsMayBeCut,
      };
    }
    let failedInARow = 0;
    for (;;) {
      const productId = this.cursor.variantsToRead?.[0];
      if (productId === undefined) return null;
      const off = isReaderOff('storefront-graphql');
      if (off || failedInARow >= 2) {
        await this.save(this.leftOff(this.cursor));
        return null;
      }
      const ask = askForVariants(this.cursor, this.askAbove);
      if (ask !== null) return this.askFirst(ask);

      const saved = await readSavedProduct(this.deps.db, this.snapshotId, productId);
      if (saved === null) {
        await this.save(settleVariants(this.cursor, productId, 'unread'));
        continue;
      }
      const result = await this.furtherOf(saved);
      if (result === 'refused') {
        this.errors = addError(this.errors, 'refused', `product ${saved.product.handle}`);
        await this.save(this.leftOff(this.cursor));
        return null;
      }
      if ('outcome' in result) return result.outcome;
      failedInARow = result.failed ? failedInARow + 1 : 0;
      const { record, added } = result;
      if (record === null) {
        this.errors = addError(this.errors, 'variants-unread', `product ${saved.product.handle}`);
        await this.save(settleVariants(this.cursor, productId, 'unread'));
        continue;
      }
      const { variantsMayBeCut: _cut, ...kept } = saved.row;
      const hash = added === 0 ? kept.hash : await recordHash(record);
      const row: SnapshotProductRow = {
        ...kept,
        hash,
        moreVariants: { source: 'storefront-graphql', at: this.now(), added },
      };
      await this.save(
        settleVariants(this.cursor, productId, added === 0 ? 'whole' : 'added'),
        added === 0 ? [] : [{ hash, product: record }],
        [row],
        { replaced: hash === kept.hash ? [] : [kept.hash] },
      );
    }
  }

  /** One product, asked for in the markets its prices may be of; `record` null: left as listed. */
  private async furtherOf(
    saved: SavedProduct,
  ): Promise<
    | { record: ProductRecord | null; added: number; failed: boolean }
    | 'refused'
    | { outcome: JobOutcome }
  > {
    const { product } = saved;
    const { currency } = this.cursor;
    const markets = variantMarkets(this.scope.prefix, this.scope.market);
    let failed = false;
    for (let n = 0; n < markets.length; n += 1) {
      const at = (this.fits + n) % markets.length;
      const market = markets[at] as GraphqlMarket;
      let pages = 0;
      const read = await this.variantsAfter(product, null, market, {}, (variants, currencies) => {
        pages += 1;
        return (
          pages <= VARIANT_PAGES_MAX && sameMarket(product, currency, { variants, currencies })
        );
      });
      if (read.kind === 'refused') return 'refused';
      if (read.kind === 'halt') return read;
      if (!read.complete) {
        // Another market's prices: the next one is tried. Anything else is the API failing.
        if (sameMarket(product, currency, read)) {
          failed = true;
          break;
        }
        continue;
      }
      const more = addVariants(product, currency, read);
      if (more.kind === 'complete') {
        this.fits = at;
        return { record: more.record, added: more.added, failed: false };
      }
      if (more.kind === 'changed') break;
    }
    return { record: null, added: 0, failed };
  }
}
