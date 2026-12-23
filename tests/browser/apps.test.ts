// Reading a page's app signals in a real page (SRS F4 signals 1–7; docs/DESIGN.md §4.4, D14, D81,
// D83). The function runs from its own text, as Chrome runs it in a store's page: anything it used
// from outside itself would throw here. The store's other pages are read from their HTML.
import { afterEach, describe, expect, it } from 'vitest';
import { readAppSignals, type AppProbeInput, type RawAppSignals } from '../../src/inject/apps';
import { parsePage } from '../../src/panel/dom/page';

const INPUT: AppProbeInput = {
  globals: [],
  markers: [],
  budgetMs: 2_000,
  maxString: 500,
  maxAddresses: 2_000,
  maxLinks: 50,
  maxInlineScripts: 200,
  maxInlineChars: 50_000,
};

const read = (input: Partial<AppProbeInput> = {}): RawAppSignals =>
  (new Function(`return (${String(readAppSignals)})`)() as typeof readAppSignals)({
    ...INPUT,
    ...input,
  });

const added: Element[] = [];
const names: string[] = [];

function add(tag: string, attributes: Record<string, string>, text = ''): Element {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.textContent = text;
  document.body.append(element);
  added.push(element);
  return element;
}
/** A script Chrome never fetches or runs. */
const script = (src: string) => add('script', { type: 'text/plain', src });
const inline = (text: string) => add('script', { type: 'text/plain' }, text);
function global(name: string, descriptor: PropertyDescriptor): void {
  Object.defineProperty(window, name, { configurable: true, ...descriptor });
  names.push(name);
}

afterEach(() => {
  for (const element of added.splice(0)) element.remove();
  for (const name of names.splice(0)) Reflect.deleteProperty(window, name);
});

it('[F4] lists scripts, style sheets and frames once each, without their query or fragment', () => {
  script('https://a.example/x.js?shop=s&token=secret#f');
  script('https://a.example/x.js?again');
  script('data:text/javascript,1');
  add('link', { rel: 'stylesheet', media: 'not all', href: 'https://a.example/x.css?v=1' });
  add('link', { rel: 'canonical', href: 'https://a.example/page' });
  add('iframe', { src: 'about:blank' });
  const shown = read();
  expect(shown.origin).toBe(location.origin);
  expect(shown.scripts.filter((one) => one.includes('a.example'))).toEqual([
    'https://a.example/x.js',
  ]);
  expect(shown.others.filter((one) => one.includes('a.example'))).toEqual([
    'https://a.example/x.css',
  ]);
  expect(JSON.stringify(shown)).not.toContain('secret');
  expect(shown.truncated).toBe(false);
});

it('[F4] a script that loaded and was then removed is still listed', async () => {
  const address = `${location.origin}/src/shared/limits.ts`;
  const element = document.createElement('script');
  element.type = 'module';
  element.src = `${address}?gone=1`;
  await new Promise((done) => {
    element.onload = done;
    element.onerror = done;
    document.body.append(element);
  });
  element.remove();
  expect([...document.scripts].some((one) => one.src.includes('gone=1'))).toBe(false);
  expect(read().scripts).toContain(address);
});

it('[F4] reads Shopify’s list of app scripts, and only from the function it writes', () => {
  inline(
    String.raw`(function() { function asyncLoad() { var urls = ["https:\/\/tag.example\/a.js?shop=x.myshopify.com","\/\/tag.example\/b.js"]; } })();`,
  );
  inline('var urls = ["https://other.example/not-shopifys.js"];');
  inline('function asyncLoad() { var urls = [oops]; }');
  const { scriptTags, scripts } = read();
  expect(scriptTags).toEqual([
    'https://tag.example/a.js',
    `${location.protocol}//tag.example/b.js`,
  ]);
  expect(scripts.join()).not.toContain('tag.example');
});

it('[F4] [D14] notes only whether a name exists: no getter runs and no value is copied', () => {
  let calls = 0;
  global('zzApp', { value: { token: 'secret' } });
  global('zzTrap', {
    get: () => {
      calls += 1;
      return 'secret';
    },
  });
  global('zzEmpty', { value: undefined });
  add('div', { id: 'zzElement' });
  const shown = read({ globals: ['zzApp', 'zzTrap', 'zzEmpty', 'zzElement', 'zzMissing'] });
  // An element with that id also answers to `window.zzElement`; it isn't an app's name.
  expect(shown.globals).toEqual(['zzApp', 'zzTrap', 'zzEmpty']);
  expect(calls).toBe(0);
  expect(JSON.stringify(shown)).not.toContain('secret');
});

it('[F4] finds the markers asked for', () => {
  add('zz-widget', {});
  add('div', { class: 'zz-box other', 'data-zz': '' });
  expect(read({ markers: ['zz-widget', '.zz-box', '[data-zz]', '#zz-missing'] }).markers).toEqual([
    'zz-widget',
    '.zz-box',
    '[data-zz]',
  ]);
});

it('[F4] stops at its limits and says so', () => {
  for (let i = 0; i < 5; i += 1) script(`https://a.example/${i}.js`);
  const few = read({ maxAddresses: 2 });
  expect(few.scripts).toHaveLength(2);
  expect(few.truncated).toBe(true);
  expect(read({ maxInlineScripts: 0 }).truncated).toBe(true);
  expect(read({ budgetMs: -1 }).truncated).toBe(true);
});

it('[F4] a pixel’s sandboxed frame is among the files, whatever the page can see of it', () => {
  const address = `${location.origin}/web-pixels@0a/custom/web-pixel-333@16/sandbox/modern/`;
  add('iframe', { sandbox: 'allow-scripts', src: address, loading: 'lazy', hidden: '' });
  expect(read().others).toContain(address);
});

it('[F4] gives the store’s own product and collection links, a large menu leaving room for both', () => {
  for (let i = 0; i < 9; i += 1) add('a', { href: `/collections/c${i}` });
  add('a', { href: '/products/tee?variant=1#reviews' });
  add('a', { href: 'https://other.example/products/not-ours' });
  add('a', { href: '/pages/about' });
  const { links, truncated } = read({ maxLinks: 3 });
  expect(links.map((one) => one.slice(location.origin.length))).toEqual([
    '/products/tee',
    '/collections/c0',
    '/collections/c1',
    '/collections/c2',
  ]);
  // Enough of them is not a page cut short.
  expect(truncated).toBe(false);
});

describe('another page of the store, from its HTML', () => {
  const STORE = 'https://shop.example';
  const other = (html: string, input: Partial<AppProbeInput> = {}, url = `${STORE}/en-gb/`) =>
    readAppSignals({ ...INPUT, ...input }, { document: parsePage(html, url), url });

  it('[F4] [D28] shows the same things as a page that is open, and nothing in it runs or loads', async () => {
    const loaded = performance.getEntriesByType('resource').length;
    const shown = other(
      `<script src="/cdn/app.js?v=1"></script><script>window.zzRan = true</script>
      <script>(function() { function asyncLoad() { var urls = ["https:\\/\\/tag.example\\/a.js?shop=x"]; } })();</script>
      <link rel="stylesheet" href="//files.example/a.css">
      <img src="${location.origin}/zz-never.png" onerror="window.zzRan = true">
      <iframe src="https://frame.example/f"></iframe>
      <div data-zz><a href="products/tee">Tee</a><a href="/collections/shirts">Shirts</a></div>`,
      { globals: ['zzRan', 'Array'], markers: ['[data-zz]', '.zz-missing'] },
    );
    expect(shown).toEqual({
      v: 1,
      origin: STORE,
      scripts: [`${STORE}/cdn/app.js`],
      others: ['https://files.example/a.css', 'https://frame.example/f'],
      scriptTags: ['https://tag.example/a.js'],
      // Names exist only where the page runs: `Array` is ours, not the store's.
      globals: [],
      markers: ['[data-zz]'],
      links: [`${STORE}/en-gb/products/tee`, `${STORE}/collections/shirts`],
      truncated: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect('zzRan' in window).toBe(false);
    const since = performance.getEntriesByType('resource').slice(loaded);
    expect(since.filter(({ name }) => name.includes('zz-never'))).toEqual([]);
  });

  it('[F4] its own <base> decides where its links lead', () => {
    const link = '<a href="products/tee">Tee</a>';
    expect(other(`<base href="/de/">${link}`).links).toEqual([`${STORE}/de/products/tee`]);
    expect(other(`<base href="https://[">${link}`).links).toEqual([`${STORE}/en-gb/products/tee`]);
    expect(other(`<base target="_blank">${link}`).links).toEqual([`${STORE}/en-gb/products/tee`]);
    // A base on another site makes them that site's links.
    expect(other(`<base href="https://other.example/">${link}`).links).toEqual([]);
  });
});
