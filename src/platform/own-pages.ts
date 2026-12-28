// Pages opened in a tab of their own, and the keyboard shortcut Chrome gave Store Scan (SRS F14;
// docs/DESIGN.md §12.4): only Chrome's own page can change it.

const COMMAND = '_execute_action';

/** The shortcut as Chrome writes it (`Alt+Shift+S`); null while none is assigned. */
export async function currentShortcut(): Promise<string | null> {
  const commands = await chrome.commands.getAll();
  const shortcut = commands.find(({ name }) => name === COMMAND)?.shortcut ?? '';
  return shortcut === '' ? null : shortcut;
}

export async function openShortcutPage(): Promise<void> {
  await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
}

/** The first-run notice and how-to (F0). */
export async function openWelcomePage(): Promise<void> {
  await chrome.tabs.create({ url: chrome.runtime.getURL('welcome/index.html') });
}

/** The licences of the libraries inside Store Scan, as the build wrote them (D31). */
export async function readLicences(): Promise<string> {
  const file = await fetch(chrome.runtime.getURL('THIRD_PARTY_NOTICES.txt'));
  if (!file.ok) throw new Error('The licence file is missing.');
  return file.text();
}
