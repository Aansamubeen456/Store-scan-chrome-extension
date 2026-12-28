// What Chrome says about a file it saved, or didn't, in an image job's words (SRS F11 "Downloads API
// rules"; docs/DESIGN.md §9.6).
import type { JobReason } from '../jobs/job';
import type { ImageReason } from './job';
import { MIME_TYPES, type ImageType } from './type';

/** Why an address Chrome asked for itself brought no file. */
export function chromeReason(code: string): { reason: ImageReason; code?: string } {
  if (code === 'NETWORK_TIMEOUT') return { reason: 'timeout' };
  if (code.startsWith('NETWORK_')) return { reason: 'network-error' };
  switch (code) {
    case 'SERVER_FORBIDDEN':
    case 'SERVER_UNAUTHORIZED':
    case 'SERVER_CERT_PROBLEM':
      return { reason: 'refused' };
    // Chrome's word for a 404 as well.
    case 'SERVER_BAD_CONTENT':
      return { reason: 'not-available' };
  }
  return code.startsWith('SERVER_') ? { reason: 'server-error' } : { reason: 'not-written', code };
}

/** Chrome itself is going: the file is asked for again when the job resumes. */
export const isShutdown = (code: string): boolean => code === 'USER_SHUTDOWN' || code === 'CRASH';

/** A code that stops the whole job, not just one file. */
export function stopsAll(code: string): JobReason | null {
  if (code === 'FILE_NO_SPACE') return 'disk-full';
  return code.startsWith('FOLDER_') ? 'folder-unavailable' : null;
}

const GENERIC: ReadonlySet<string> = new Set([
  '',
  'application/octet-stream',
  'binary/octet-stream',
  'application/binary',
]);

const TYPES = new Map<string, ImageType>(
  (Object.entries(MIME_TYPES) as [ImageType, string][]).map(([type, mime]) => [mime, type]),
);

/**
 * What Chrome's file is, by the type its server declared: we never see its bytes. A type that says
 * nothing is let through, as it is for the files Store Scan reads (D51); a drawing isn't, because it
 * can't be cleaned (F10 "SVG safety").
 */
export function chromeFile(
  declared: string,
): { kind: 'image'; type?: ImageType } | { kind: 'other'; reason: 'svg' | 'not-an-image' } {
  const mime = declared.split(';')[0]?.trim().toLowerCase() ?? '';
  if (GENERIC.has(mime)) return { kind: 'image' };
  if (mime === MIME_TYPES.svg) return { kind: 'other', reason: 'svg' };
  if (!mime.startsWith('image/')) return { kind: 'other', reason: 'not-an-image' };
  const type = TYPES.get(mime === 'image/jpg' ? 'image/jpeg' : mime);
  return type === undefined ? { kind: 'image' } : { kind: 'image', type };
}
