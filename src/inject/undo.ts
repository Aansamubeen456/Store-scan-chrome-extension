// What the helper has changed on the page, and how each change is taken back (docs/DESIGN.md §4.4,
// §10.3; D13). Kept in the page, so that it works exactly when the panel is gone.

function attempt(undo: () => void): void {
  try {
    undo();
  } catch {
    // The page may have taken away what was changed: the rest is still put back.
  }
}

export class UndoList {
  private readonly steps: (() => void)[] = [];

  /** Notes a change. The function returned takes back just that one, and only once. */
  add(undo: () => void): () => void {
    // Its own function each time: the same change noted twice is two changes.
    const step = (): void => undo();
    this.steps.push(step);
    return () => {
      const at = this.steps.indexOf(step);
      if (at === -1) return;
      this.steps.splice(at, 1);
      attempt(step);
    };
  }

  /** Takes everything back, the last change first. */
  all(): void {
    for (const step of this.steps.splice(0).toReversed()) attempt(step);
  }
}
