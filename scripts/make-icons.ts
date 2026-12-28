// Makes the extension's icons from their drawings (docs/DESIGN.md §14.1): `npm run icons`, by hand,
// after a drawing in scripts/icon/ changes. The PNGs are kept in the project, so a build needs no
// browser. Chromium draws them because it is already here for the tests.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

// The Web Store wants the largest one drawn 96 pixels wide, with 16 clear pixels on every side
// (https://developer.chrome.com/docs/webstore/images, read 2026-12-28).
const DRAWINGS = [
  { size: 16, margin: 0, drawing: 'icon-16.svg' },
  { size: 32, margin: 0, drawing: 'icon.svg' },
  { size: 48, margin: 0, drawing: 'icon.svg' },
  { size: 128, margin: 16, drawing: 'icon.svg' },
];

mkdirSync('public/icons', { recursive: true });
const browser = await chromium.launch({ channel: 'chromium' });
try {
  for (const { size, margin, drawing } of DRAWINGS) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const svg = readFileSync(`scripts/icon/${drawing}`, 'utf8');
    await page.setContent(
      `<style>body{margin:${margin}px}svg{display:block;width:100%}</style>${svg}`,
    );
    writeFileSync(`public/icons/${size}.png`, await page.screenshot({ omitBackground: true }));
    await page.close();
    process.stdout.write(`public/icons/${size}.png from scripts/icon/${drawing}\n`);
  }
} finally {
  await browser.close();
}
