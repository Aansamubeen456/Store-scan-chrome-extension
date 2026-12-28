// When a ZIP part is full (docs/DESIGN.md §9.3; D49): before a file would take it past 1.9 GB or
// 10,000 files, it closes and the next one starts. Parts are what a resumed job keeps.
import { ZIP_PART_BYTES, ZIP_PART_FILES } from '../../shared/limits';

export interface PartLimits {
  bytes: number;
  files: number;
}

export const PART_LIMITS: PartLimits = { bytes: ZIP_PART_BYTES, files: ZIP_PART_FILES };

/** What a ZIP adds to a file: its headers, which name it twice, in at most 3 bytes a letter. */
const HEADERS_BYTES = 200;
const sizeInZip = (path: string, bytes: number): number => bytes + HEADERS_BYTES + path.length * 6;

export class PartSize {
  files = 0;
  bytes = 0;

  constructor(private readonly limits: PartLimits = PART_LIMITS) {}

  private sum(paths: readonly string[], bytes: number): number {
    return paths.reduce((total, path) => total + sizeInZip(path, bytes), 0);
  }

  /** Whether the same bytes under all of these names still fit. */
  fits(paths: readonly string[], bytes: number): boolean {
    return (
      this.files + paths.length <= this.limits.files &&
      this.bytes + this.sum(paths, bytes) <= this.limits.bytes
    );
  }

  /** Whether they would fit a part of their own. */
  fitsAlone(paths: readonly string[], bytes: number): boolean {
    return new PartSize(this.limits).fits(paths, bytes);
  }

  add(paths: readonly string[], bytes: number): void {
    this.files += paths.length;
    this.bytes += this.sum(paths, bytes);
  }

  clear(): void {
    this.files = 0;
    this.bytes = 0;
  }
}
