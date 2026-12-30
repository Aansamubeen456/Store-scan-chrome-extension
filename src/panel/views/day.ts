/** A day written `YYYY-MM-DD`, in the user's own format: the same day in every time zone. */
export const dayOf = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString([], { dateStyle: 'medium', timeZone: 'UTC' });
