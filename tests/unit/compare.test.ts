// What changed between two loads (SRS F13 "Change tracking"; docs/DESIGN.md §7.6): when two loads can
// be compared, what counts as a change of a product, and what is only the loads' own doing. Products
// are made up.
import { describe, expect, it } from 'vitest';
import type { MembershipReport } from '../../src/core/catalog/membership';
import type { ImageRecord, ProductRecord, VariantRecord } from '../../src/core/catalog/record';
import { groupOf, Tally } from '../../src/core/history/changes';
import {
  comparability,
  cutProducts,
  productChanges,
  type Change,
  type ComparedList,
  type ComparedProduct,
  type ComparedProducts,
  type CompareRules,
} from '../../src/core/history/compare';
import {
  collectionChanges,
  compareCollections,
  membersRead,
  tallyCollections,
} from '../../src/core/history/lists';
import type { CollectionRecord } from '../../src/core/shopify/collections';

const load = (fields: Partial<ComparedProducts> = {}): ComparedProducts => ({
  id: 'a',
  kind: 'catalog',
  status: 'complete',
  market: '/',
  currency: 'USD',
  currencyConfirmed: true,
  source: ['products.json'],
  extensionVersion: '1.0.0',
  startedAt: 10,
  finishedAt: 20,
  report: { variantsMayBeCut: [] },
  ...fields,
});
const later = (fields: Partial<ComparedProducts> = {}): ComparedProducts =>
  load({ id: 'b', startedAt: 30, finishedAt: 40, ...fields });

const variant = (fields: Partial<VariantRecord> = {}): VariantRecord => ({
  id: '11',
  options: ['M'],
  price: '20.00',
  available: true,
  ...fields,
});
const product = (fields: Partial<ProductRecord> = {}): ProductRecord => ({
  id: '1',
  handle: 'shirt',
  title: 'Shirt',
  tags: [],
  options: [{ name: 'Size', values: ['M'] }],
  variants: [variant()],
  images: [],
  ...fields,
});
const saved = (
  fields: Partial<ProductRecord> = {},
  row: Partial<ComparedProduct['row']> = {},
): ComparedProduct => ({ product: product(fields), row: { source: 'products.json', ...row } });
const withVariant = (
  fields: Partial<VariantRecord>,
  row: Partial<ComparedProduct['row']> = {},
): ComparedProduct => saved({ variants: [variant(fields)] }, row);

const ALIKE: CompareRules = { alike: true, presence: 'sure' };
const OTHER_WAY: CompareRules = { alike: false, presence: 'other-way' };
const M = { id: '11', name: 'M' };

const changes = (before: ComparedProduct, after: ComparedProduct, rules = ALIKE): Change[] =>
  productChanges(before, after, rules, false);

describe('when two loads can be compared (F13)', () => {
  it('[F13] two complete loads made the same way: everything in only one of them is told', () => {
    expect(comparability(load(), later())).toEqual({
      kind: 'comparable',
      differs: [],
      currencyConfirmed: true,
      overlap: false,
      rules: { alike: true, presence: 'sure' },
    });
  });

  it('[F13] two currencies are never compared; one that isn’t confirmed is labelled', () => {
    expect(comparability(load(), later({ currency: 'EUR' }))).toEqual({
      kind: 'not-comparable',
      why: 'currency',
    });
    const unknown = later({ currency: null, currencyConfirmed: false });
    expect(comparability(load(), unknown)).toMatchObject({
      kind: 'comparable',
      currencyConfirmed: false,
    });
  });

  it('[F13] [F13-acceptance] with gaps in either load, a product in only one of them means nothing', () => {
    const rules = { alike: true, presence: 'gaps' };
    expect(comparability(load({ status: 'incomplete' }), later())).toMatchObject({ rules });
    expect(comparability(load(), later({ status: 'incomplete' }))).toMatchObject({ rules });
  });

  it('[F13] another market, source or version is listed; only the first two make a product’s absence unsure', () => {
    const how = (fields: Partial<ComparedProducts>) => comparability(load(), later(fields));
    expect(how({ market: '/fr/' })).toMatchObject({
      differs: ['market'],
      rules: { alike: false, presence: 'other-way' },
    });
    expect(how({ source: ['product.js'] })).toMatchObject({
      differs: ['source'],
      rules: { alike: false, presence: 'other-way' },
    });
    expect(how({ extensionVersion: '1.1.0' })).toMatchObject({
      differs: ['version'],
      rules: { alike: false, presence: 'sure' },
    });
  });

  it('[F13] a collection only with the same collection, by id before handle', () => {
    const collection = (id: string | undefined, handle: string) => ({
      kind: 'collection' as const,
      source: ['collection-products.json' as const],
      collection: { handle, ...(id === undefined ? {} : { id }) },
    });
    const same = (a: Partial<ComparedProducts>, b: Partial<ComparedProducts>): boolean =>
      comparability(load(a), later(b)).kind === 'comparable';
    expect(same(collection('5', 'sale'), collection('5', 'sale-2026'))).toBe(true);
    expect(same(collection('5', 'sale'), collection('6', 'sale'))).toBe(false);
    expect(same(collection(undefined, 'sale'), collection('6', 'sale'))).toBe(true);
    expect(same({}, collection('5', 'sale'))).toBe(false);
  });

  it('[F13] says when one load began before the other was over', () => {
    expect(comparability(load(), later({ startedAt: 15 }))).toMatchObject({ overlap: true });
  });

  it('[F13] knows the products whose variants past 250 weren’t read, in either load', () => {
    const cut = cutProducts(
      load({ report: { variantsMayBeCut: ['1'] } }),
      load({ report: { variantsMayBeCut: [], variantsUnread: ['2'] } }),
    );
    expect([...cut]).toEqual(['1', '2']);
  });
});

describe('two collection lists (F13 "Collections")', () => {
  const list = (fields: Partial<ComparedList> = {}): ComparedList => ({
    id: 'a',
    kind: 'collection-list',
    status: 'complete',
    market: '/',
    extensionVersion: '1.0.0',
    startedAt: 10,
    finishedAt: 20,
    ...fields,
  });
  const run = (done = true) => ({ membership: { done } });
  const RULES: CompareRules = { alike: true, presence: 'sure' };

  it('[F13] [F6] what the collections hold is compared only if both runs read it', () => {
    const members = (a: Partial<ComparedList>, b: Partial<ComparedList>) =>
      comparability(list(a), list({ startedAt: 30, ...b }));
    expect(members({}, {})).toEqual({
      kind: 'comparable',
      differs: [],
      currencyConfirmed: true,
      overlap: false,
      rules: RULES,
      members: 'none',
    });
    expect(members(run(), {})).toMatchObject({ members: 'one' });
    expect(members(run(), run())).toMatchObject({ members: 'both' });
    // A run that is still going says nothing yet.
    expect(members(run(), run(false))).toMatchObject({ members: 'one' });
    expect(members({ status: 'incomplete' }, { market: '/fr/' })).toMatchObject({
      differs: ['market'],
      rules: { alike: false, presence: 'gaps' },
    });
    expect(comparability(list(), later())).toEqual({ kind: 'not-comparable', why: 'other-data' });
  });

  const record = (fields: Partial<CollectionRecord> = {}): CollectionRecord => ({
    id: '5',
    handle: 'sale',
    title: 'Sale',
    ...fields,
  });

  it('[F13] a collection’s handle, title, description, image, own count and date', () => {
    const before = record({
      descriptionHtml: '<p>One</p>',
      imageSrc: 'https://cdn.shopify.com/files/a.jpg?v=1',
      productsCountReported: 12,
      publishedAt: '2026-12-01T05:00:00+05:00',
    });
    const after = record({
      handle: 'sale-2026',
      title: 'Big sale',
      imageSrc: 'https://cdn.shopify.com/files/b.jpg?v=1',
      productsCountReported: 0,
      publishedAt: '2026-12-02T00:00:00Z',
    });
    expect(collectionChanges(before, after, RULES)).toEqual([
      { field: 'handle', before: 'sale', after: 'sale-2026' },
      { field: 'title', before: 'Sale', after: 'Big sale' },
      { field: 'description' },
      { field: 'collectionImage' },
      { field: 'productsCount', before: '12', after: '0' },
      {
        field: 'publishedAt',
        before: '2026-12-01T05:00:00+05:00',
        after: '2026-12-02T00:00:00Z',
      },
    ]);
    // The same file under a new address, the same moment in another zone: nothing.
    const same = record({
      ...before,
      imageSrc: 'https://shop.example/cdn/files/a.jpg?v=2',
      publishedAt: '2026-12-01T00:00:00Z',
    });
    expect(collectionChanges(before, same, RULES)).toEqual([]);
    // A count only one version of Store Scan kept isn't a change.
    expect(collectionChanges(record(), before, { alike: false, presence: 'sure' })).toEqual([
      { field: 'description' },
      { field: 'collectionImage' },
    ]);
  });

  it('[F13] [F6] a run’s gaps, and the collections it didn’t reach, are no members at all', () => {
    const report = (fields: Partial<MembershipReport> = {}) => ({
      membership: {
        collections: 3,
        read: 1,
        notPublished: 0,
        notReached: 1,
        members: 4,
        gaps: [{ collectionId: '1', handle: 'one', reason: 'stopped' }],
        stop: null,
        done: true,
        ...fields,
      } satisfies MembershipReport,
    });
    const at = (listIndex: number) => ({ collectionId: String(listIndex), listIndex });
    expect([0, 1, 2].map((n) => membersRead(report(), at(n)))).toEqual([true, false, false]);
    expect(membersRead(report({ done: false }), at(0))).toBe(false);
    expect(membersRead({}, at(0))).toBe(false);
  });

  it('[F13] the list: the later one’s order, then what only the earlier one had, with counts', () => {
    const listed = (id: string, fields: Partial<CollectionRecord> = {}) => ({
      collectionId: id,
      record: record({ id, handle: `c-${id}`, title: `C ${id}`, ...fields }),
    });
    const before = [listed('1'), listed('2'), listed('3')];
    const after = [listed('4', { publishedAt: '2026-12-02T00:00:00Z' }), listed('3'), listed('1')];
    const moved = { '3': { added: ['p1', 'p2'], gone: ['p3'] } } as const;
    const compared = compareCollections(before, after, RULES, (id) =>
      id === '3' ? moved[id] : undefined,
    );
    const none = { created: null, published: null };
    expect(tallyCollections(compared, RULES, 2)).toEqual({
      items: [
        {
          id: '4',
          title: 'C 4',
          handle: 'c-4',
          groups: ['added'],
          dates: { ...none, published: '2026-12-02' },
        },
        { id: '3', title: 'C 3', handle: 'c-3', groups: ['members-added', 'members-gone'] },
        { id: '2', title: 'C 2', handle: 'c-2', groups: ['gone'], dates: none },
      ],
      counts: {
        added: { items: 1, parts: 0 },
        'members-added': { items: 1, parts: 2 },
        'members-gone': { items: 1, parts: 1 },
        gone: { items: 1, parts: 0 },
      },
      same: 1,
      cut: 2,
      unread: 0,
    });
    const gaps = tallyCollections(compared, { alike: true, presence: 'gaps' }, 0);
    expect(gaps.items.map(({ groups }) => groups[0])).toEqual([
      'only-after',
      'members-added',
      'only-before',
    ]);
  });
});

describe('what counts as a change of a product (F13)', () => {
  it('[F13] [F13-acceptance] prices are compared as exact amounts, never as text or floating point', () => {
    const price = (before: string, after: string) =>
      changes(withVariant({ price: before }), withVariant({ price: after }));
    expect(price('1500', '1500.00')).toEqual([]);
    expect(price('0.30', '0.3')).toEqual([]);
    expect(price('12345678901234567890.01', '12345678901234567890.02')).toEqual([
      {
        field: 'price',
        variant: M,
        before: '12345678901234567890.01',
        after: '12345678901234567890.02',
      },
    ]);
  });

  it('[F13] a sale starts or ends by F7’s definition; a compare-at of 0.00 is none at all', () => {
    const compareAt = (before: string | undefined, after: string | undefined) =>
      changes(
        withVariant(before === undefined ? {} : { compareAtPrice: before }),
        withVariant(after === undefined ? {} : { compareAtPrice: after }),
      );
    expect(compareAt(undefined, '0.00')).toEqual([]);
    expect(compareAt('', undefined)).toEqual([]);
    expect(compareAt(undefined, '30.00')).toEqual([
      { field: 'onSale', variant: M, before: 'no', after: 'yes' },
      { field: 'compareAtPrice', variant: M, before: null, after: '30.00' },
    ]);
    // Below the price it is no sale, but the store did change it.
    expect(compareAt('0.00', '10.00')).toEqual([
      { field: 'compareAtPrice', variant: M, before: null, after: '10.00' },
    ]);
  });

  it('[F13] availability changes only where both loads say it', () => {
    expect(changes(withVariant({}), withVariant({ available: false }))).toEqual([
      { field: 'available', variant: M, before: 'yes', after: 'no' },
    ]);
    const { available: _, ...silent } = variant();
    expect(changes(withVariant({}), saved({ variants: [silent] }))).toEqual([]);
  });

  it('[F13] [F13-acceptance] a new handle is "renamed", and updated_at alone is no change', () => {
    expect(changes(saved({ handle: 'shirt' }), saved({ handle: 'shirt-2' }))).toEqual([
      { field: 'handle', before: 'shirt', after: 'shirt-2' },
    ]);
    const times = [
      saved({ updatedAt: '2026-12-01T00:00:00Z' }),
      saved({ updatedAt: '2026-12-20T00:00:00Z' }),
    ] as const;
    expect(changes(...times)).toEqual([]);
  });

  it('[F13] title, vendor, type, options, tags and the description', () => {
    const before = saved({
      title: 'Shirt',
      vendor: 'A',
      productType: '',
      tags: ['x', 'y'],
      bodyHtml: '<p>One</p>',
    });
    const after = saved({
      title: 'Big shirt',
      productType: 'Tops',
      options: [
        { name: 'Size', values: ['M'] },
        { name: 'Colour', values: ['Red'] },
      ],
      tags: ['y', 'z'],
      bodyHtml: '<p>Two</p>',
    });
    expect(changes(before, after)).toEqual([
      { field: 'title', before: 'Shirt', after: 'Big shirt' },
      { field: 'vendor', before: 'A', after: null },
      { field: 'productType', before: null, after: 'Tops' },
      { field: 'options', before: 'Size', after: 'Size / Colour' },
      { field: 'description' },
      { field: 'tags', added: ['z'], gone: ['x'] },
    ]);
    // An empty text and none are the same nothing; tags in another order are the same tags.
    expect(changes(saved({ vendor: '', tags: ['x', 'y'] }), saved({ tags: ['y', 'x'] }))).toEqual(
      [],
    );
  });

  it('[F13] dates are compared as moments, not as text', () => {
    const at = (publishedAt: string) => saved({ publishedAt });
    expect(changes(at('2026-12-01T05:00:00+05:00'), at('2026-12-01T00:00:00Z'))).toEqual([]);
    expect(changes(at('2026-12-01T05:00:00+05:00'), at('2026-12-02T00:00:00Z'))).toHaveLength(1);
    expect(changes(at('soon'), at('2026-12-02T00:00:00Z'))).toEqual([]);
  });

  it('[F13] variants are matched by id: listed now, no longer listed, renamed or in another order', () => {
    const v = (id: string, position: number, fields: Partial<VariantRecord> = {}) =>
      variant({ id, position, options: [`S${id}`], ...fields });
    const before = saved({ variants: [v('1', 1), v('2', 2), v('3', 3)] });
    const after = saved({
      variants: [v('3', 1), v('2', 2, { options: ['Big'], sku: 'N', grams: 200 }), v('4', 3)],
    });
    const two = { id: '2', name: 'Big' };
    expect(changes(before, after)).toEqual([
      { field: 'variantOrder' },
      { field: 'variantName', variant: two, before: 'S2', after: 'Big' },
      { field: 'sku', variant: two, before: null, after: 'N' },
      { field: 'grams', variant: two, before: null, after: '200' },
      { field: 'variantAdded', variant: { id: '4', name: 'S4' } },
      { field: 'variantGone', variant: { id: '1', name: 'S1' } },
    ]);
    // One more in front moves every place, but nothing has changed places.
    const more = saved({ variants: [v('0', 1), v('1', 2), v('2', 3), v('3', 4)] });
    expect(changes(before, more)).toEqual([
      { field: 'variantAdded', variant: { id: '0', name: 'S0' } },
    ]);
  });

  it('[F13] variants past 250 that weren’t read don’t come or go', () => {
    const before = saved({ variants: [variant({ id: '1' })] });
    const after = saved({ variants: [variant({ id: '2' })] });
    expect(productChanges(before, after, ALIKE, true)).toEqual([]);
  });

  it('[F13] images are matched by id, then by file', () => {
    const image = (id: string | undefined, file: string): ImageRecord => ({
      src: `https://cdn.shopify.com/s/files/1/1/files/${file}?v=1`,
      variantIds: [],
      ...(id === undefined ? {} : { id }),
    });
    const images = (before: ImageRecord[], after: ImageRecord[]) =>
      changes(saved({ images: before }), saved({ images: after }));
    const [a, b, c] = [image('1', 'a.jpg'), image('2', 'b.jpg'), image('3', 'c.jpg')];
    const none = { field: 'images', added: 0, gone: 0, replaced: 0, moved: false };
    expect(images([a, b], [a, c])).toEqual([{ ...none, added: 1, gone: 1 }]);
    expect(images([a, b], [b, a])).toEqual([{ ...none, moved: true }]);
    expect(images([a], [image('1', 'a_new.jpg')])).toEqual([{ ...none, replaced: 1 }]);
    // Uploaded again under its own name, or read without ids: the same picture.
    expect(images([a], [image('9', 'a.jpg')])).toEqual([]);
    expect(images([a, b], [{ ...image(undefined, 'a.jpg') }, b])).toEqual([]);
    const elsewhere = { ...a, src: 'https://shop.example/cdn/shop/files/a.jpg?v=2' };
    expect(images([a], [elsewhere])).toEqual([]);
  });

  it('[F13] another variant picture is a change of that variant', () => {
    expect(changes(withVariant({ imageId: '1' }), withVariant({ imageId: '2' }))).toEqual([
      { field: 'variantImage', variant: M },
    ]);
  });
});

describe('what the loads themselves cause is no change (F13)', () => {
  it('[F13] values enrichment filled are compared only when both were enriched (R290)', () => {
    const enriched = {
      source: 'products.json' as const,
      enriched: { fields: ['barcode' as const] },
    };
    const plain = withVariant({ barcode: '1' }, enriched);
    expect(changes(plain, withVariant({}))).toEqual([]);
    expect(changes(withVariant({}), plain)).toEqual([]);
    const looked = { source: 'products.json' as const, enriched: { fields: [] } };
    expect(changes(plain, withVariant({ barcode: '2' }, enriched))).toHaveLength(1);
    expect(changes(plain, withVariant({}, looked))).toHaveLength(1);
    // What the list itself gives is still compared.
    expect(changes(plain, withVariant({ sku: 'N' }))).toMatchObject([{ field: 'sku' }]);
  });

  it('[F13] a value only one source gives isn’t compared; one both give is (R270)', () => {
    const js = { source: 'product.js' as const };
    const before = saved({
      vendor: 'A',
      bodyHtml: '<p>One</p>',
      variants: [variant({ position: 1, imageId: '5', price: '1500' })],
    });
    const other = saved(
      {
        vendor: 'A',
        bodyHtml: '<p>One</p>\n',
        variants: [variant({ barcode: '1', inventoryManagement: 'shopify', price: '1500.00' })],
      },
      js,
    );
    expect(changes(before, other, OTHER_WAY)).toEqual([]);
    const moved = saved({ vendor: 'B', variants: [variant({ price: '1400.00' })] }, js);
    expect(changes(before, moved, OTHER_WAY)).toMatchObject([
      { field: 'vendor' },
      { field: 'price' },
    ]);
  });

  it('[F13] a collection’s product list and the store’s are the same reader', () => {
    const inCollection = { source: 'collection-products.json' as const };
    expect(changes(saved({ bodyHtml: 'a' }), saved({ bodyHtml: 'b' }, inCollection))).toEqual([
      { field: 'description' },
    ]);
  });

  it('[F13] Storefront GraphQL leaves some variant pictures out, so none is compared', () => {
    const graphql = { source: 'storefront-graphql' as const };
    expect(changes(withVariant({ imageId: '1' }, graphql), withVariant({}, graphql))).toEqual([]);
  });
});

describe('the counts and the list (F13 "Comparison output")', () => {
  it('[F13] counts products and variants of each kind, and lists them in the later load’s order', () => {
    const tally = new Tally(ALIKE, new Set());
    const two = (first: string, second: string): Partial<ProductRecord> => ({
      variants: [variant({ price: first }), variant({ id: '12', options: ['L'], price: second })],
    });
    tally.addSame(3);
    tally.addBoth(saved({ id: '1' }), saved({ id: '1', updatedAt: '2026' }), 0);
    tally.addBoth(
      saved({ id: '2', ...two('20.00', '30.00') }),
      saved({ id: '2', ...two('18.00', '35.00') }),
      2,
    );
    tally.addOne('before', saved({ id: '3', handle: 'coat', title: 'Coat' }), 0);
    tally.addOne(
      'after',
      saved({ id: '4', handle: 'coat', publishedAt: '2026-12-02T10:00:00Z' }),
      1,
    );
    const result = tally.end();
    expect(result.counts).toEqual({
      'price-down': { items: 1, parts: 1 },
      'price-up': { items: 1, parts: 1 },
      gone: { items: 1, parts: 0 },
      added: { items: 1, parts: 0 },
    });
    expect(result.same).toBe(4);
    // Made again under its handle: said on both, and never "renamed".
    expect(result.items).toEqual([
      {
        id: '4',
        title: 'Shirt',
        handle: 'coat',
        groups: ['added'],
        dates: { created: null, published: '2026-12-02' },
        sameHandle: true,
      },
      {
        id: '2',
        title: 'Shirt',
        handle: 'shirt',
        groups: ['price-down', 'price-up'],
        price: { before: { min: '20.00', max: '30.00' }, after: { min: '18.00', max: '35.00' } },
      },
      {
        id: '3',
        title: 'Coat',
        handle: 'coat',
        groups: ['gone'],
        dates: { created: null, published: null },
        sameHandle: true,
      },
    ]);
  });

  it('[F13] [F13-acceptance] with gaps, a product in only one load is never "no longer public"', () => {
    const tally = new Tally({ alike: true, presence: 'gaps' }, new Set());
    tally.addOne('before', saved({ id: '1' }), 0);
    tally.addOne('after', saved({ id: '2' }), 0);
    const { counts } = tally.end();
    expect(Object.keys(counts).sort()).toEqual(['only-after', 'only-before']);
  });

  it('[F13] a product with more variants than were read is counted, changed or not', () => {
    const tally = new Tally(ALIKE, new Set(['1']));
    tally.addBoth(saved(), saved({ variants: [variant({ id: '99' })] }), 0);
    expect(tally.end()).toMatchObject({ items: [], same: 1, cut: 1 });
  });

  it('[F13] every other change is among the details', () => {
    expect(groupOf({ field: 'variantOrder' })).toBe('details');
    expect(groupOf({ field: 'sku', variant: M, before: null, after: 'N' })).toBe('details');
    expect(groupOf({ field: 'onSale', variant: M, before: 'yes', after: 'no' })).toBe('sale-ended');
    expect(groupOf({ field: 'available', variant: M, before: 'no', after: 'yes' })).toBe(
      'available',
    );
  });
});
