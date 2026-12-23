// Whether a downloaded app list may take effect (SRS F15; docs/DESIGN.md §11.5 "Checking order").
// The signature is checked over the exact bytes before anything in them is read. One function
// decides, for the extension and for the publishing script alike.
import { FINGERPRINT_CHECK_EVERY_MS } from '../../shared/limits';
import { readFingerprintList, readListHeader, worksWith, type FingerprintList } from './list';
import type { ListKey } from './source';

/** Why a downloaded file was refused. Letters only: the diagnostics log takes them as they are. */
export type Refusal =
  /** Not the file we publish, or not readable. */
  | 'malformed'
  /** Signed with a key this package doesn't hold. */
  | 'key'
  | 'signature'
  /** Genuine, but not newer than the list in use: an old file served again (F15). */
  | 'older'
  /** Made for another Store Scan version. */
  | 'incompatible'
  /** Its content breaks the limits every list must keep. */
  | 'content';

export type CheckResult =
  /** Started, and the panel closed before it ended. */
  | 'unfinished'
  | 'current'
  | 'updated'
  /** No answer, or not the answer we expect. */
  | 'unreachable'
  /** Accepted, but Chrome couldn't store it. */
  | 'unsaved'
  | Refusal;

export interface ListCheck {
  time: number;
  result: CheckResult;
}

export type Verdict =
  { kind: 'accepted'; list: FingerprintList } | { kind: 'refused'; reason: Refusal };

/**
 * At most one check a week, counting from when the last one started (F15). A time in the future is
 * a clock that was put right since: it can't hold checks off for years.
 */
export function isCheckDue(last: ListCheck | undefined, now: number): boolean {
  return last === undefined || last.time > now || now - last.time >= FINGERPRINT_CHECK_EVERY_MS;
}

const isBag = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The version `version.json` names: only a hint whether the signed file is worth fetching. */
export function readVersionHint(text: string): number | null {
  const value = parse(text);
  if (!isBag(value)) return null;
  const { version } = value;
  return typeof version === 'number' && Number.isSafeInteger(version) && version > 0
    ? version
    : null;
}

function fromBase64(value: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

/** 64 bytes: every Ed25519 signature. */
const SIGNATURE_BYTES = 64;

async function isSigned(
  key: ListKey,
  signature: Uint8Array<ArrayBuffer>,
  payload: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  try {
    const imported = await crypto.subtle.importKey('jwk', { ...key }, 'Ed25519', false, ['verify']);
    return await crypto.subtle.verify('Ed25519', imported, signature, payload);
  } catch {
    // A check that can't be made is a check that failed.
    return false;
  }
}

/** Decides on the published file's text: any failure leaves the list in use alone. */
export async function judgeUpdate(
  file: string,
  deps: { keys: ReadonlyMap<string, ListKey>; inUse: number; extensionVersion: string },
): Promise<Verdict> {
  const refused = (reason: Refusal): Verdict => ({ kind: 'refused', reason });

  const envelope = parse(file);
  if (!isBag(envelope) || typeof envelope.keyId !== 'string') return refused('malformed');
  const payload = fromBase64(envelope.payload);
  const signature = fromBase64(envelope.signature);
  if (payload === null || signature?.length !== SIGNATURE_BYTES) return refused('malformed');

  const key = deps.keys.get(envelope.keyId);
  if (key === undefined) return refused('key');
  if (!(await isSigned(key, signature, payload))) return refused('signature');

  const value = parse(new TextDecoder().decode(payload));
  // Read first: a later format's list says "made for a newer Store Scan", not "broken".
  const header = readListHeader(value);
  if (header === null) return refused('content');
  if (header.version <= deps.inUse) return refused('older');
  if (!worksWith(header, deps.extensionVersion)) return refused('incompatible');
  const reading = readFingerprintList(value);
  return reading.kind === 'ok' ? { kind: 'accepted', list: reading.list } : refused('content');
}
