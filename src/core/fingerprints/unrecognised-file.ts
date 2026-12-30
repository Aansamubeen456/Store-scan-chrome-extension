// The "Unrecognised" list as a file the user can send to us, so the app list can grow (SRS F4
// "Unknown"; docs/DESIGN.md §4.4, D84). It is made to leave the user's computer, so it holds only
// what an entry for the list needs: no store name, and the pixels only counted, because a pixel's
// number belongs to the store and names no app (R325).
import { JSON_FORMAT_VERSION } from '../export/json';
import { localTime } from '../export/names';
import type { Unrecognised } from './match';
import type { PageKind } from './other-pages';

/** Stands where an address or a name held the store's. */
const STORE = '(store)';

/** Words that say nothing about whose a host or a name is. */
const COMMON_WORDS = new Set(['www', 'shop', 'store', 'com', 'myshopify', 'the', 'and', 'online']);

/** A name this long is the store's also inside a longer word: `acmeteesbundle`. */
const LONG_NAME = 6;

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Takes the texts out where one stands on its own, not inside a longer word. */
function hiding(
  texts: Iterable<string>,
  { insideFrom = Infinity }: { insideFrom?: number } = {},
): (text: string) => string {
  const known = [...new Set(texts)].filter((one) => one !== '').sort((a, b) => b.length - a.length);
  if (known.length === 0) return (text) => text;
  const patterns = known.map((one) =>
    one.length >= insideFrom
      ? escaped(one)
      : `(?<![\\p{L}\\p{N}])${escaped(one)}(?![\\p{L}\\p{N}])`,
  );
  const pattern = new RegExp(patterns.join('|'), 'giu');
  return (text) => text.replace(pattern, STORE);
}

/** The words of a name or a host's label: `Café Noir` and `cafe-noir` give the same two. */
const wordsOf = (name: string): string[] =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');

/** Two letters say little, but two characters of a script such as Chinese are a word. */
const saysWhose = (word: string): boolean =>
  !COMMON_WORDS.has(word) && (word.length > 2 || /[^\p{Script=Latin}\p{N}]/u.test(word));

/**
 * Takes the store out of a text: its hosts, its names as an app writes them (`acme-tees`, `acme_tees`,
 * `acmetees`), and each word of them. An app's own host may share a word with the store's name, so
 * there a word goes only before the host's last two parts, where an app puts its customers.
 */
function hiderOf(
  hosts: readonly string[],
  names: readonly string[],
): (text: string, isHost: boolean) => string {
  const bare = hosts.map((host) => host.toLowerCase().replace(/:\d+$/, ''));
  const known = [...bare.flatMap((host) => host.split('.').slice(0, -1)), ...names]
    .map((name) => ({ name, words: wordsOf(name) }))
    .filter(({ words }) => words.some(saysWhose));
  const whole = hiding(bare.flatMap((host) => [host, host.replace(/^www\./, '')]));
  const full = hiding(
    known.flatMap(({ name, words }) => [
      ...['', '-', '_', ' ', '+', '%20'].map((between) => words.join(between)),
      // A name in another script or with accents, as it stands and as an address writes it.
      name.toLowerCase(),
      encodeURIComponent(name.toLowerCase()).toLowerCase(),
    ]),
    { insideFrom: LONG_NAME },
  );
  const single = hiding(known.flatMap(({ words }) => words.filter(saysWhose)));
  return (text, isHost) => {
    const without = full(whole(text));
    if (!isHost) return single(without);
    const labels = without.split('.');
    return labels.map((label, at) => (at < labels.length - 2 ? single(label) : label)).join('.');
  };
}

export interface UnrecognisedFileInput {
  items: readonly Unrecognised[];
  /** Every host the store is known by. */
  storeHosts: readonly string[];
  /** What the store calls itself. */
  storeNames: readonly string[];
  /** The page the user has open; the other pages carry their own kind. */
  openPage: PageKind;
  listVersion: number;
  extensionVersion: string;
  at: number;
}

/** Whether there is anything in the list an entry could be made from. */
export const canBeListed = ({ kind }: Pick<Unrecognised, 'kind'>): boolean =>
  kind === 'extension' || kind === 'script-host';

export function unrecognisedFile(input: UnrecognisedFileInput): { name: string; text: string } {
  const { items, at } = input;
  const hide = hiderOf(input.storeHosts, input.storeNames);
  const example = (address: string): string => {
    const slash = address.indexOf('/');
    return slash === -1
      ? hide(address, true)
      : hide(address.slice(0, slash), true) + hide(address.slice(slash), false);
  };
  const count = (kind: Unrecognised['kind']): number =>
    items.filter((item) => item.kind === kind).length;
  const content = {
    meta: {
      format: 'store-scan-unrecognised',
      formatVersion: JSON_FORMAT_VERSION,
      exportedAt: new Date(at).toISOString(),
      exportedBy: `Store Scan ${input.extensionVersion}`,
      appListVersion: input.listVersion,
    },
    unrecognised: items.filter(canBeListed).map((item) => ({
      kind: item.kind,
      name: hide(item.name, item.kind === 'script-host'),
      example: example(item.example),
      page: item.on ?? input.openPage,
    })),
    pixels: { app: count('app-pixel'), custom: count('custom-pixel') },
  };
  const time = localTime(at).replace(' ', '-').replace(':', '');
  return {
    name: `StoreScan/unrecognised-apps_${time}.json`,
    text: `${JSON.stringify(content, null, 2)}\n`,
  };
}
