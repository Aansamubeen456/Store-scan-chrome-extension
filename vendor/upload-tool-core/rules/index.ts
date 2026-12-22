import type { Finding } from '../findings';
import type { ProductDraft } from '../model/types';
import type { FileRule, ProductRule, RuleContext } from './context';
import { fileRules } from './file-rules';
import { imageRules } from './image-rules';
import { productRules } from './product-rules';
import { variantRules } from './variant-rules';

export * from './context';

export const PRODUCT_RULES: readonly ProductRule[] = [
  ...productRules,
  ...variantRules,
  ...imageRules,
];
export const FILE_RULES: readonly FileRule[] = fileRules;

/** Runs every product and file rule. A rule that throws reports itself instead of crashing the run. */
export function runRules(products: readonly ProductDraft[], ctx: RuleContext): Finding[] {
  const out: Finding[] = [];
  for (const p of products) {
    for (const rule of PRODUCT_RULES) {
      try {
        out.push(...rule.check(p, ctx));
      } catch (err) {
        out.push({
          ruleId: rule.id,
          severity: 'error',
          message: `Rule failed: ${err instanceof Error ? err.message : String(err)}`,
          target: { handle: p.handle, line: p.line },
        });
      }
    }
  }
  for (const rule of FILE_RULES) {
    try {
      out.push(...rule.check(products, ctx));
    } catch (err) {
      out.push({
        ruleId: rule.id,
        severity: 'error',
        message: `Rule failed: ${err instanceof Error ? err.message : String(err)}`,
        target: {},
      });
    }
  }
  return out;
}
