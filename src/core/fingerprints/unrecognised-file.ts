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

/** Parts of a host name that say nothing about whose it is. */
const COMMON_LABELS = new Set(['www', 'shop', 'store', 'com', 'myshopify']);

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches any of the names where it stands on its own, not inside a longer word. */
function named(names: readonly string[]): RegExp | null {
  const known = [...new Set(names.map((name) => name.toLowerCase()))]
    .filter((name) => name !== '')
    .sort((a, b) => b.length - a.length);
  return known.length === 0
    ? null
    : new RegExp(`(?<![a-z0-9])(?:${known.map(escaped).join('|')})(?![a-z0-9])`, 'gi');
}

/** Takes the store's hosts, and the words they are made of, out of a text. */
function hiderOf(hosts: readonly string[]): (text: string, isHost: boolean) => string {
  const bare = hosts.map((host) => host.toLowerCase().replace(/:\d+$/, ''));
  const whole = named(bare.flatMap((host) => [host, host.replace(/^www\./, '')]));
  const words = named(
    bare.flatMap((host) =>
      host
        .split('.')
        .slice(0, -1)
        .filter((label) => label.length > 2 && !COMMON_LABELS.has(label)),
    ),
  );
  // An app's own host may share a word with the store's: there only the store's whole host goes.
  return (text, isHost) => {
    const without = whole === null ? text : text.replace(whole, STORE);
    return isHost || words === null ? without : without.replace(words, STORE);
  };
}

export interface UnrecognisedFileInput {
  items: readonly Unrecognised[];
  /** Every host the store is known by. */
  storeHosts: readonly string[];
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
  const hide = hiderOf(input.storeHosts);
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
