// How every export's files reach the disk (docs/DESIGN.md §8.1 steps 6 and 7): the files in order,
// then the report that names them, through Chrome's downloads.
import type { ExportNames } from '../core/export/names';
import { partNames } from '../core/export/names';
import { logDiagnostic } from '../platform/diagnostics';
import { saveFile, type SaveOutcome } from '../platform/downloads';
import type { JobContext, JobOutcome } from './jobs';

export type SaveFile = (file: Blob, filename: string, signal: AbortSignal) => Promise<SaveOutcome>;

export interface ExportFiles {
  /** Every file, complete. */
  files: readonly Blob[];
  names: ExportNames;
  /** The report's text, once these files are saved; `unfinished`: the others never will be. */
  report: (saved: readonly string[], unfinished: boolean) => string;
  /** Notes the files saved so far on the job. */
  note: (saved: readonly string[]) => Promise<void>;
}

/** Saves an export's files. Null: all of them, with the report; otherwise how the export ends. */
export async function saveExport(
  ctx: JobContext,
  { files, names, report, note }: ExportFiles,
  save: SaveFile = saveFile,
): Promise<JobOutcome | null> {
  // The names Chrome really used, so the report names the files beside it.
  const saved: string[] = [];
  const saveReport = (unfinished: boolean): Promise<SaveOutcome> =>
    save(
      new Blob([report(saved, unfinished)], { type: 'text/plain;charset=utf-8' }),
      `${names.folder}/${names.report}`,
      // Files on the disk always get their report, even when a cancel stopped the rest (§8.1).
      // Only a closing panel can't: nothing is left to build it with.
      ctx.signal.reason === 'panel-closed' ? ctx.signal : new AbortController().signal,
    );
  /** A job cancelled in this very moment simply isn't noted. */
  const noted = (list: readonly string[]): Promise<void> =>
    note(list).catch((error: unknown) => {
      if (!ctx.signal.aborted) throw error;
    });

  const parts = partNames(names.data, files.length);
  for (const [at, file] of files.entries()) {
    const outcome = await save(file, `${names.folder}/${parts[at] ?? names.data}`, ctx.signal);
    if (outcome.kind === 'saved') {
      saved.push(outcome.name);
      await noted(saved);
      continue;
    }
    if (saved.length > 0) await saveReport(true);
    return unsaved(ctx, outcome);
  }
  const outcome = await saveReport(false);
  if (outcome.kind !== 'saved') return unsaved(ctx, outcome);
  await noted([...saved, outcome.name]);
  return null;
}

/** How a file Chrome didn't save ends the export. */
async function unsaved(
  ctx: JobContext,
  outcome: Exclude<SaveOutcome, { kind: 'saved' }>,
): Promise<JobOutcome> {
  if (outcome.kind === 'cancelled') return { state: 'failed', reason: 'nothing-saved' };
  logDiagnostic({ area: 'jobs', code: 'export.download-failed', detail: outcome.reason });
  if (outcome.reason === 'FILE_NO_SPACE') await ctx.pause('disk-full');
  return { state: 'failed', reason: 'download-failed' };
}
