// A small JSON file the user asked for: the "Unrecognised" list (SRS F4), the settings and the
// diagnostics log (F14). It goes to the user's disk and nowhere else (P3).
import { logDiagnostic } from '../platform/diagnostics';
import { saveFile } from '../platform/downloads';

export type JsonSaved =
  | { kind: 'saved'; name: string }
  /** The user closed Chrome's "Save as". */
  | { kind: 'cancelled' }
  | { kind: 'failed' };

export const saveJson = (name: string, content: unknown): Promise<JsonSaved> =>
  saveJsonText(name, `${JSON.stringify(content, null, 2)}\n`);

export async function saveJsonText(name: string, text: string): Promise<JsonSaved> {
  const outcome = await saveFile(
    new Blob([text], { type: 'application/json' }),
    name,
    // Nothing to cancel: the file is there at once.
    new AbortController().signal,
  );
  if (outcome.kind === 'saved') return outcome;
  if (outcome.kind === 'cancelled' || outcome.reason === 'USER_CANCELED') {
    return { kind: 'cancelled' };
  }
  logDiagnostic({ area: 'jobs', code: 'export.download-failed', detail: outcome.reason });
  return { kind: 'failed' };
}
