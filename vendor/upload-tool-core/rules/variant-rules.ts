import { finding, type Finding } from '../findings';
import type { Cell, ProductDraft, VariantDraft } from '../model/types';
import {
  DIMENSION_UNITS,
  INVENTORY_TRACKERS,
  WEIGHT_UNITS,
  parseBarcodes,
  parseBool,
  parseEnum,
  parseGrams,
  parseInteger,
  parseInventoryPolicy,
  parseMoney,
  slugify,
} from '../normalize/values';
import { cellFix, inventoryOn, type ProductRule } from './context';

export const MAX_VARIANTS = 2048;

const t = (p: ProductDraft, c: Cell) => ({
  handle: p.handle,
  line: c.line,
  column: c.column || undefined,
});

const DIGITAL_HINT =
  /\b(e-?book|digital|download(able)?|pdf|epub|kindle|audiobook|license key|gift code)\b/i;

/** Runs `check` on each variant and flattens the findings. */
function eachVariant(p: ProductDraft, check: (v: VariantDraft) => Finding[]): Finding[] {
  return p.variants.flatMap(check);
}

/** Money cell → error with an auto-fix suggestion when Excel damage is recognized. */
function moneyFinding(ruleId: string, p: ProductDraft, c: Cell): Finding[] {
  if (c.state !== 'value') return [];
  const m = parseMoney(c.value);
  if (m.ok) return [];
  return [
    finding(
      ruleId,
      'error',
      `${c.column}: ${m.message}`,
      t(p, c),
      m.suggestion ? cellFix(ruleId, c, m.suggestion) : undefined,
    ),
  ];
}

export const variantRules: ProductRule[] = [
  {
    id: 'variant.count',
    description: `At most ${MAX_VARIANTS} variants per product (Shopify default).`,
    check(p) {
      return p.variants.length > MAX_VARIANTS
        ? [
            finding(
              'variant.count',
              'error',
              `${p.variants.length} variants; Shopify allows ${MAX_VARIANTS} per product by default.`,
              { handle: p.handle, line: p.line },
            ),
          ]
        : [];
    },
  },
  {
    id: 'variant.option-value-missing',
    description: 'Every variant row needs a value for each named option.',
    check(p) {
      return eachVariant(p, (v) =>
        v.missingOptionValues.map((i) =>
          finding(
            'variant.option-value-missing',
            'error',
            `Option${i} ("${p.options.find((o) => o.index === i)?.name}") has no value on line ${v.line}.`,
            { handle: p.handle, line: v.line },
          ),
        ),
      );
    },
  },
  {
    id: 'variant.duplicate-combination',
    description: 'Option combinations must be unique within a product.',
    check(p) {
      const seen = new Map<string, number>();
      const out: Finding[] = [];
      for (const v of p.variants) {
        if (v.missingOptionValues.length) continue;
        const prev = seen.get(v.signature);
        if (prev !== undefined) {
          out.push(
            finding(
              'variant.duplicate-combination',
              'error',
              `Line ${v.line} repeats the option combination of line ${prev} (${v.options.map((o) => `${o.name}: ${o.value}`).join(', ')}).`,
              { handle: p.handle, line: v.line },
            ),
          );
        } else {
          seen.set(v.signature, v.line);
        }
      }
      return out;
    },
  },
  {
    id: 'variant.title-option',
    description: 'A single option named "Title" should use the value "Default Title".',
    check(p) {
      const opt =
        p.options.length === 1 && p.options[0]!.name.toLowerCase() === 'title'
          ? p.options[0]!
          : null;
      if (!opt) return [];
      return p.variants
        .filter((v) => v.options[0] && v.options[0].value !== 'Default Title')
        .map((v) =>
          finding(
            'variant.title-option',
            'warning',
            `Option "Title" has the value "${v.options[0]!.value}". Shopify treats an option named "Title" as "no options"; use "Default Title", or name the option (e.g. "Size").`,
            { handle: p.handle, line: v.line },
          ),
        );
    },
  },
  {
    id: 'variant.option-casing',
    description: 'The same option value should be spelled with the same casing on every row.',
    check(p) {
      const out: Finding[] = [];
      p.options.forEach((opt, pos) => {
        const firstSpelling = new Map<string, string>();
        for (const v of p.variants) {
          const val = v.options[pos]?.value;
          const cell = v.optionCells[pos];
          if (!val || !cell) continue;
          const known = firstSpelling.get(val.toLowerCase());
          if (known === undefined) firstSpelling.set(val.toLowerCase(), val);
          else if (known !== val) {
            out.push(
              finding(
                'variant.option-casing',
                'warning',
                `${opt.name} "${val}" on line ${v.line} is spelled "${known}" elsewhere.`,
                t(p, cell),
                cellFix('variant.option-casing', cell, known),
              ),
            );
          }
        }
      });
      return out;
    },
  },
  {
    id: 'variant.price',
    description: 'Price must be a plain number (no currency, separators or scientific notation).',
    check(p) {
      return eachVariant(p, (v) => {
        const c = v.fields.price;
        if (c.state === 'clear')
          return [finding('variant.price', 'error', '{{CLEAR}} is not allowed in Price.', t(p, c))];
        return moneyFinding('variant.price', p, c);
      });
    },
  },
  {
    id: 'variant.price-blank',
    description:
      'A blank price means "no change" on existing variants, but a new variant would be created at 0.00 (the diff makes that an error).',
    check(p) {
      return p.variants
        .filter((v) => v.fields.price.state === 'blank')
        .map((v) =>
          finding(
            'variant.price-blank',
            'warning',
            `Price is blank on line ${v.line}: no change if the variant exists; a new variant can't be created without a price.`,
            { handle: p.handle, line: v.line, column: v.fields.price.column },
          ),
        );
    },
  },
  {
    id: 'variant.compare-at',
    description: 'Compare-at price must be a plain number and should be above the price.',
    check(p) {
      return eachVariant(p, (v) => {
        const c = v.fields.compareAtPrice;
        const bad = moneyFinding('variant.compare-at', p, c);
        if (bad.length || c.state !== 'value') return bad;
        const price = parseMoney(v.fields.price.value);
        const cmp = parseMoney(c.value);
        if (price.ok && cmp.ok && Number(cmp.value) <= Number(price.value)) {
          return [
            finding(
              'variant.compare-at',
              'warning',
              `Compare-at price ${cmp.value} is not above the price ${price.value}, so no sale is shown.`,
              t(p, c),
            ),
          ];
        }
        return [];
      });
    },
  },
  {
    id: 'variant.cost',
    description: 'Cost per item must be a plain number and should not exceed the price.',
    check(p) {
      return eachVariant(p, (v) => {
        const c = v.fields.costPerItem;
        const bad = moneyFinding('variant.cost', p, c);
        if (bad.length || c.state !== 'value') return bad;
        const price = parseMoney(v.fields.price.value);
        const cost = parseMoney(c.value);
        return price.ok && cost.ok && Number(cost.value) > Number(price.value)
          ? [
              finding(
                'variant.cost',
                'warning',
                `Cost ${cost.value} is above the price ${price.value}.`,
                t(p, c),
              ),
            ]
          : [];
      });
    },
  },
  {
    id: 'variant.barcodes',
    description:
      'Up to 20 barcodes, ";"-separated, optional ean:/upc:/isbn:/gtin: prefix; check digits; Excel damage.',
    check(p) {
      return eachVariant(p, (v) => {
        const c = v.fields.barcodes.state === 'value' ? v.fields.barcodes : v.fields.barcodeLegacy;
        if (c.state !== 'value') return [];
        const r = parseBarcodes(c.value);
        if (!r.ok) return [finding('variant.barcodes', 'error', r.message, t(p, c))];
        return (r.warnings ?? []).map((w) => finding('variant.barcodes', 'warning', w, t(p, c)));
      });
    },
  },
  {
    id: 'variant.charge-tax',
    description: 'Charge tax must be TRUE/FALSE; FALSE on a shipped product is unusual.',
    check(p) {
      return eachVariant(p, (v) => {
        const c = v.fields.chargeTax;
        if (c.state !== 'value') return [];
        const b = parseBool(c.value);
        if (!b.ok)
          return [finding('variant.charge-tax', 'error', `Charge tax: ${b.message}`, t(p, c))];
        const ship =
          v.fields.requiresShipping.state === 'value'
            ? parseBool(v.fields.requiresShipping.value)
            : null;
        return !b.value && ship?.ok && ship.value
          ? [
              finding(
                'variant.charge-tax',
                'warning',
                'Charge tax is FALSE on a product that requires shipping (physical goods are usually taxed).',
                t(p, c),
              ),
            ]
          : [];
      });
    },
  },
  {
    id: 'variant.requires-shipping',
    description:
      'Requires shipping must be TRUE/FALSE; flags digital-looking products that require shipping.',
    check(p) {
      const digital = [p.fields.type, p.fields.title, p.fields.tags].some(
        (c) => c.state === 'value' && DIGITAL_HINT.test(c.value),
      );
      return eachVariant(p, (v) => {
        const c = v.fields.requiresShipping;
        if (c.state !== 'value') return [];
        const b = parseBool(c.value);
        if (!b.ok)
          return [
            finding(
              'variant.requires-shipping',
              'error',
              `Requires shipping: ${b.message}`,
              t(p, c),
            ),
          ];
        return b.value && digital
          ? [
              finding(
                'variant.requires-shipping',
                'warning',
                'This looks like a digital product but "Requires shipping" is TRUE.',
                t(p, c),
              ),
            ]
          : [];
      });
    },
  },
  {
    id: 'variant.inventory',
    description:
      'Tracker is shopify/shipwire/amazon_marketplace_web; quantity is a whole number; quantity only applies to single-location stores.',
    check(p, ctx) {
      return eachVariant(p, (v) => {
        const out: Finding[] = [];
        const tracker = v.fields.inventoryTracker;
        const qty = v.fields.inventoryQuantity;
        if (tracker.state === 'value') {
          const r = parseEnum(tracker.value, INVENTORY_TRACKERS, 'Inventory tracker');
          if (!r.ok) out.push(finding('variant.inventory', 'error', r.message, t(p, tracker)));
          if (qty.state === 'blank')
            out.push(
              finding(
                'variant.inventory',
                'warning',
                'Inventory tracker is set but Inventory quantity is blank.',
                t(p, qty.column ? qty : tracker),
              ),
            );
        }
        if (qty.state === 'value') {
          const n = parseInteger(qty.value, 'Inventory quantity');
          if (!n.ok)
            out.push(
              finding(
                'variant.inventory',
                'error',
                n.message,
                t(p, qty),
                n.suggestion ? cellFix('variant.inventory', qty, n.suggestion) : undefined,
              ),
            );
          else if (n.value < 0)
            out.push(
              finding(
                'variant.inventory',
                'warning',
                `Inventory quantity is negative (${n.value}).`,
                t(p, qty),
              ),
            );
          if (!inventoryOn(ctx.settings)) {
            out.push(
              finding(
                'variant.inventory',
                'info',
                'Inventory quantity is not used: inventory is off for this run (choose Set or Adjust and a location to use it).',
                t(p, qty),
              ),
            );
          }
        }
        return out;
      });
    },
  },
  {
    id: 'variant.continue-selling',
    description: 'Continue selling when out of stock must be deny or continue.',
    check(p) {
      return eachVariant(p, (v) => {
        const c = v.fields.continueSelling;
        if (c.state !== 'value') return [];
        const r = parseInventoryPolicy(c.value);
        return r.ok
          ? []
          : [
              finding(
                'variant.continue-selling',
                'error',
                `Continue selling: ${r.message}`,
                t(p, c),
              ),
            ];
      });
    },
  },
  {
    id: 'variant.weight',
    description: 'Weight is whole grams without a unit; display unit is g, kg, lb or oz.',
    check(p) {
      return eachVariant(p, (v) => {
        const out: Finding[] = [];
        const w = v.fields.weightGrams;
        if (w.state === 'value') {
          const r = parseGrams(w.value);
          if (!r.ok)
            out.push(
              finding(
                'variant.weight',
                'error',
                r.message,
                t(p, w),
                r.suggestion ? cellFix('variant.weight', w, r.suggestion) : undefined,
              ),
            );
        }
        const u = v.fields.weightUnit;
        if (u.state === 'value') {
          const r = parseEnum(u.value, WEIGHT_UNITS, 'Weight unit');
          if (!r.ok) out.push(finding('variant.weight', 'error', r.message, t(p, u)));
        }
        return out;
      });
    },
  },
  {
    id: 'variant.packed-dimensions',
    description: 'Packed length, width, height and unit: all four or none; unit cm or in.',
    check(p) {
      return eachVariant(p, (v) => {
        const cells = [
          v.fields.packedLength,
          v.fields.packedWidth,
          v.fields.packedHeight,
          v.fields.packedUnit,
        ];
        const filled = cells.filter((c) => c.state === 'value');
        if (filled.length === 0) return [];
        if (filled.length < 4) {
          return [
            finding(
              'variant.packed-dimensions',
              'error',
              'Fill in all four packed product columns (length, width, height, unit) or leave all four blank.',
              { handle: p.handle, line: v.line },
            ),
          ];
        }
        const out: Finding[] = [];
        for (const c of cells.slice(0, 3))
          if (!/^\d+(\.\d+)?$/.test(c.value))
            out.push(
              finding(
                'variant.packed-dimensions',
                'error',
                `${c.column} "${c.value}" is not a number.`,
                t(p, c),
              ),
            );
        const unit = parseEnum(
          v.fields.packedUnit.value,
          DIMENSION_UNITS,
          'Packed product dimension unit',
        );
        if (!unit.ok)
          out.push(
            finding('variant.packed-dimensions', 'error', unit.message, t(p, v.fields.packedUnit)),
          );
        return out;
      });
    },
  },
  {
    id: 'variant.fulfillment-service',
    description:
      'Custom fulfillment services are written in lower case with dashes and need a SKU.',
    check(p) {
      const custom = new Map<string, Cell>();
      const out = eachVariant(p, (v) => {
        const c = v.fields.fulfillmentService;
        if (c.state !== 'value' || c.value === 'manual') return [];
        if (!custom.has(c.value)) custom.set(c.value, c);
        const found: Finding[] = [];
        const slug = slugify(c.value);
        if (slug !== c.value)
          found.push(
            finding(
              'variant.fulfillment-service',
              'warning',
              `Fulfillment service "${c.value}" should be lower case with dashes.`,
              t(p, c),
              cellFix('variant.fulfillment-service', c, slug),
            ),
          );
        if (v.fields.sku.state !== 'value')
          found.push(
            finding(
              'variant.fulfillment-service',
              'error',
              `A custom fulfillment service ("${c.value}") needs a SKU.`,
              t(p, c),
            ),
          );
        return found;
      });
      for (const [name, c] of custom) {
        out.push(
          finding(
            'variant.fulfillment-service',
            'info',
            `Fulfillment service "${name}" must already exist in the store (checked in Phase 2).`,
            t(p, c),
          ),
        );
      }
      return out;
    },
  },
  {
    id: 'variant.tax-code',
    description:
      'Tax code on only some variants is passed through as-is (behaviour to verify on a dev store).',
    check(p) {
      const withCode = p.variants.filter((v) => v.fields.taxCode.state === 'value');
      if (!withCode.length || withCode.length === p.variants.length) return [];
      return [
        finding(
          'variant.tax-code',
          'info',
          `Tax code is set on ${withCode.length} of ${p.variants.length} variants (lines ${withCode.map((v) => v.line).join(', ')}); the others are left unchanged.`,
          { handle: p.handle, line: withCode[0]!.line },
        ),
      ];
    },
  },
  {
    id: 'variant.unit-price',
    description: 'Unit price columns come in pairs (measure + unit); they are written in Phase 2.',
    check(p) {
      return eachVariant(p, (v) => {
        const pairs = [
          [v.fields.unitPriceTotalMeasure, v.fields.unitPriceTotalMeasureUnit],
          [v.fields.unitPriceBaseMeasure, v.fields.unitPriceBaseMeasureUnit],
        ] as const;
        return pairs
          .filter(([a, b]) => (a.state === 'value') !== (b.state === 'value'))
          .map(([a, b]) =>
            finding(
              'variant.unit-price',
              'warning',
              `"${a.column || b.column}" needs both a measure and a unit.`,
              { handle: p.handle, line: v.line },
            ),
          );
      });
    },
  },
];
