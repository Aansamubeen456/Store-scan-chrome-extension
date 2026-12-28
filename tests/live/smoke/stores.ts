// Which stores the live check asks for what (docs/DESIGN.md §13.7, D59), and what a run means. Each
// store is asked at most five things, so the readers are shared out: every one is tried on two stores,
// for a store can turn us away or change on its own.
import { NEEDS, READERS, type Finding, type SmokeReader } from './readers.ts';

export interface SmokeStore {
  url: string;
  /** Its row in docs/MATRIX.md, and why it is here. */
  why: string;
  readers: readonly SmokeReader[];
}

export const STORES: readonly SmokeStore[] = [
  {
    url: 'https://theme-dawn-demo.myshopify.com/',
    why: 'row 1: Shopify’s own demo store',
    readers: ['page', 'meta', 'cart', 'products', 'product-js', 'storefront-api'],
  },
  {
    url: 'https://store.yuimanakazato.com/en',
    why: 'rows 4 and 10: prices without decimals, under /en/',
    readers: [
      'page',
      'products',
      'product-js',
      'collections',
      'collection-products',
      'storefront-api',
    ],
  },
  {
    url: 'https://kotn.com/',
    why: 'rows 3 and 4: several markets and languages',
    readers: ['page', 'meta', 'cart', 'sitemap', 'product-sitemap', 'best-selling'],
  },
  {
    url: 'https://www.princesspolly.com.au/',
    why: 'row 2b: ten thousand products',
    readers: [
      'page',
      'collections',
      'collection-products',
      'sitemap',
      'product-sitemap',
      'best-selling',
    ],
  },
];

/** What a store was asked, and what came of it. */
export interface StoreRun {
  host: string;
  readers: readonly SmokeReader[];
  findings: readonly Finding[];
}

/** A store whose page didn't open, or went elsewhere while it was read: nothing is known of it. */
export const unread = (readers: readonly SmokeReader[], why: string): Finding[] =>
  readers.map((reader) => ({ reader, result: 'not-checked', why }));

const LABEL: Record<Finding['result'], string> = {
  ok: 'pass',
  failed: 'FAIL',
  'not-checked': 'not checked',
};

/** One line per reader. */
export function linesOf({ findings }: Pick<StoreRun, 'findings'>): string[] {
  return findings.map((finding) => {
    const more = finding.result === 'ok' ? finding.note : finding.why;
    const said = more === undefined ? '' : `  ${more}`;
    return `  ${finding.reader.padEnd(20)}${LABEL[finding.result].padEnd(11)}${said}`.trimEnd();
  });
}

/**
 * What stands in a release's way: a reader that fails on any store, and one that no store let us try.
 * A store that turned us away is no fault of the reader's while another one answered.
 */
export function problemsOf(runs: readonly StoreRun[]): string[] {
  return READERS.filter((reader) => runs.some(({ readers }) => readers.includes(reader))).flatMap(
    (reader) => {
      const found = runs.flatMap(({ host, findings }) =>
        findings
          .filter((finding) => finding.reader === reader)
          .map((finding) => ({ host, finding })),
      );
      const failed = found.flatMap(({ host, finding }) =>
        finding.result === 'failed' ? [`${reader} on ${host}: ${finding.why}`] : [],
      );
      if (failed.length > 0) return failed;
      return found.some(({ finding }) => finding.result === 'ok')
        ? []
        : [`${reader}: checked on no store`];
    },
  );
}

/** Whether a store's readers come after the ones they need. */
export const inOrder = (readers: readonly SmokeReader[]): boolean =>
  readers.every((reader, at) => {
    const needed = NEEDS[reader];
    return needed === undefined || readers.slice(0, at).includes(needed);
  });
