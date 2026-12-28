// Copying a picture (SRS F12 "Copy to clipboard"; docs/DESIGN.md §10.5). Call it inside a click: Chrome
// takes the promise of a PNG at once, and the picture itself when it is ready.

/** False when Chrome didn't take it, or the picture never came. */
export async function copyPicture(picture: Promise<Blob>): Promise<boolean> {
  // Heard here too, or a picture that fails before Chrome listens counts as an error nobody saw.
  picture.catch(() => undefined);
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })]);
    return true;
  } catch {
    return false;
  }
}
