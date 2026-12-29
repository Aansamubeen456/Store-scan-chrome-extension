/** A database write the disk has no room for (docs/DESIGN.md §7.4): it is rolled back whole. */
export const isQuotaError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'QuotaExceededError';
