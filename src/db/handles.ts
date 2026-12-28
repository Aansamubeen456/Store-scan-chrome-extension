// The chosen folder's handle (SRS F11; docs/DESIGN.md §7.2, §9.4): kept as Chrome gave it, for the
// next job. A job keeps its own with its items, so choosing another folder never moves a paused one.
import type { StoreScanDb } from './open';

const FOLDER = 'images-folder';

export async function readFolder(db: StoreScanDb): Promise<FileSystemDirectoryHandle | null> {
  return (await db.get('handles', FOLDER))?.handle ?? null;
}

export async function saveFolder(
  db: StoreScanDb,
  handle: FileSystemDirectoryHandle,
): Promise<void> {
  await db.put('handles', { name: FOLDER, handle });
}
