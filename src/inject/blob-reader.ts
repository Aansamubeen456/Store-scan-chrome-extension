// Reads one `blob:` image in the page's own world (docs/DESIGN.md §4.4; D32): only when our helper,
// in a world the page can't touch, couldn't. Here the page could answer with anything, so the result
// is page data like any other. Handed to Chrome as a function: it may use nothing outside itself.

export async function readBlobInPage({
  url,
  maxBytes,
}: {
  url: string;
  maxBytes: number;
}): Promise<string | null> {
  try {
    const blob = await (await fetch(url)).blob();
    if (blob.size > maxBytes) return null;
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('unreadable'));
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}
