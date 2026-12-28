// "Capture at full width" (SRS F12; docs/DESIGN.md §10.5, D65): what the panel asks of the service
// worker before it is closed, and what that leaves for the next panel. All of it in memory only.
import { PROTOCOL_VERSION } from './protocol';

export interface FullWidthOrder {
  tabId: number;
  windowId: number;
  /** All of the page, rather than what its window shows. */
  whole: boolean;
  format: 'png' | 'jpeg';
  oneX: boolean;
  caption: boolean;
  hideFixed: boolean;
  /** The whole page: no longer than this many of its screens. */
  screens: number;
}

export type FullWidthMessage =
  | ({ v: typeof PROTOCOL_VERSION; type: 'full-width' } & FullWidthOrder)
  | { v: typeof PROTOCOL_VERSION; type: 'full-width-stop' };

/** `busy`: there is one offscreen document, so one of these at a time. */
export type FullWidthAnswer = 'begun' | 'busy';

/** How it goes, or how it went. `state`: as the panel shows its own screenshots. */
export interface FullWidthRecord<State extends { kind: string } = { kind: string }> {
  tabId: number;
  windowId: number;
  state: State;
}

/** `chrome.storage.session` key. The browser forgets it when it closes, the panel as soon as it is shown. */
export const FULL_WIDTH_KEY = 'shot:full-width';

/** The service worker's ports to the offscreen document: one for as long as it is needed, and one for
 * each screenshot worker in it. */
export const OFFSCREEN_PORT = 'storescan-offscreen';
export const SHOT_PORT = 'storescan-shot';

/** A finished file in the offscreen document, which is the only one of the two that can hold it. */
export interface FarFile {
  /** Its `blob:` address, good until `release`, or until the document closes. */
  readonly url: string;
  readonly size: number;
  release(): void;
}

const fieldsOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** Messages and stored values are checked before use, never trusted by shape (§4.3). */
export function readFullWidthMessage(value: unknown): FullWidthMessage | null {
  const fields = fieldsOf(value);
  if (fields?.['v'] !== PROTOCOL_VERSION) return null;
  if (fields['type'] === 'full-width-stop') return { v: PROTOCOL_VERSION, type: 'full-width-stop' };
  const { tabId, windowId, format, screens } = fields;
  if (fields['type'] !== 'full-width' || !isId(tabId) || !isId(windowId)) return null;
  if (!isId(screens) || screens < 1 || (format !== 'png' && format !== 'jpeg')) return null;
  const on = (name: string): boolean => fields[name] === true;
  return {
    v: PROTOCOL_VERSION,
    type: 'full-width',
    ...{ tabId, windowId, format, screens },
    whole: on('whole'),
    oneX: on('oneX'),
    caption: on('caption'),
    hideFixed: on('hideFixed'),
  };
}

export function isFullWidthRecord(value: unknown): value is FullWidthRecord {
  const fields = fieldsOf(value);
  return (
    fields !== null &&
    isId(fields['tabId']) &&
    isId(fields['windowId']) &&
    typeof fieldsOf(fields['state'])?.['kind'] === 'string'
  );
}
