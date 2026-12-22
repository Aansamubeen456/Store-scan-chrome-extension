import { finding, type Finding } from '../findings';
import type { Cell, ProductDraft } from '../model/types';
import { parseBarcodes } from '../normalize/values';
import type { FileRule } from './context';

/** Collects value → occurrences across all products. */
function collect<T>(
  products: readonly ProductDraft[],
  pick: (p: ProductDraft) => Array<{ key: string; line: number; column?: string; label: T }>,
) {
  const map = new Map<string, Array<{ handle: string; line: number; column?: string; label: T }>>();
  for (const p of products) {
    for (const x of pick(p)) {
      const list = map.get(x.key) ?? [];
      list.push({ handle: p.handle, line: x.line, column: x.column, label: x.label });
      map.set(x.key, list);
    }
  }
  return [...map.entries()].filter(([, list]) => list.length > 1);
}

/** Columns whose casing is normalized silently; one summary finding per column. */
const NORMALIZED: Array<{
  label: string;
  cells: (p: ProductDraft) => Cell[];
  canonical: (v: string) => string | null;
}> = [
  {
    label: 'Status',
    cells: (p) => [p.fields.status],
    canonical: (v) => (/^(active|draft|archived)$/i.test(v) ? v.toLowerCase() : null),
  },
  {
    label: 'Continue selling when out of stock',
    cells: (p) => p.variants.map((v) => v.fields.continueSelling),
    canonical: (v) => (/^(deny|continue)$/i.test(v) ? v.toLowerCase() : null),
  },
  {
    label: 'Inventory tracker',
    cells: (p) => p.variants.map((v) => v.fields.inventoryTracker),
    canonical: (v) =>
      /^(shopify|shipwire|amazon_marketplace_web)$/i.test(v) ? v.toLowerCase() : null,
  },
  {
    label: 'TRUE/FALSE columns',
    cells: (p) => [
      p.fields.published,
      p.fields.giftCard,
      ...p.variants.flatMap((v) => [v.fields.chargeTax, v.fields.requiresShipping]),
    ],
    canonical: (v) => (/^(true|false)$/i.test(v) ? v.toUpperCase() : null),
  },
];

export const fileRules: FileRule[] = [
  {
    id: 'file.normalized-values',
    description:
      'Casing of status, policy, tracker and TRUE/FALSE values is normalized (one note per column).',
    check(products) {
      const out: Finding[] = [];
      for (const n of NORMALIZED) {
        const changes = products.flatMap((p) =>
          n.cells(p).flatMap((c) => {
            if (c.state !== 'value') return [];
            const canon = n.canonical(c.value);
            return canon && canon !== c.value ? [{ c, canon }] : [];
          }),
        );
        if (!changes.length) continue;
        const examples = [...new Set(changes.map((x) => `"${x.c.value}" → "${x.canon}"`))]
          .slice(0, 3)
          .join(', ');
        out.push(
          finding(
            'file.normalized-values',
            'info',
            `${n.label}: ${changes.length} value(s) read with normalized casing (${examples}).`,
            { line: changes[0]!.c.line },
            {
              id: `file.normalized-values:${n.label}`,
              label: `Rewrite ${changes.length} cell(s) in Shopify's casing`,
              patches: changes.map((x) => ({
                kind: 'cell' as const,
                line: x.c.line,
                column: x.c.column,
                from: x.c.raw,
                to: x.canon,
              })),
            },
          ),
        );
      }
      return out;
    },
  },
  {
    id: 'file.duplicate-sku',
    description: 'A SKU should identify one variant across the file.',
    check(products) {
      const dupes = collect(products, (p) =>
        p.variants
          .filter((v) => v.fields.sku.state === 'value')
          .map((v) => ({
            key: v.fields.sku.value.toLowerCase(),
            line: v.line,
            column: v.fields.sku.column,
            label: v.fields.sku.value,
          })),
      );
      return dupes.flatMap(([, list]) =>
        list
          .slice(1)
          .map((d) =>
            finding(
              'file.duplicate-sku',
              'error',
              `SKU "${d.label}" is also used on line ${list[0]!.line}${list[0]!.handle !== d.handle ? ` (${list[0]!.handle})` : ''}.`,
              { handle: d.handle, line: d.line, column: d.column },
            ),
          ),
      );
    },
  },
  {
    id: 'file.duplicate-barcode',
    description: 'A barcode should identify one variant across the file.',
    check(products) {
      const dupes = collect(products, (p) =>
        p.variants.flatMap((v) => {
          const c =
            v.fields.barcodes.state === 'value' ? v.fields.barcodes : v.fields.barcodeLegacy;
          if (c.state !== 'value') return [];
          const r = parseBarcodes(c.value);
          return r.ok
            ? r.value.map((b) => ({
                key: b.value.replace(/[\s-]/g, ''),
                line: v.line,
                column: c.column,
                label: b.value,
              }))
            : [];
        }),
      );
      return dupes.flatMap(([, list]) =>
        list
          .slice(1)
          .map((d) =>
            finding(
              'file.duplicate-barcode',
              'warning',
              `Barcode "${d.label}" is also used on line ${list[0]!.line}.`,
              { handle: d.handle, line: d.line, column: d.column },
            ),
          ),
      );
    },
  },
  {
    id: 'file.shared-image',
    description: 'The same image URL on several products is usually a copy-paste mistake.',
    check(products) {
      const dupes = collect(products, (p) =>
        [...new Set(p.images.map((i) => i.url))].map((url) => ({
          key: url,
          line: p.images.find((i) => i.url === url)!.line,
          label: url,
        })),
      );
      const out: Finding[] = [];
      for (const [, list] of dupes) {
        const handles = [...new Set(list.map((d) => d.handle))];
        if (handles.length > 1) {
          out.push(
            finding(
              'file.shared-image',
              'warning',
              `The same image is used by ${handles.length} products (${handles.slice(0, 5).join(', ')}).`,
              { handle: list[1]!.handle, line: list[1]!.line },
            ),
          );
        }
      }
      return out;
    },
  },
];
