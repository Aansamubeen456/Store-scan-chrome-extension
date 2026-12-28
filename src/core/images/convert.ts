// Converting and shrinking images (SRS F11 "Conversion rules"; docs/DESIGN.md §9.5; D9, D24, D50):
// what is asked for, whether an image needs it or can have it, and what the panel and the image
// worker say to each other. An image that can't be converted is saved as it came, with the reason.
import type { Settings } from '../settings/schema';
import { IMAGE_DECODED_BYTES } from '../../shared/limits';
import { imageSize, type ImageSize } from './size';
import type { ImageType } from './type';

/** What Chrome can write (D9). */
export type WrittenType = 'jpeg' | 'png' | 'webp';

export interface ConvertRules {
  /** `original`: whatever type the image has. */
  format: 'original' | WrittenType;
  /** No side longer than this many pixels; 0 for any size. Never makes an image larger. */
  maxSide: number;
  /** Per cent, for JPEG and WebP. */
  quality: number;
  /** Behind a transparent image that becomes a JPEG, as `#rrggbb`. */
  background: string;
}

/** Why an image was saved as it came although converting was asked for. */
export type KeptReason =
  /** Converting would keep only its first frame. */
  | 'animated'
  /** Damaged, or of a type Chrome doesn't read (HEIC, TIFF). */
  | 'unreadable'
  /** More than D50's 160 MB once decoded, or beyond what Chrome can draw or write. */
  | 'too-large-to-convert'
  /** Only made smaller, it would keep its type: one Chrome doesn't write (GIF, AVIF, BMP, ICO). */
  | 'cannot-write'
  /** The worker crashed on it. */
  | 'convert-failed';

/** One image's work for the worker. */
export interface ConvertOrder {
  from: ImageType;
  to: WrittenType;
  maxSide: number;
  quality: number;
  background: string;
}

export interface ConvertRequest {
  bytes: Uint8Array<ArrayBuffer>;
  order: ConvertOrder;
}

export type ConvertAnswer =
  /** `was`: its size before, as shown: a photo's rotation is part of the new file. */
  | ({ kind: 'converted'; bytes: Uint8Array<ArrayBuffer>; was: ImageSize } & ImageSize)
  | { kind: 'kept'; reason: KeptReason };

export const convertRules = (
  settings: Pick<Settings, 'imageFormat' | 'imageMaxSide' | 'imageQuality' | 'jpegBackground'>,
): ConvertRules => ({
  format: settings.imageFormat,
  maxSide: settings.imageMaxSide,
  quality: settings.imageQuality,
  background: settings.jpegBackground,
});

/** Whether these rules change any image at all. */
export const converts = ({ format, maxSide }: ConvertRules): boolean =>
  format !== 'original' || maxSide > 0;

const isWritten = (type: ImageType): type is WrittenType =>
  type === 'jpeg' || type === 'png' || type === 'webp';

export type Conversion =
  /** `decoded`: the memory its pixels take. */
  { kind: 'order'; order: ConvertOrder; decoded: number } | { kind: 'kept'; reason: KeptReason };

/** What to do with one image; null to save its bytes exactly as they came (F11). */
export function conversionFor(
  bytes: Uint8Array,
  from: ImageType,
  rules: ConvertRules,
): Conversion | null {
  const to = rules.format === 'original' ? from : rules.format;
  if (to === from && rules.maxSide === 0) return null;
  const size = imageSize(bytes, from);
  if (size === null) return { kind: 'kept', reason: 'unreadable' };
  const { width, height } = size;
  if (to === from && Math.max(width, height) <= rules.maxSide) return null;
  if (!isWritten(to)) return { kind: 'kept', reason: 'cannot-write' };
  const decoded = width * height * 4;
  if (decoded > IMAGE_DECODED_BYTES) {
    return { kind: 'kept', reason: 'too-large-to-convert' };
  }
  const { maxSide, quality, background } = rules;
  return { kind: 'order', order: { from, to, maxSide, quality, background }, decoded };
}

/** The size it is drawn at: its own, or shrunk so that its longer side fits. */
export function fitWithin({ width, height }: ImageSize, maxSide: number): ImageSize {
  const longest = Math.max(width, height);
  if (maxSide === 0 || longest <= maxSide) return { width, height };
  const shrunk = (side: number): number => Math.max(1, Math.round((side * maxSide) / longest));
  return { width: shrunk(width), height: shrunk(height) };
}
