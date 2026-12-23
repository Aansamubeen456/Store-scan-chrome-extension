// A made-up store of 25,000 products for the speed and memory measurement (docs/DESIGN.md §13.8):
// invented words from a fixed seed, so every run measures the same store and it holds nobody's
// content. 25,000 products at 250 a page is exactly 100 pages, Shopify's page cap (§6.4). The
// shapes follow `products.json`. How many variants, tags and pictures a product has is a guess at a
// large clothing store: about six times the variants of the real exports we have (docs/perf.md).
export const PRODUCTS = 25_000;
export const PAGE = 250;
export const COLLECTIONS = 200;
export const COLLECTION_SIZE = 250;
/** `PERF_SCALE=2 npm run perf`: twice the variants and text a product, to see how much is to spare. */
export const SCALE = Number(process.env['PERF_SCALE'] ?? '1');
const VENDORS = 300;
const TYPES = 120;
const TAGS = 2_000;

const WORDS =
  'lawn silk cotton linen velvet denim khaddar chiffon organza jersey tunic kurta shawl scarf shirt trouser jacket dress skirt blouse summer winter autumn spring festive classic modern relaxed slim cropped printed plain striped checked woven stitched pleated ribbed amber ivory indigo coral olive slate rust sand plum teal'.split(
    ' ',
  );

/** mulberry32: small, seeded, the same numbers on every machine. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function variantCount(next: () => number): number {
  const at = next();
  if (at < 0.55) return 1 + Math.floor(next() * 3);
  if (at < 0.9) return 4 + Math.floor(next() * 9);
  if (at < 0.99) return 13 + Math.floor(next() * 48);
  return 61 + Math.floor(next() * 190);
}

function makeProduct(n: number) {
  const next = random(n + 1);
  const word = (): string => WORDS[Math.floor(next() * WORDS.length)] ?? '';
  const words = (count: number): string => Array.from({ length: count }, word).join(' ');
  const id = 7_000_000_000_000 + n;
  const day = `2026-${String(1 + (n % 12)).padStart(2, '0')}-${String(1 + (n % 28)).padStart(2, '0')}`;
  const count = Math.min(250, variantCount(next) * SCALE);
  const colours = Array.from({ length: Math.ceil(count / 8) }, (_, c) => `${word()} ${c + 1}`);
  const images = Array.from({ length: 1 + Math.floor(next() * 8) }, (_, i) => ({
    id: id * 10 + i,
    position: i + 1,
    product_id: id,
    variant_ids: [],
    src: `/cdn/shop/files/p${n}-${i + 1}.png?v=1700000000`,
    width: 1200,
    height: 1600,
    alt: i === 0 ? words(5) : null,
    created_at: `${day}T10:00:00+05:00`,
    updated_at: `${day}T10:00:00+05:00`,
  }));
  const price = 500 + Math.floor(next() * 9_000);
  return {
    id,
    title: `${words(3)} ${n + 1}`,
    handle: `made-up-${n + 1}`,
    body_html: `<p>${words(60 * SCALE)}</p><ul>${`<li>${words(6)}</li>`.repeat(5)}</ul><p>${words(80 * SCALE)}</p>`,
    published_at: `${day}T11:00:00+05:00`,
    created_at: `${day}T10:00:00+05:00`,
    updated_at: `${day}T10:00:00+05:00`,
    vendor: `Vendor ${Math.floor(next() * VENDORS)}`,
    product_type: `Type ${Math.floor(next() * TYPES)}`,
    tags: Array.from(
      { length: 3 + Math.floor(next() * 10) },
      () => `tag ${Math.floor(next() * TAGS)}`,
    ),
    options: [
      { name: 'Size', position: 1, values: Array.from({ length: 8 }, (_, s) => `Size ${s + 1}`) },
      { name: 'Colour', position: 2, values: colours },
    ],
    images,
    variants: Array.from({ length: count }, (_, v) => {
      const [size, colour] = [`Size ${(v % 8) + 1}`, colours[Math.floor(v / 8)] ?? ''];
      return {
        id: 40_000_000_000_000 + n * 1_000 + v,
        title: `${size} / ${colour}`,
        option1: size,
        option2: colour,
        option3: null,
        sku: `MU-${n + 1}-${v + 1}`,
        requires_shipping: true,
        taxable: true,
        featured_image: null,
        available: next() > 0.2,
        price: `${price}.00`,
        grams: 100 + Math.floor(next() * 900),
        compare_at_price: n % 3 === 0 ? `${price + 400}.00` : null,
        position: v + 1,
        product_id: id,
        created_at: `${day}T10:00:00+05:00`,
        updated_at: `${day}T10:00:00+05:00`,
      };
    }),
  };
}

export interface SyntheticStore {
  /** `products.json` pages, ready to send: the server's own work isn't part of the measurement. */
  pages: Buffer[];
  variants: number;
  bytes: number;
}

export function makeStore(): SyntheticStore {
  let variants = 0;
  const pages = Array.from({ length: PRODUCTS / PAGE }, (_, page) => {
    const products = Array.from({ length: PAGE }, (_, i) => makeProduct(page * PAGE + i));
    for (const product of products) variants += product.variants.length;
    return Buffer.from(JSON.stringify({ products }));
  });
  return { pages, variants, bytes: pages.reduce((sum, page) => sum + page.length, 0) };
}

export const collections = Array.from({ length: COLLECTIONS }, (_, c) => ({
  id: 300_000_000_000 + c,
  title: `Collection ${c + 1}`,
  handle: `collection-${c + 1}`,
  description: '',
  published_at: '2026-01-15T10:00:00+05:00',
  updated_at: '2026-01-15T10:00:00+05:00',
  image: null,
  products_count: COLLECTION_SIZE,
}));

/** A collection's first page: one of the store's own pages, so its products are ones we loaded. */
export const collectionPage = (store: SyntheticStore, handle: string): Buffer | undefined =>
  store.pages[(Number(handle.replace('collection-', '')) - 1) % store.pages.length];
