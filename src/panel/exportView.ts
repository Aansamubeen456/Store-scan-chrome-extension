// How an export dialog is being used (SRS F8): open or not, which products and which file, kept per
// load for as long as the panel page is open. Switching to another tab and back rebuilds the
// store's view (F1), and looking up the target store in another tab is part of filling it in.
// "Export anyway" isn't kept: it is agreed to each time. Nothing here is written to disk.
import { useEffect, useState } from 'react';
import type { ExportFormat } from '../core/export/build';
import type { ExportScopeKind } from '../core/export/report';

export interface ExportView {
  open: boolean;
  /** Null until the user picks one: then the narrowest choice there is. */
  kind: ExportScopeKind | null;
  format: ExportFormat;
}

const START: ExportView = { open: false, kind: null, format: 'analysis-csv' };
const views = new Map<string, ExportView>();

export function useExportView(
  snapshotId: string,
): [ExportView, (change: Partial<ExportView>) => void] {
  const [view, setView] = useState<ExportView>(() => views.get(snapshotId) ?? START);
  useEffect(() => {
    views.set(snapshotId, view);
  }, [snapshotId, view]);
  return [view, (change) => setView((before) => ({ ...before, ...change }))];
}
