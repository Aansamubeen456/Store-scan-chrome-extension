// The diagnostics log as Settings shows it (SRS F14; docs/DESIGN.md §11.7): read, saved to a file, or
// cleared. It is sent nowhere.
import { localTime } from '../core/export/names';
import { listDiagnostics } from '../db/diagnostics';
import type { StoreScanDb } from '../db/open';
import { extensionVersion } from '../platform/storage';
import type { DiagnosticEntry } from '../shared/diagnostics';
import { saveJson, type JsonSaved } from './json-file';

export { clearDiagnostics } from '../db/diagnostics';

/** The newest first. */
export const readLog = async (db: StoreScanDb): Promise<DiagnosticEntry[]> =>
  (await listDiagnostics(db)).reverse();

export async function saveLog(db: StoreScanDb): Promise<JsonSaved> {
  const at = Date.now();
  const entries = (await readLog(db)).map(({ time, area, code, storeDomain, detail }) => ({
    time: new Date(time).toISOString(),
    area,
    code,
    ...(storeDomain === undefined ? {} : { storeDomain }),
    ...(detail === undefined ? {} : { detail }),
  }));
  return saveJson(
    `StoreScan/diagnostics-log_${localTime(at).replace(' ', '-').replace(':', '')}.json`,
    {
      meta: {
        format: 'store-scan-diagnostics-log',
        formatVersion: 1,
        exportedAt: new Date(at).toISOString(),
        exportedBy: `Store Scan ${extensionVersion()}`,
      },
      entries,
    },
  );
}
