// Where app-list updates come from, and whose signature they need (SRS F15; docs/DESIGN.md §11.5).
// Fixed in the package by data/update-source.json: nothing downloaded can change it.

/** The public half of a signing key: it can check a signature, never make one. */
export interface ListKey {
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
}

export interface UpdateSource {
  /** The host the opt-in question names (F0). */
  host: string;
  /** The small unsigned hint: which version is published. */
  versionUrl: string;
  /** The signed list. */
  listUrl: string;
  keys: ReadonlyMap<string, ListKey>;
}

const KEY_ID = /^k[1-9]\d{0,3}$/;
/** 32 bytes as base64url. */
const PUBLIC_KEY = /^[A-Za-z0-9_-]{43}$/;

const isBag = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Null until the file names a folder on an `https://` host and at least one good key. */
export function readUpdateSource(value: unknown): UpdateSource | null {
  if (!isBag(value) || typeof value.url !== 'string' || !isBag(value.keys)) return null;
  let url: URL;
  try {
    url = new URL(value.url);
  } catch {
    return null;
  }
  const plain =
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    url.pathname.endsWith('/');
  if (!plain) return null;
  const keys = new Map<string, ListKey>();
  for (const [id, key] of Object.entries(value.keys)) {
    if (!KEY_ID.test(id) || !isBag(key)) return null;
    const { kty, crv, x, d } = key;
    // `d` is a private key: it must never be in the package.
    if (kty !== 'OKP' || crv !== 'Ed25519' || d !== undefined) return null;
    if (typeof x !== 'string' || !PUBLIC_KEY.test(x)) return null;
    keys.set(id, { kty, crv, x });
  }
  if (keys.size === 0) return null;
  return {
    host: url.host,
    versionUrl: new URL('version.json', url).href,
    listUrl: new URL('fingerprints.json', url).href,
    keys,
  };
}
