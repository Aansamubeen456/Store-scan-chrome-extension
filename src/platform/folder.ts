// The folder the user chose for saved files (SRS F11; docs/DESIGN.md §9.4). Chrome shows its own
// picker, inside a click, and gives a handle that can be kept; in a later visit it may want the
// user's OK again, which also needs a click.

interface WithPermission {
  queryPermission(what: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(what: { mode: 'readwrite' }): Promise<PermissionState>;
}

interface WithPicker {
  showDirectoryPicker(options: {
    id: string;
    mode: 'readwrite';
    startIn: 'downloads';
  }): Promise<FileSystemDirectoryHandle>;
}

// TypeScript's own types leave these out: only Chromium has them.
const permissionOf = (folder: FileSystemDirectoryHandle): WithPermission =>
  folder as unknown as WithPermission;

/** Chrome's folder picker; null when the user closes it. Call it inside a click. */
export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await (globalThis as unknown as WithPicker).showDirectoryPicker({
      id: 'store-scan',
      mode: 'readwrite',
      startIn: 'downloads',
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
}

/** Whether Chrome lets us write there now, without asking. */
export async function mayWrite(folder: FileSystemDirectoryHandle): Promise<boolean> {
  return (await permissionOf(folder).queryPermission({ mode: 'readwrite' })) === 'granted';
}

/** Asks for the user's OK again if Chrome wants it. Call it inside a click. */
export async function askToWrite(folder: FileSystemDirectoryHandle): Promise<boolean> {
  if (await mayWrite(folder)) return true;
  try {
    return (await permissionOf(folder).requestPermission({ mode: 'readwrite' })) === 'granted';
  } catch {
    // The click is too long ago for Chrome to ask: the next one does.
    return false;
  }
}
