// The local diagnostics log's front door (docs/DESIGN.md §11.7, SRS F14). Entries are checked by
// shared/diagnostics and wait in a small buffer until start-up attaches the database writer.
import {
  toDiagnosticEntry,
  type DiagnosticEntry,
  type DiagnosticInput,
} from '../shared/diagnostics';
import { DIAGNOSTICS_BUFFER_MAX } from '../shared/limits';

export type DiagnosticWriter = (entry: DiagnosticEntry) => Promise<void>;

let writer: DiagnosticWriter | null = null;
let enabled = true;
const buffer: DiagnosticEntry[] = [];

/** Start-up attaches the database writer; buffered entries are written then. */
export function attachDiagnosticsWriter(next: DiagnosticWriter, isEnabled: boolean): void {
  writer = next;
  enabled = isEnabled;
  const waiting = buffer.splice(0);
  if (enabled) for (const entry of waiting) void writer(entry).catch(() => undefined);
}

/** Follows the "Diagnostics log" setting (F14): off means nothing is written from then on. */
export function setDiagnosticsEnabled(isEnabled: boolean): void {
  enabled = isEnabled;
  if (!enabled) buffer.length = 0;
}

export function logDiagnostic(input: DiagnosticInput): void {
  if (!enabled) return;
  const entry = toDiagnosticEntry(input, Date.now(), crypto.randomUUID());
  if (entry === null) return;
  if (writer === null) {
    if (buffer.length < DIAGNOSTICS_BUFFER_MAX) buffer.push(entry);
    return;
  }
  // The log must never break the work it records.
  void writer(entry).catch(() => undefined);
}
