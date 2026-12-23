// `npm run compare:import -- <Store Scan's Shopify CSV> <Shopify's export after importing it>`
// (docs/qa/m2-acceptance.md). Reads both files and prints what differs; writes and sends nothing.
import { readFileSync } from 'node:fs';
import { compareImport } from './import-compare.ts';

const say = (line: string): void => void process.stdout.write(`${line}\n`);
const [ours, theirs] = process.argv.slice(2);
if (ours === undefined || theirs === undefined) {
  console.error('Usage: npm run compare:import -- <store-scan.csv> <products_export.csv>');
  process.exitCode = 2;
} else {
  try {
    const { products, required, other } = compareImport(
      readFileSync(ours, 'utf8'),
      readFileSync(theirs, 'utf8'),
    );
    say(`compare:import — ${products} products in Store Scan’s file`);
    say(
      required.length === 0
        ? '  PASS: handles, titles, options, variants, prices and pictures are the same.'
        : `  FAIL: ${required.length} differences in what must be the same:`,
    );
    for (const line of required) say(`  ✗ ${line}`);
    say(other.length === 0 ? '  Everything else: the same.' : `  Also different: ${other.length}`);
    for (const line of other) say(`  - ${line}`);
    if (required.length > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`compare:import couldn’t read the files: ${(error as Error).message}`);
    process.exitCode = 2;
  }
}
