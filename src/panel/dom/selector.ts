// Whether a text is a CSS selector: only a document can say (docs/DESIGN.md §3, D28; SRS F10).
import { SELECTOR_MAX } from '../../shared/limits';

export function isSelector(text: string): boolean {
  if (text.trim() === '' || text.length > SELECTOR_MAX) return false;
  try {
    document.createDocumentFragment().querySelector(text);
    return true;
  } catch {
    return false;
  }
}
