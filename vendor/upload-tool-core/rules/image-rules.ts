import { finding, type Finding } from '../findings';
import type { ImageDraft, ProductDraft } from '../model/types';
import { cellFix, type ProductRule } from './context';

export const MAX_IMAGES = 250;

const target = (p: ProductDraft, img: ImageDraft) => ({
  handle: p.handle,
  line: img.line,
  column: img.column,
});

/** Static URL checks (no network). Live reachability checks come in Phase 2. */
export function imageUrlProblems(
  raw: string,
): Array<{ severity: 'error' | 'warning'; message: string; suggestion?: string }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return [{ severity: 'error', message: `"${raw}" is not a valid URL.` }];
  }
  const out: Array<{ severity: 'error' | 'warning'; message: string; suggestion?: string }> = [];
  const host = url.hostname.toLowerCase();

  if (url.protocol === 'http:') {
    out.push({
      severity: 'error',
      message: 'Image URLs must use https://.',
      suggestion: raw.replace(/^http:/i, 'https:'),
    });
  } else if (url.protocol !== 'https:') {
    out.push({ severity: 'error', message: `Image URLs must use https:// (got ${url.protocol}).` });
  }
  if (url.username || url.password)
    out.push({ severity: 'error', message: 'Image URLs must not be password-protected.' });

  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const id = /\/d\/([^/]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
    out.push({
      severity: 'error',
      message:
        'This is a Google Drive share page, not a direct image link (and only works if shared publicly).',
      ...(id ? { suggestion: `https://drive.google.com/uc?export=download&id=${id}` } : {}),
    });
  }
  if (host.endsWith('dropbox.com') && url.searchParams.get('raw') !== '1') {
    const fixed = new URL(raw);
    fixed.searchParams.delete('dl');
    fixed.searchParams.set('raw', '1');
    out.push({
      severity: 'error',
      message: 'This is a Dropbox share page, not a direct image link.',
      suggestion: fixed.toString(),
    });
  }
  if (/(^|\.)(onedrive\.live\.com|1drv\.ms|sharepoint\.com)$/.test(host)) {
    out.push({
      severity: 'error',
      message: 'OneDrive/SharePoint share links are not direct image links.',
    });
  }

  const params = [...url.searchParams.keys()].map((k) => k.toLowerCase());
  if (
    params.some((k) =>
      [
        'x-amz-expires',
        'x-amz-signature',
        'x-goog-expires',
        'x-goog-signature',
        'expires',
        'signature',
        'se',
        'sig',
        'token',
      ].includes(k),
    )
  ) {
    out.push({
      severity: 'warning',
      message:
        'This looks like a signed or expiring URL; it may stop working before Shopify downloads it.',
    });
  }
  const file = decodeURIComponent(url.pathname.split('/').pop() ?? '');
  if (/_(thumb|small|medium)(\.|$)/i.test(file)) {
    out.push({
      severity: 'warning',
      message: `File name "${file}" contains _thumb/_small/_medium; Shopify may treat it as a resized copy. Rename the file.`,
    });
  }
  if (file && !/\.(jpe?g|png|gif|webp|heic|avif|svg)$/i.test(file) && !url.search) {
    out.push({
      severity: 'warning',
      message: `"${file}" has no image file extension; check that the URL returns an image.`,
    });
  }
  return out;
}

export const imageRules: ProductRule[] = [
  {
    id: 'image.url',
    description:
      'Image URLs must be public https links to the image itself (no share pages, no expiring links).',
    check(p) {
      return p.images.flatMap((img) =>
        imageUrlProblems(img.url).map((pr) =>
          finding(
            'image.url',
            pr.severity,
            pr.message,
            target(p, img),
            pr.suggestion
              ? cellFix(
                  'image.url',
                  {
                    state: 'value',
                    raw: img.url,
                    value: img.url,
                    line: img.line,
                    column: img.column,
                  },
                  pr.suggestion,
                )
              : undefined,
          ),
        ),
      );
    },
  },
  {
    id: 'image.count',
    description: `At most ${MAX_IMAGES} images per product.`,
    check(p) {
      const unique = new Set(p.images.map((i) => i.url));
      return unique.size > MAX_IMAGES
        ? [
            finding(
              'image.count',
              'error',
              `${unique.size} images; Shopify allows ${MAX_IMAGES} per product.`,
              { handle: p.handle, line: p.line },
            ),
          ]
        : [];
    },
  },
  {
    id: 'image.position',
    description: 'Image positions are whole numbers without gaps or duplicates.',
    check(p) {
      const withPos = p.images.filter(
        (i) => i.source === 'product' && i.position?.state === 'value',
      );
      if (!withPos.length) return [];
      const out: Finding[] = [];
      const nums = withPos.map((i) => ({ img: i, n: Number(i.position!.value) }));
      for (const { img, n } of nums) {
        if (!Number.isInteger(n) || n < 1)
          out.push(
            finding(
              'image.position',
              'error',
              `Image position "${img.position!.value}" must be a whole number from 1.`,
              target(p, img),
            ),
          );
      }
      if (out.length) return out;
      const sorted = [...nums].sort((a, b) => a.n - b.n);
      const dupes = sorted.filter((x, i) => i > 0 && sorted[i - 1]!.n === x.n);
      const gaps = sorted.some((x, i) => x.n !== i + 1);
      if (dupes.length || gaps) {
        out.push(
          finding(
            'image.position',
            'warning',
            `Image positions ${sorted.map((x) => x.n).join(', ')} have ${dupes.length ? 'duplicates' : 'gaps'}; they can be renumbered 1–${sorted.length} in this order.`,
            { handle: p.handle, line: sorted[0]!.img.line },
            {
              id: `image.position:${p.handle}`,
              label: `Renumber 1–${sorted.length}`,
              patches: sorted.map((x, i) => ({
                kind: 'cell' as const,
                line: x.img.line,
                column: x.img.position!.column,
                from: x.img.position!.raw,
                to: String(i + 1),
              })),
            },
          ),
        );
      }
      return out;
    },
  },
  {
    id: 'image.alt',
    description: 'Alt text up to 512 characters (125 or fewer recommended).',
    check(p) {
      return p.images.flatMap((img) => {
        const a = img.alt;
        if (!a || a.state !== 'value') return [];
        if (a.value.length > 512)
          return [
            finding(
              'image.alt',
              'error',
              `Alt text is ${a.value.length} characters; the limit is 512.`,
              target(p, img),
            ),
          ];
        if (a.value.length > 125)
          return [
            finding(
              'image.alt',
              'info',
              `Alt text is ${a.value.length} characters; 125 or fewer is recommended.`,
              target(p, img),
            ),
          ];
        return [];
      });
    },
  },
  {
    id: 'image.duplicate-in-product',
    description: 'The same image URL listed twice for one product is uploaded once.',
    check(p) {
      const seen = new Map<string, number>();
      const out: Finding[] = [];
      for (const img of p.images) {
        if (img.source !== 'product') continue;
        const prev = seen.get(img.url);
        if (prev !== undefined)
          out.push(
            finding(
              'image.duplicate-in-product',
              'info',
              `Image on line ${img.line} repeats line ${prev}; it is uploaded once.`,
              target(p, img),
            ),
          );
        else seen.set(img.url, img.line);
      }
      return out;
    },
  },
];
