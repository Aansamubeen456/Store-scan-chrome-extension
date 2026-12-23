// The re-import check (SRS F8 acceptance, R248; docs/qa/m2-acceptance.md): what Store Scan wrote for
// Shopify, beside what Shopify's admin exports after importing it. Pure functions; compare-import.ts
// reads the files and prints the result. Both files use the older column names, as the admin does.
import { parse } from 'csv-parse/sync';

type Row = Record<string, string>;

export interface ImportComparison {
  /** Products in Store Scan's file. */
  products: number;
  /** What F8's acceptance names: handles, titles, options, variants, prices and pictures. */
  required: string[];
  /** Everything else the file holds: descriptions, tags, SKUs, weights and so on. */
  other: string[];
}

const REQUIRED_PRODUCT = ['Title', 'Option1 Name', 'Option2 Name', 'Option3 Name'] as const;
const OTHER_PRODUCT = ['Body (HTML)', 'Vendor', 'Type', 'Tags', 'Published', 'Status'] as const;
const REQUIRED_VARIANT = ['Variant Price', 'Variant Compare At Price'] as const;
const OTHER_VARIANT = [
  'Variant SKU',
  'Variant Barcodes',
  'Variant Grams',
  'Variant Inventory Policy',
  'Variant Fulfillment Service',
  'Variant Requires Shipping',
  'Variant Taxable',
] as const;
const OPTION_VALUES = ['Option1 Value', 'Option2 Value', 'Option3 Value'] as const;

const cell = (row: Row | undefined, name: string): string => row?.[name] ?? '';

/** The same value however either side spells it. */
function plain(name: string, value: string): string {
  const text = value.replaceAll('\r\n', '\n').trim();
  if (name === 'Tags') {
    const tags = text.split(',').map((tag) => tag.trim());
    return tags.filter(Boolean).sort().join(', ');
  }
  // The admin writes an apostrophe before a SKU or barcode of digits only (SRS R306).
  if (name === 'Variant SKU' || name === 'Variant Barcodes') return text.replace(/^'(?=\d+$)/, '');
  // 5.00 and 5, 250 and 250.0: the same number. As text, so nothing is rounded.
  if (/^\d+\.\d+$/.test(text)) return text.replace(/\.?0+$/, '');
  return /^(true|false|draft|active)$/i.test(text) ? text.toLowerCase() : text;
}

interface Product {
  first: Row;
  /** By option values; every row with a price is a variant. */
  variants: Map<string, Row>;
  /** In position order. */
  pictures: Row[];
}

export function readProducts(csv: string, which: string): Map<string, Product> {
  const rows = parse(csv, { bom: true, columns: true }) as Row[];
  if (rows[0] !== undefined && !('Handle' in rows[0])) {
    throw new Error(`${which} has no "Handle" column: export it with the older column names.`);
  }
  const products = new Map<string, Product>();
  for (const row of rows) {
    const handle = cell(row, 'Handle').toLowerCase();
    let product = products.get(handle);
    if (product === undefined) {
      product = { first: row, variants: new Map(), pictures: [] };
      products.set(handle, product);
    }
    if (cell(row, 'Variant Price') !== '') {
      product.variants.set(OPTION_VALUES.map((name) => cell(row, name).trim()).join(' / '), row);
    }
    if (cell(row, 'Image Src') !== '') product.pictures.push(row);
  }
  for (const { pictures } of products.values()) {
    pictures.sort((a, b) => Number(cell(a, 'Image Position')) - Number(cell(b, 'Image Position')));
  }
  return products;
}

/** Which of the product's pictures a variant shows, from 1: the addresses change, the place doesn't. */
function pictureOf({ pictures }: Product, variant: Row): string {
  const address = (row: Row, name: string): string => cell(row, name).replace(/\?.*$/, '');
  const src = address(variant, 'Variant Image');
  if (src === '') return 'none';
  const at = pictures.findIndex((picture) => address(picture, 'Image Src') === src);
  return at < 0 ? 'one that isn’t the product’s' : `picture ${at + 1}`;
}

const shown = (value: string): string => {
  const text = JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}…"` : text;
};

/** Compares every product of Store Scan's file; what else the store holds is left alone. */
export function compareImport(ours: string, theirs: string): ImportComparison {
  const wrote = readProducts(ours, 'Store Scan’s file');
  const holds = readProducts(theirs, 'Shopify’s export');
  const required: string[] = [];
  const other: string[] = [];
  const differ = (list: string[], where: string, name: string, a: string, b: string): void => {
    if (plain(name, a) !== plain(name, b)) {
      list.push(`${where}: ${name} was ${shown(a)}, Shopify has ${shown(b)}`);
    }
  };
  for (const [handle, product] of wrote) {
    const found = holds.get(handle);
    if (found === undefined) {
      required.push(`${handle}: not in Shopify’s export`);
      continue;
    }
    const columns = (names: readonly string[], list: string[], where: string, a: Row, b: Row) => {
      for (const name of names) differ(list, where, name, cell(a, name), cell(b, name));
    };
    columns(REQUIRED_PRODUCT, required, handle, product.first, found.first);
    columns(OTHER_PRODUCT, other, handle, product.first, found.first);

    const variants = [...product.variants.keys()];
    const extra = [...found.variants.keys()].filter((key) => !product.variants.has(key));
    if (extra.length > 0)
      required.push(`${handle}: Shopify has more variants: ${extra.join('; ')}`);
    const common = variants.filter((key) => found.variants.has(key));
    const inOrder = [...found.variants.keys()].filter((key) => product.variants.has(key));
    if (common.join('\n') !== inOrder.join('\n'))
      required.push(`${handle}: variants in another order`);
    for (const key of variants) {
      const where = `${handle}, ${key.replace(/( \/ )+$/, '')}`;
      const [a, b] = [product.variants.get(key), found.variants.get(key)];
      if (a === undefined || b === undefined) {
        required.push(`${where}: this variant isn’t in Shopify’s export`);
        continue;
      }
      columns(REQUIRED_VARIANT, required, where, a, b);
      columns(OTHER_VARIANT, other, where, a, b);
      differ(required, where, 'Its picture', pictureOf(product, a), pictureOf(found, b));
    }

    const [a, b] = [product.pictures, found.pictures];
    if (a.length !== b.length) {
      required.push(`${handle}: ${a.length} pictures in the file, ${b.length} in Shopify`);
    }
    a.slice(0, b.length).forEach((picture, at) => {
      columns(['Image Alt Text'], other, `${handle}, picture ${at + 1}`, picture, b[at] ?? {});
    });
  }
  return { products: wrote.size, required, other };
}
