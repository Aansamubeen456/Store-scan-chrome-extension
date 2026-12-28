// A shop that doesn't exist, for the Web Store's pictures: no picture there may show a real store's
// products (they are the owner's copyright). Its drawings are ours, and so are its names.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BrowserContext } from '@playwright/test';

export const SHOP = 'little-harbour.test';

const DRAWINGS = {
  mug: (c: string) =>
    `<path d="M66 42h8a10 10 0 0 1 0 22h-9" fill="none" stroke="${c}" stroke-width="6"/><path d="M28 34h40v34a8 8 0 0 1-8 8H36a8 8 0 0 1-8-8z" fill="${c}"/><path d="M28 34h40v7H28z" fill="#fff" opacity=".25"/>`,
  bowl: (c: string) =>
    `<path d="M20 46h60a30 26 0 0 1-60 0z" fill="${c}"/><path d="M40 72h20v5H40z" fill="${c}"/><path d="M20 46h60v5H21z" fill="#fff" opacity=".25"/>`,
  vase: (c: string) =>
    `<path d="M50 34q-4-16-12-20M50 34q2-14 10-22" stroke="#6b8f71" stroke-width="3" fill="none"/><circle cx="37" cy="14" r="5" fill="#e8b04a"/><circle cx="61" cy="12" r="5" fill="#e8b04a"/><path d="M42 34h16v10q14 8 14 22a14 14 0 0 1-14 14H42a14 14 0 0 1-14-14q0-14 14-22z" fill="${c}"/>`,
  lamp: (c: string) =>
    `<path d="M36 20h28l12 28H24z" fill="${c}"/><path d="M48 48h4v26h-4z" fill="#8a6d52"/><path d="M34 74h32v6H34z" rx="3" fill="#8a6d52"/>`,
  stool: (c: string) =>
    `<path d="M32 44l-8 38h6l9-38zM68 44l8 38h-6l-9-38z" fill="#a67c52"/><path d="M31 64h38v4H31z" fill="#a67c52"/><rect x="22" y="34" width="56" height="12" rx="6" fill="${c}"/>`,
  cushion: (c: string) =>
    `<path d="M22 24q28 8 56 0q-8 28 0 54q-28-8-56 0q8-26 0-54z" fill="${c}"/><path d="M30 40h40M30 51h40M30 62h40" stroke="#fff" stroke-width="3" opacity=".45"/>`,
  basket: (c: string) =>
    `<path d="M32 44a18 20 0 0 1 36 0" fill="none" stroke="#8a6d52" stroke-width="5"/><path d="M22 44h56l-7 34H29z" fill="${c}"/><path d="M25 55h50M27 66h46" stroke="#fff" stroke-width="3" opacity=".4"/>`,
  clock: (c: string) =>
    `<circle cx="50" cy="50" r="30" fill="${c}"/><circle cx="50" cy="50" r="24" fill="#fffaf3"/><path d="M50 34v16l11 7" fill="none" stroke="#3c3a37" stroke-width="4" stroke-linecap="round"/>`,
} as const;

interface Item {
  title: string;
  drawing: keyof typeof DRAWINGS;
  colour: string;
  type: string;
  price: number;
  was?: number;
  soldOut?: boolean;
}

const ITEMS: readonly Item[] = [
  { title: 'Harbour mug', drawing: 'mug', colour: '#3f6f8f', type: 'Tableware', price: 18 },
  { title: 'Oak stool', drawing: 'stool', colour: '#c98b4e', type: 'Furniture', price: 145 },
  {
    title: 'Linen cushion',
    drawing: 'cushion',
    colour: '#c4694a',
    type: 'Textiles',
    price: 39,
    was: 48,
  },
  { title: 'Reading lamp', drawing: 'lamp', colour: '#e0a63a', type: 'Lighting', price: 89 },
  { title: 'Tide bowl', drawing: 'bowl', colour: '#4f8a83', type: 'Tableware', price: 26 },
  {
    title: 'Meadow vase',
    drawing: 'vase',
    colour: '#b9654f',
    type: 'Decoration',
    price: 54,
    soldOut: true,
  },
  { title: 'Market basket', drawing: 'basket', colour: '#d3a45c', type: 'Storage', price: 42 },
  {
    title: 'Quiet clock',
    drawing: 'clock',
    colour: '#55606e',
    type: 'Decoration',
    price: 68,
    was: 80,
  },
  { title: 'Clay mug', drawing: 'mug', colour: '#b9654f', type: 'Tableware', price: 18 },
  { title: 'Evening lamp', drawing: 'lamp', colour: '#7a8f6a', type: 'Lighting', price: 95 },
  { title: 'Striped cushion', drawing: 'cushion', colour: '#3f6f8f', type: 'Textiles', price: 39 },
  { title: 'Salt bowl', drawing: 'bowl', colour: '#d0c3ae', type: 'Tableware', price: 22 },
];
const VENDORS = ['Little Harbour', 'Fern & Oak', 'North Kiln'];
const handleOf = (title: string): string => title.toLowerCase().replaceAll(' ', '-');

const product = (
  item: Item,
  n: number,
  change: { price?: number; sold?: boolean; published?: string } = {},
) => ({
  id: 7_100_000_000_001 + n,
  title: item.title,
  handle: handleOf(item.title),
  body_html: `<p>${item.title}, made in small batches.</p>`,
  created_at: `2026-${String(1 + (n % 11)).padStart(2, '0')}-14T09:00:00Z`,
  published_at: `${change.published ?? `2026-${String(1 + (n % 11)).padStart(2, '0')}-15`}T09:00:00Z`,
  vendor: VENDORS[n % 3],
  product_type: item.type,
  tags: [item.type.toLowerCase()],
  options: [{ name: 'Title', position: 1, values: ['Default Title'] }],
  images: [
    {
      id: 6_100 + n,
      position: 1,
      src: `http://${SHOP}/cdn/shop/files/${handleOf(item.title)}.png`,
    },
  ],
  variants: [
    {
      id: 8_100_000_000_001 + n,
      title: 'Default Title',
      option1: 'Default Title',
      sku: `LH-${100 + n}`,
      price: `${change.price ?? item.price}.00`,
      compare_at_price: item.was === undefined ? null : `${item.was}.00`,
      available: !(change.sold ?? item.soldOut ?? false),
    },
  ],
});

/** The shop after a few weeks: some prices moved, one product came, one went, one sold out. */
const later = () => [
  product(
    { title: 'Winter lamp', drawing: 'lamp', colour: '#c4694a', type: 'Lighting', price: 99 },
    40,
    { published: '2026-12-09' },
  ),
  ...ITEMS.flatMap((item, n) => {
    if (item.title === 'Striped cushion') return [];
    if (item.title === 'Harbour mug') return [product(item, n, { price: 21 })];
    if (item.title === 'Oak stool') return [product(item, n, { price: 129 })];
    if (item.title === 'Reading lamp') return [product(item, n, { sold: true })];
    return [product(item, n)];
  }),
];

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Little Harbour</title>
<link rel="stylesheet" href="/cdn/shop/t/1/assets/base.css"><script>
window.Shopify={shop:'little-harbour.myshopify.com',locale:'en',country:'US',currency:{active:'USD',rate:'1.0'},
routes:{root:'/'},theme:{name:'Little Harbour',id:1,role:'main',schema_name:'Dawn',schema_version:'15.4.0',theme_store_id:887}};
</script></head><body><h1>Little Harbour</h1></body></html>`;
const JOURNAL = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A table by the window</title></head>
<body><h1>A table by the window</h1>${ITEMS.map(
  ({ title }) =>
    `<img src="/pictures/${handleOf(title)}.png" alt="${title}" width="300" height="300">`,
).join('')}</body></html>`;

async function draw(context: BrowserContext): Promise<Map<string, Buffer>> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 600, height: 600 });
  const drawn = new Map<string, Buffer>();
  for (const { title, drawing, colour } of ITEMS) {
    await page.setContent(
      `<style>body{margin:0}</style><svg width="600" height="600" viewBox="0 0 100 100">` +
        `<rect width="100" height="100" fill="#f4ece1"/>${DRAWINGS[drawing](colour)}</svg>`,
    );
    drawn.set(handleOf(title), await page.screenshot());
  }
  await page.close();
  return drawn;
}

export interface Shop {
  port: number;
  /** From now on the product list is the one of a few weeks later. */
  moveOn(): void;
  close(): Promise<void>;
}

export async function openShop(): Promise<Shop & { draw(context: BrowserContext): Promise<void> }> {
  let pictures = new Map<string, Buffer>();
  let products = ITEMS.map((item, n) => product(item, n));
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', `http://${SHOP}`);
    const send = (type: string, body: Buffer | string, status = 200): void => {
      response.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*' });
      response.end(body);
    };
    const json = (value: unknown): void => send('application/json', JSON.stringify(value));
    const picture = pictures.get(/\/([\w-]+)\.png$/.exec(pathname)?.[1] ?? '');
    if (picture !== undefined) return send('image/png', picture);
    switch (pathname) {
      case '/':
        return send('text/html', PAGE);
      case '/journal':
        return send('text/html', JOURNAL);
      case '/cart.js':
        return json({ currency: 'USD', items: [] });
      case '/products.json':
        return json({ products: Number(searchParams.get('page') ?? '1') === 1 ? products : [] });
      case '/collections.json':
        return json({ collections: [] });
      case '/meta.json':
        return json({
          id: 71234567890,
          name: 'Little Harbour',
          city: 'Portland',
          province: 'Maine',
          country: 'US',
          currency: 'USD',
          domain: SHOP,
          url: `https://${SHOP}`,
          myshopify_domain: 'little-harbour.myshopify.com',
          description: 'Things for a calm home.',
          ships_to_countries: ['US'],
          money_format: '${{amount}}',
          published_collections_count: 4,
          published_products_count: products.length,
          shopify_pay_enabled_card_brands: [],
          offers_shop_pay_installments: false,
        });
      default:
        return send('text/plain', 'Not found', 404);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    draw: async (context) => {
      pictures = await draw(context);
    },
    moveOn: () => {
      products = later();
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
