// Lasting site access (docs/DESIGN.md §12.2, §12.3). `permissions.contains` doesn't see the access a
// click gives (spike 2, V129), so it answers only "is there lasting access to this site?".

export async function hasLastingAccess(origin: string): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [`${origin}/*`] });
  } catch {
    return false;
  }
}
