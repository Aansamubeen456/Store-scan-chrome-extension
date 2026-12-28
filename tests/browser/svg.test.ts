// SVG drawings made safe and drawn as pictures (SRS F10 "SVG safety", F11 "SVG → PNG"; docs/DESIGN.md
// §9.5, §11.3; D6, D24).
import { describe, expect, it } from 'vitest';
import { drawnSize, type CleanedSvg } from '../../src/app/drawings';
import { imageSize } from '../../src/core/images/size';
import { imageTypeOf } from '../../src/core/images/type';
import { cleanSvg, drawingSize, drawSvg } from '../../src/panel/dom/svg';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const svg = (inside: string, more = 'viewBox="0 0 10 20"'): string =>
  `<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" ${more}>${inside}</svg>`;

function clean(text: string, icon?: string): Extract<CleanedSvg, { kind: 'clean' }> {
  const cleaned = cleanSvg(text, icon);
  if (cleaned.kind !== 'clean') throw new Error(`refused: ${cleaned.reason}`);
  return cleaned;
}

describe('[F10] [D6] nothing in a saved drawing can run or reach out', () => {
  it.each([
    ['a script', '<script>alert(1)</script>'],
    ['a script by address', '<script href="https://x.test/a.js"/>'],
    ['an event', '<rect width="1" height="1" onclick="alert(1)"/>'],
    ['an event in capitals', '<rect width="1" height="1" onClick="alert(1)"/>'],
    ['a script link', '<a href="javascript:alert(1)"><rect/></a>'],
    ['a script link, written oddly', '<a xlink:href=" java&#x9;script:alert(1)"><rect/></a>'],
    ['an outside link', '<a href="https://x.test/"><rect/></a>'],
    ['an outside picture', '<image href="https://x.test/t.png"/>'],
    ['an outside picture, the old way', '<image xlink:href="//x.test/t.png"/>'],
    ['another drawing inside', '<image href="data:image/svg+xml;base64,PHN2Zz4="/>'],
    ['an outside icon', '<use href="https://x.test/i.svg#a"/>'],
    ['a page inside', '<foreignObject><iframe src="https://x.test/"/></foreignObject>'],
    ['an outside style', '<style>@import "https://x.test/a.css";</style>'],
    ['an outside fill in a style', '<style>rect{fill:url(https://x.test/a.svg#p)}</style>'],
    [
      'an outside fill, hidden by escapes',
      '<style>rect{fill:\\75rl(https://x.test/a.svg#p)}</style>',
    ],
    ['an outside font', '<style>@font-face{font-family:a;src:url(https://x.test/a)}</style>'],
    ['an outside fill', '<rect fill="url(https://x.test/a.svg#p)"/>'],
    ['an outside style on an element', '<rect style="fill:url(//x.test/a.svg#p)"/>'],
    ['a link put back later', '<set attributeName="href" to="javascript:alert(1)"/>'],
    ['an event put back later', '<animate attributeName="onclick" values="alert(1)"/>'],
  ])('%s', (_what, bad) => {
    const { text } = clean(svg(`${bad}<circle r="4"/>`));
    expect(text).toContain('<circle r="4"');
    expect(text).not.toMatch(/script|alert|x\.test|\son\w+=|foreignObject|@import|@font-face/i);
    const file = new DOMParser().parseFromString(text, 'image/svg+xml');
    expect(file.querySelector('parsererror, script, a, set, foreignObject')).toBeNull();
  });

  it('keeps what draws: shapes, colours, gradients, its own icons and pictures inside it', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const { text } = clean(
      svg(
        '<style>.a{fill:red}</style><defs><linearGradient id="g"><stop offset="0"/></linearGradient>' +
          '<symbol id="s"><path class="a" d="M0 0h1"/></symbol><filter id="f"><feGaussianBlur/></filter></defs>' +
          `<use href="#s"/><use xlink:href="#s"/><image href="${png}"/>` +
          '<rect fill="url(#g)" filter="url(#f)" style="stroke:blue" width="5" height="5"/><text>Hi</text>',
      ),
    );
    for (const kept of [
      '.a{fill:red}',
      '<linearGradient id="g">',
      '<use href="#s"',
      'xlink:href="#s"',
      png,
      'url(#g)',
      'url(#f)',
      'stroke:blue',
      '<text>Hi</text>',
    ]) {
      expect(text).toContain(kept);
    }
  });

  it('only the drawing is written back: no style sheet’s address, no document type', () => {
    const { text } = clean(
      `<?xml version="1.0"?><?xml-stylesheet href="https://x.test/a.css"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><!-- hi -->${svg('<path d="M0 0"/>')}`,
    );
    expect(text).toMatch(/^<svg /);
    expect(text).not.toContain('x.test');
  });

  it('refuses entities, what isn’t a drawing, and a small file that draws a million parts', () => {
    const refused = (text: string, icon?: string): string => {
      const { kind, ...rest } = cleanSvg(text, icon);
      return kind === 'refused' && 'reason' in rest ? rest.reason : kind;
    };
    expect(refused(`<!DOCTYPE svg [<!ENTITY a "b">]>${svg('&a;')}`)).toBe('svg-entities');
    expect(refused('<svg>')).toBe('svg-unreadable');
    expect(refused('<html xmlns="http://www.w3.org/1999/xhtml"/>')).toBe('svg-unreadable');
    expect(refused(`${svg('')}<b/>`)).toBe('svg-unreadable');
    expect(refused('')).toBe('svg-unreadable');
    expect(refused(svg('<symbol id="a"/>'), 'b')).toBe('svg-unreadable');
    const more = Array.from(
      { length: 9 },
      (_, n) => `<g id="l${n + 1}">${`<use href="#l${n}"/>`.repeat(10)}</g>`,
    );
    expect(refused(svg(`<g id="l0"><path d="M0 0"/></g>${more.join('')}`))).toBe('svg-too-large');
    // One that points at itself draws nothing, and doesn't hang.
    expect(refused(svg('<g id="a"><use href="#a"/></g>'))).toBe('clean');
  });

  it('[F10] one icon of a file of many: with what it points at, and nothing else', () => {
    const file = `<svg ${NS} viewBox="0 0 9 9"><symbol id="cart" viewBox="0 0 4 4"><path fill="url(#g)" d="M0 0h4v4z"/><script>alert(1)</script></symbol><linearGradient id="g"/><symbol id="heart"><path d="M9 9"/></symbol></svg>`;
    const { text, ratio } = clean(file, 'cart');
    expect(text).toContain('viewBox="0 0 4 4"');
    expect(text).toContain('<use href="#cart"');
    expect(text).toContain('id="g"');
    expect(text).not.toMatch(/heart|script/);
    expect(ratio).toBe(1);
  });
});

describe('a drawing’s size', () => {
  it('[F10] is its own only when it says one in pixels', () => {
    expect(drawingSize(svg('', 'width="40" height="20.4px"'))).toEqual({ width: 40, height: 20 });
    expect(drawingSize(svg('', 'width="40" viewBox="0 0 4 2"'))).toEqual({ width: 40, height: 20 });
    expect(drawingSize(svg('', 'height="10" viewBox="0 0 4 2"'))).toEqual({
      width: 20,
      height: 10,
    });
    expect(drawingSize(svg('', 'width="100%" height="100%" viewBox="0 0 4 2"'))).toBeNull();
    expect(drawingSize(svg('', 'width="2in" height="1in"'))).toBeNull();
    expect(drawingSize('nothing')).toBeNull();
  });

  it('[F11] without one it is drawn 1,024 pixels wide; a longest side only shrinks it', () => {
    const none = { size: null, ratio: 0.5 };
    expect(drawnSize(none, { maxSide: 0 })).toEqual({ width: 1024, height: 512 });
    expect(drawnSize(none, { maxSide: 256 })).toEqual({ width: 256, height: 128 });
    const own = { size: { width: 24, height: 24 }, ratio: 1 };
    expect(drawnSize(own, { maxSide: 512 })).toEqual({ width: 24, height: 24 });
    expect(
      drawnSize({ size: { width: 90_000, height: 90_000 }, ratio: 1 }, { maxSide: 0 }),
    ).toBeNull();
    expect(drawnSize({ size: { width: 9_000, height: 0.01 }, ratio: 0 }, { maxSide: 90 })).toEqual({
      width: 90,
      height: 1,
    });
  });
});

describe('drawing it', () => {
  const RED = svg('<rect width="10" height="10" fill="red"/>');
  const order = { width: 20, height: 40, quality: 90, background: '#00ff00' };

  async function pixelsOf(
    bytes: Uint8Array<ArrayBuffer> | null,
  ): Promise<(x: number, y: number) => number[]> {
    if (bytes === null) throw new Error('not drawn');
    const picture = await createImageBitmap(new Blob([bytes]));
    const context = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
    if (context === null) throw new Error('no canvas');
    context.drawImage(picture, 0, 0);
    return (x, y) => Array.from(context.getImageData(x, y, 1, 1).data);
  }

  it('[F11] [D24] as a PNG at the size asked for, transparent where nothing is drawn', async () => {
    const png = await drawSvg(clean(RED).text, { ...order, to: 'png' });
    expect(imageTypeOf(png as Uint8Array, '')).toBe('png');
    expect(imageSize(png as Uint8Array, 'png')).toEqual({ width: 20, height: 40 });
    const at = await pixelsOf(png);
    expect(at(10, 10)).toEqual([255, 0, 0, 255]);
    expect(at(10, 30)[3]).toBe(0);
  });

  it('[F11] [D24] as a JPG with the chosen colour behind it', async () => {
    const jpeg = await drawSvg(clean(RED).text, { ...order, to: 'jpeg' });
    expect(imageTypeOf(jpeg as Uint8Array, '')).toBe('jpeg');
    const [red = 0, green = 0] = (await pixelsOf(jpeg))(10, 30);
    expect(green).toBeGreaterThan(240);
    expect(red).toBeLessThan(20);
  });

  it('[F11] one with a size but no viewBox fills the picture too', async () => {
    const text = clean(
      svg('<rect width="5" height="10" fill="red"/>', 'width="5" height="10"'),
    ).text;
    const at = await pixelsOf(await drawSvg(text, { ...order, to: 'png' }));
    expect(at(18, 38)).toEqual([255, 0, 0, 255]);
  });

  it('[F11] what can’t be drawn gives nothing', async () => {
    expect(await drawSvg('broken', { ...order, to: 'png' })).toBeNull();
  });
});
