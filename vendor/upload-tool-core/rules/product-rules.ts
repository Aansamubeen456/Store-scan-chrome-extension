import { finding, type Finding } from '../findings';
import type { Cell, ProductDraft } from '../model/types';
import { parseBool, parseStatus, parseTags } from '../normalize/values';
import { cellFix, type ProductRule } from './context';

const t = (p: ProductDraft, c: Cell) => ({
  handle: p.handle,
  line: c.line || p.line,
  column: c.column || undefined,
});

/** Fields where {{CLEAR}} makes no sense. */
const NOT_CLEARABLE = ['title', 'status', 'published', 'giftCard', 'productCategory'] as const;

const PLACEHOLDER_SEO = [
  /our awesome/i,
  /a great description of your products?/i,
  /in 320 characters or less/i,
  /lorem ipsum/i,
  /^(seo )?(title|description)$/i,
  /\b(todo|tbd|placeholder)\b/i,
];

const VOID_TAGS = new Set([
  'br',
  'hr',
  'img',
  'input',
  'meta',
  'link',
  'source',
  'wbr',
  'area',
  'col',
  'embed',
  'param',
  'track',
]);

/** Unclosed or mismatched HTML tags (simple stack check; not a full parser). */
export function htmlProblems(html: string): string[] {
  const stack: string[] = [];
  const problems: string[] = [];
  for (const m of html.matchAll(/<\s*(\/)?\s*([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/)?\s*>/g)) {
    const [, closing, rawName, selfClosing] = m;
    const name = rawName!.toLowerCase();
    if (VOID_TAGS.has(name) || selfClosing) continue;
    if (!closing) {
      stack.push(name);
    } else if (stack.at(-1) === name) {
      stack.pop();
    } else if (stack.includes(name)) {
      while (stack.length && stack.at(-1) !== name) problems.push(`<${stack.pop()}> is not closed`);
      stack.pop();
    } else {
      problems.push(`</${name}> has no opening tag`);
    }
  }
  for (const open of stack.reverse()) problems.push(`<${open}> is not closed`);
  return problems;
}

export const productRules: ProductRule[] = [
  {
    id: 'product.clear-not-allowed',
    description:
      '{{CLEAR}} is not allowed on Title, Status, Published, Gift card or Product category.',
    check(p) {
      return NOT_CLEARABLE.filter((k) => p.fields[k].state === 'clear').map((k) =>
        finding(
          'product.clear-not-allowed',
          'error',
          `{{CLEAR}} is not allowed in "${p.fields[k].column}".`,
          t(p, p.fields[k]),
        ),
      );
    },
  },
  {
    id: 'product.status',
    description: 'Status must be active, draft or archived; casing is normalized.',
    check(p) {
      const c = p.fields.status;
      if (c.state !== 'value') return [];
      const parsed = parseStatus(c.value);
      // Casing differences ("Active") are summarized once per column by file.normalized-values.
      return parsed.ok ? [] : [finding('product.status', 'error', parsed.message, t(p, c))];
    },
  },
  {
    id: 'product.published',
    description:
      'Published must be TRUE/FALSE; flags Published FALSE on an active product and Published TRUE on a draft.',
    check(p) {
      const c = p.fields.published;
      if (c.state !== 'value') return [];
      const pub = parseBool(c.value);
      if (!pub.ok)
        return [finding('product.published', 'error', `Published: ${pub.message}`, t(p, c))];
      const status = p.fields.status.state === 'value' ? parseStatus(p.fields.status.value) : null;
      if (status?.ok && status.value === 'ACTIVE' && !pub.value) {
        return [
          finding(
            'product.published',
            'warning',
            'Status is active but "Published on online store" is FALSE, so the product will not show in the online store.',
            t(p, c),
          ),
        ];
      }
      if (status?.ok && status.value !== 'ACTIVE' && pub.value) {
        return [
          finding(
            'product.published',
            'warning',
            `Published is TRUE but Status is ${status.value.toLowerCase()}; the product won't be visible until it is active.`,
            t(p, c),
          ),
        ];
      }
      return [];
    },
  },
  {
    id: 'product.tags',
    description: 'At most 250 tags of up to 255 characters; flags accents and symbols.',
    check(p) {
      const c = p.fields.tags;
      if (c.state !== 'value') return [];
      const tags = parseTags(c.value);
      const out: Finding[] = [];
      if (tags.length > 250)
        out.push(
          finding(
            'product.tags',
            'error',
            `${tags.length} tags; Shopify allows at most 250 per product.`,
            t(p, c),
          ),
        );
      const long = tags.filter((x) => x.length > 255);
      if (long.length)
        out.push(
          finding(
            'product.tags',
            'error',
            `Tag(s) over 255 characters: ${long.map((x) => `"${x.slice(0, 30)}…"`).join(', ')}.`,
            t(p, c),
          ),
        );
      const odd = tags.filter((x) => /[^A-Za-z0-9 _:\-./&']/.test(x));
      if (odd.length)
        out.push(
          finding(
            'product.tags',
            'warning',
            `Tag(s) with accents or symbols (may not filter well): ${odd.map((x) => `"${x}"`).join(', ')}.`,
            t(p, c),
          ),
        );
      return out;
    },
  },
  {
    id: 'product.seo',
    description:
      'SEO title up to 70 characters, SEO description up to 320; flags placeholder text.',
    check(p) {
      const out: Finding[] = [];
      const limits = [
        ['seoTitle', 70],
        ['seoDescription', 320],
      ] as const;
      for (const [key, max] of limits) {
        const c = p.fields[key];
        if (c.state !== 'value') continue;
        if (c.value.length > max)
          out.push(
            finding(
              'product.seo',
              'warning',
              `"${c.column}" is ${c.value.length} characters; Shopify allows ${max}.`,
              t(p, c),
            ),
          );
        if (PLACEHOLDER_SEO.some((re) => re.test(c.value)))
          out.push(
            finding(
              'product.seo',
              'warning',
              `"${c.column}" looks like placeholder text: "${c.value.slice(0, 60)}".`,
              t(p, c),
            ),
          );
      }
      return out;
    },
  },
  {
    id: 'product.description-html',
    description: 'Description HTML should have balanced tags.',
    check(p) {
      const c = p.fields.description;
      if (c.state !== 'value' || !/[<>]/.test(c.value)) return [];
      const problems = htmlProblems(c.value);
      return problems.length
        ? [
            finding(
              'product.description-html',
              'warning',
              `Description HTML: ${problems.slice(0, 3).join('; ')}${problems.length > 3 ? '…' : ''}.`,
              t(p, c),
            ),
          ]
        : [];
    },
  },
  {
    id: 'product.gift-card',
    description: 'Gift card products are not created or changed by this tool.',
    check(p) {
      const c = p.fields.giftCard;
      if (c.state !== 'value') return [];
      const v = parseBool(c.value);
      if (!v.ok) return [finding('product.gift-card', 'error', `Gift card: ${v.message}`, t(p, c))];
      return v.value
        ? [
            finding(
              'product.gift-card',
              'error',
              "Gift card products can't be created from a product CSV.",
              t(p, c),
            ),
          ]
        : [];
    },
  },
  {
    id: 'product.category',
    description:
      "Product category must be a full taxonomy breadcrumb or category ID that exists in Shopify's taxonomy.",
    check(p, ctx) {
      const c = p.fields.productCategory;
      if (c.state !== 'value') return [];
      const looksRight =
        /\s>\s/.test(c.value) ||
        /^[a-z]{2,3}(-\d+)*$/.test(c.value) ||
        /^gid:\/\/shopify\/TaxonomyCategory\//.test(c.value);
      if (!ctx.facts.categories) {
        return looksRight
          ? []
          : [
              finding(
                'product.category',
                'warning',
                `Product category "${c.value}" should be a full breadcrumb ("A > B > C") or a category ID.`,
                t(p, c),
              ),
            ];
      }
      const match = ctx.facts.categories.get(c.value);
      if (match) return [];
      const suggestion = ctx.facts.categorySuggestions?.get(c.value);
      return [
        finding(
          'product.category',
          'error',
          `Product category "${c.value}" is not in Shopify's taxonomy.${suggestion ? ` Closest: "${suggestion.fullName}".` : ''}`,
          t(p, c),
          suggestion ? cellFix('product.category', c, suggestion.fullName) : undefined,
        ),
      ];
    },
  },
  {
    id: 'product.google-category-mismatch',
    description: 'Google product category should agree with the Shopify product category.',
    check(p) {
      const shop = p.fields.productCategory;
      const google = p.fields.googleProductCategory;
      if (
        shop.state !== 'value' ||
        google.state !== 'value' ||
        !shop.value.includes('>') ||
        !google.value.includes('>')
      )
        return [];
      const top = (s: string) => s.split('>')[0]!.trim().toLowerCase();
      return top(shop.value) !== top(google.value)
        ? [
            finding(
              'product.google-category-mismatch',
              'warning',
              `Google product category "${google.value}" contradicts the product category "${shop.value}".`,
              t(p, google),
            ),
          ]
        : [];
    },
  },
  {
    id: 'product.collection',
    description: 'Collection name up to 255 characters (one collection per product).',
    check(p) {
      const c = p.fields.collection;
      if (c.state !== 'value') return [];
      if (c.value.length > 255)
        return [
          finding(
            'product.collection',
            'error',
            `Collection name is ${c.value.length} characters; the limit is 255.`,
            t(p, c),
          ),
        ];
      return [];
    },
  },
  {
    id: 'product.non-contiguous',
    description: 'Rows for one handle are spread through the file (allowed; grouped by handle).',
    check(p) {
      return p.contiguous
        ? []
        : [
            finding(
              'product.non-contiguous',
              'info',
              `Rows for "${p.handle}" are not together (lines ${p.lines.join(', ')}); they were grouped by handle.`,
              { handle: p.handle, line: p.lines[0] },
            ),
          ];
    },
  },
];
