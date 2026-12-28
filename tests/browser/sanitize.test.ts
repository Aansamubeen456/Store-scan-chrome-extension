// A description formatted (SRS F7 "Formatted"; docs/DESIGN.md §11.3; D6), cleaned by the real
// DOMPurify in a real document. Descriptions are made up.
import { describe, expect, it } from 'vitest';
import {
  cleanDescription,
  describedDocument,
  FRAME_POLICY,
  showInFrame,
} from '../../src/panel/dom/sanitize';

const STORE = 'https://shop.example';
const LABELS = {
  externalBlocked: 'external image blocked',
  storeImageUnavailable: 'image not available',
  storeImageReading: 'reading the image…',
};

const parse = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');

describe('a description, formatted (SRS F7, DESIGN §11.3)', () => {
  it('[D6] keeps the markup that shows text; no script, handler, form, frame or link survives', () => {
    const { html } = cleanDescription(
      '<h2 onclick="x()">Fabric</h2><p style="color: red">Lawn <b>soft</b></p>' +
        '<script>window.ran = 1</script><iframe src="https://x.example"></iframe>' +
        '<form action="https://x.example"><input name="q"><button>Go</button></form>' +
        '<a href="https://x.example/buy" target="_blank" ping="https://x.example/p">Buy now</a>' +
        '<a href="javascript:alert(1)">js</a><svg><image href="https://x.example/s.png"/></svg>' +
        '<video src="https://x.example/v.mp4" poster="https://x.example/p.jpg"></video>' +
        '<table background="https://x.example/bg.gif"><tr><td>Size</td></tr></table>',
      STORE,
    );
    const doc = parse(html);
    expect(doc.querySelector('h2')?.textContent).toBe('Fabric');
    expect(doc.querySelector('h2')?.hasAttribute('onclick')).toBe(false);
    expect(doc.querySelector('p')?.getAttribute('style')).toBe('color: red');
    for (const gone of ['script', 'iframe', 'form', 'input', 'button', 'svg', 'video']) {
      expect(doc.querySelector(gone), gone).toBeNull();
    }
    expect([...doc.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Buy now', 'js']);
    expect(doc.querySelector('[href], [target], [ping], [background], [poster]')).toBeNull();
    expect((window as unknown as { ran?: number }).ran).toBeUndefined();
  });

  it('[D6] an inline style that could load something is dropped', () => {
    const { html } = cleanDescription(
      '<p style="background: url(https://x.example/a.gif)">a</p>' +
        '<p style="background-image: image-set(\'https://x.example/b.gif\' 1x)">b</p>' +
        '<p style="background: \\75 rl(https://x.example/c.gif)">c</p>' +
        '<style>p { background: url(https://x.example/d.gif) }</style><p style="font-weight: bold">d</p>',
      STORE,
    );
    const styles = [...parse(html).querySelectorAll('p')].map((p) => p.getAttribute('style'));
    expect(styles).toEqual([null, null, null, 'font-weight: bold']);
    expect(html).not.toContain('<style');
  });

  it('[D6] images: Shopify’s CDN kept without cookies, the store’s read by the panel, others blocked', () => {
    const clean = cleanDescription(
      '<img src="//cdn.shopify.com/s/files/1/a.jpg" srcset="https://x.example/big.jpg 2x" alt="A">' +
        '<img src="/cdn/shop/files/b.png" alt="B">' +
        '<img src="https://tracker.example/pixel.gif" alt="">' +
        '<img src="data:image/png;base64,AAAA">' +
        '<img src="https://shop.example.evil.example/c.png">' +
        // The store's own `data-` attributes can't pose as ours.
        '<img data-store-image="0" src="https://tracker.example/2.gif">',
      STORE,
    );
    expect(clean.storeImages).toEqual(['https://shop.example/cdn/shop/files/b.png']);
    expect(clean.blocked).toBe(4);
    const doc = parse(clean.html);
    const cdn = doc.querySelector('img[src^="https://cdn.shopify.com"]');
    expect(cdn?.getAttribute('crossorigin')).toBe('anonymous');
    expect(cdn?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(cdn?.hasAttribute('srcset')).toBe(false);
    expect(doc.querySelectorAll('img[data-store-image]')).toHaveLength(1);
    expect(doc.querySelectorAll('img[data-blocked]')).toHaveLength(4);
  });

  it('[D6] the frame’s document: its policy first, store images inline, labels for the rest', () => {
    const clean = cleanDescription(
      '<img src="/cdn/shop/a.png" alt="A"><img src="/cdn/shop/b.png"><img src="https://tracker.example/p.gif" alt="Pixel">',
      STORE,
    );
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const shown = parse(describedDocument(clean, [png, null], LABELS).html);
    const meta = shown.head.firstElementChild;
    expect(meta?.getAttribute('http-equiv')).toBe('Content-Security-Policy');
    expect(meta?.getAttribute('content')).toBe(FRAME_POLICY);
    expect(FRAME_POLICY).toBe(
      "default-src 'none'; img-src https://cdn.shopify.com data:; style-src 'unsafe-inline'",
    );
    expect([...shown.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([png]);
    expect(
      [...shown.querySelectorAll('.store-scan-label')].map((label) => label.textContent),
    ).toEqual(['image not available', 'external image blocked: Pixel']);
    // Still being read: a label for now. Anything not a `data:` image is never put in.
    const reading = parse(
      describedDocument(clean, [undefined, 'javascript:alert(1)'], LABELS).html,
    );
    expect(reading.querySelectorAll('img')).toHaveLength(0);
    expect(reading.body.textContent).toContain('reading the image…');
  });

  it('[D6] a frame with no origin can’t show a blob: address the page made, but shows a data: one', async () => {
    // Why the store's images go into the frame as `data:` addresses (DESIGN §11.3, V279). The frame
    // may run only its own report; its origin stays opaque, as with `sandbox=""`.
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
    const blob = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    const report = new Promise<unknown>((resolve) => {
      const heard = (event: MessageEvent): void => {
        if (event.source !== frame.contentWindow) return;
        removeEventListener('message', heard);
        resolve(event.data);
      };
      addEventListener('message', heard);
    });
    // eslint-disable-next-line no-restricted-syntax -- a probe frame of our own markup, not store HTML.
    frame.srcdoc = `<img id="blob" src="${blob}"><img id="data" src="data:image/png;base64,${png}">
      <script>
        const width = (id) => new Promise((done) => {
          const img = document.getElementById(id);
          if (img.complete) return done(img.naturalWidth);
          img.onload = () => done(img.naturalWidth);
          img.onerror = () => done(0);
        });
        Promise.all([width('blob'), width('data')]).then(([blob, data]) =>
          parent.postMessage({ blob, data }, '*'));
      </script>`;
    document.body.append(frame);
    try {
      expect(await report).toEqual({ blob: 0, data: 1 });
    } finally {
      frame.remove();
      URL.revokeObjectURL(blob);
    }
  });

  it('[F14] the frame is light or dark as the user chose, or as the computer says', () => {
    const clean = cleanDescription('<p>Hi</p>', STORE);
    const styleOf = (...colours: ['dark'] | []): string | null =>
      parse(describedDocument(clean, [], LABELS, ...colours).html).querySelector('style')
        ?.textContent ?? null;
    expect(styleOf()).toContain('color-scheme: light dark;');
    expect(styleOf('dark')).toContain('color-scheme: dark;');
  });

  it('[D6] only a frame with no sandbox permissions is given the document', () => {
    const doc = describedDocument(cleanDescription('<p>Hi</p>', STORE), [], LABELS);
    const open = document.createElement('iframe');
    open.setAttribute('sandbox', 'allow-scripts');
    expect(() => showInFrame(open, doc)).toThrow();
    const closed = document.createElement('iframe');
    closed.setAttribute('sandbox', '');
    showInFrame(closed, doc);
    expect(closed.srcdoc).toContain('<p>Hi</p>');
  });
});
