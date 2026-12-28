// Saving the "Unrecognised" list to a file (SRS F4 "Unknown"; docs/DESIGN.md §4.4, D84). Store Scan
// sends it nowhere: whether it goes anywhere is the user's to decide (P3).
import {
  unrecognisedFile,
  type UnrecognisedFileInput,
} from '../core/fingerprints/unrecognised-file';
import { extensionVersion } from '../platform/storage';
import { saveJsonText, type JsonSaved } from './json-file';

export function saveUnrecognised(
  input: Omit<UnrecognisedFileInput, 'extensionVersion' | 'at'>,
): Promise<JsonSaved> {
  const { name, text } = unrecognisedFile({
    ...input,
    extensionVersion: extensionVersion(),
    at: Date.now(),
  });
  return saveJsonText(name, text);
}
