// Saving the "Unrecognised" list to a file (SRS F4 "Unknown"; docs/DESIGN.md §4.4, D84). Store Scan
// sends it nowhere: whether it goes anywhere is the user's to decide (P3).
import {
  unrecognisedFile,
  type UnrecognisedFileInput,
} from '../core/fingerprints/unrecognised-file';
import { logDiagnostic } from '../platform/diagnostics';
import { saveFile } from '../platform/downloads';
import { extensionVersion } from '../platform/storage';

export type UnrecognisedSaved =
  | { kind: 'saved'; name: string }
  /** The user closed Chrome's "Save as". */
  | { kind: 'cancelled' }
  | { kind: 'failed' };

export async function saveUnrecognised(
  input: Omit<UnrecognisedFileInput, 'extensionVersion' | 'at'>,
): Promise<UnrecognisedSaved> {
  const { name, text } = unrecognisedFile({
    ...input,
    extensionVersion: extensionVersion(),
    at: Date.now(),
  });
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
