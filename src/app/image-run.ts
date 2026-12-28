// One run of an image job (SRS F9–F11; docs/DESIGN.md §9; D49–D51, D85), of a load's products or of a
// page. Every address is asked for once, as many at a time as its host's limiter lets through; the bytes decide what it is. Then it
// goes into the ZIP part being built, which counts as saved only once the whole part is on the disk;
// or it becomes a file of its own, saved when that file is (§9.4, §9.6). An image on a site we have
// no access to, or that the user leaves to Chrome, is downloaded by Chrome itself.
import { Budget, type Hold } from '../core/images/budget';
import {
  conversionFor,
  convertRules,
  type ConvertRules,
  type KeptReason,
} from '../core/images/convert';
import type { JobFiles } from '../core/images/files';
import {
  firstImageCursor,
  readImageCursor,
  unsaved,
  type ImageCopy,
  type ImageCursor,
  type ImageFile,
  type ImageItem,
  type ImageMade,
  type ImageReason,
  type ImageScope,
} from '../core/images/job';
import { firstFile, manifestCsv, savedPath } from '../core/images/manifest';
import { addressExtension, type NamingRules } from '../core/images/naming';
import { PartSize, type PartLimits } from '../core/images/part';
import { iconIn } from '../core/images/page-plan';
import { ImagePlanner } from '../core/images/plan';
import { chromeFile, chromeReason, isShutdown, stopsAll } from '../core/images/saves';
import { imageSize, type ImageSize } from '../core/images/size';
import { EXTENSIONS, imageTypeOf, MIME_TYPES, type ImageType } from '../core/images/type';
import type { Rewrite } from '../core/images/url-rules';
import type { JobReason } from '../core/jobs/job';
import type { Outcome } from '../core/net/limiter';
import { clampSettings, type Settings } from '../core/settings/schema';
import { SHOPIFY_IMAGE_CDN } from '../core/shopify/images';
import { exportChunks } from '../db/export';
import {
  clearPlan,
  countImageItems,
  FIRST_IMAGE_SEQ,
  imageItems,
  partItems,
  plannedImages,
  restartPart,
  savePart,
  skipRest,
  writeItems,
  writePlan,
  type JobStart,
} from '../db/images';
import type { StoreScanDb } from '../db/open';
import { logDiagnostic } from '../platform/diagnostics';
import {
  downloadOutcome,
  saveAddress,
  type saveFile,
  type SaveOutcome,
} from '../platform/downloads';
import { mayWrite } from '../platform/folder';
import {
  CDN_REQUESTS_MAX,
  IMAGE_HELD_BYTES,
  IMAGE_MEMORY_BYTES,
  IMAGE_SAVE_EVERY,
  IMAGE_SAVE_EVERY_MS,
  IMAGES_FAILING_MAX,
  SVG_MAX_CHARS,
} from '../shared/limits';
import type { ImageConverters } from './convert';
import {
  chosenFolder,
  downloadsFolder,
  folderReason,
  inDownloadTurn,
  newFolder,
  type Destination,
} from './destination';
import { drawnSize, type Drawings } from './drawings';
import {
  filesOf,
  reportCancelled,
  reportFile,
  reportInput,
  wholeManifest,
  type EndedJob,
  type ImageSource,
} from './image-report';
import type { JobContext, JobOutcome } from './jobs';
import { asOtherSite, concurrencyFor, pinCeiling, storeRequest } from './net';
import type { StoreRequestOptions } from './net';
import type { BlobRead } from './page-images';
import type { SiteAccess } from './site-access';
import { PAUSED } from './snapshot-load';
import { ZipFailed, ZipFile } from './zip';

export interface ImageDeps {
  db: StoreScanDb;
  /** The panel's record of the click's store access (§12.3): the store's own `/cdn/` needs it. */
  access: { hasEnded(origin: string): boolean };
  /** Access to other sites (§12.2). */
  sites: Pick<SiteAccess, 'use' | 'readable' | 'follow'>;
  /** Cleans SVG drawings, and turns them into pictures (F10, F11). */
  drawings: Drawings;
  /** Reads an image that exists only in its page (F10 `blob:`). */
  readBlob(url: string, signal: AbortSignal): Promise<BlobRead>;
  extensionVersion: string;
  /** The rest is for tests; the panel uses the real ones. */
  request?: (url: string, options: StoreRequestOptions) => Promise<Outcome>;
  save?: typeof saveFile;
  saveAddress?: typeof saveAddress;
  lookUp?: typeof downloadOutcome;
  deleteFile?: (downloadId: number) => Promise<boolean>;
  startWorker?: () => Worker;
  startImageWorker?: () => Worker;
  pinCeiling?: typeof pinCeiling;
  partLimits?: PartLimits;
  now?: () => number;
  /** A run paused itself: the panel may resume it once by itself (§5.6). */
  onSelfPause?(jobId: string, reason: JobReason, until: number | null): void;
}

export const namingRules = (
  settings: Pick<Settings, 'imageFolders' | 'fileNames' | 'nameTemplate'>,
  pathMax?: number,
): NamingRules => ({
  folders: settings.imageFolders,
  names: settings.fileNames,
  template: settings.nameTemplate,
  ...(pathMax === undefined ? {} : { pathMax }),
});

/** Shared by every image job of the panel (D50). */
const budget = new Budget(IMAGE_MEMORY_BYTES);

/** Images read from the database at a time. */
const BATCH = 200;

/** Maybe not the image's own fault: several in a row pause the job instead of failing them all. */
const MAYBE_ALL: ReadonlySet<ImageReason> = new Set([
  'server-error',
  'network-error',
  'timeout',
  'not-written',
]);

/** An image as it is saved. */
interface Ready {
  kind: 'ready';
  type: ImageType;
  bytes: Uint8Array<ArrayBuffer>;
  size?: ImageSize;
  made?: ImageMade;
  kept?: KeptReason;
}

interface NotSaved {
  kind: 'not-saved';
  reason: ImageReason;
  declared?: string;
  code?: string;
}

type Got =
  | { kind: 'image'; type: ImageType; bytes: Uint8Array<ArrayBuffer> }
  | NotSaved
  | { kind: 'pause'; reason: JobReason; until: number | null }
  /** S5, S6: nothing more is asked for. */
  | { kind: 'stop' }
  | { kind: 'cancelled' };

/** What an address gave, made ready to be saved. */
type Result = Ready | Exclude<Got, { kind: 'image' }>;

const failed = (reason: ImageReason, code?: string): NotSaved => ({
  kind: 'not-saved',
  reason,
  ...(code === undefined ? {} : { code }),
});

const notAnImage = (declared: string): NotSaved => ({
  kind: 'not-saved',
  reason: 'not-an-image',
  declared: declared.split(';')[0]?.trim().slice(0, 100) ?? '',
});

/** The bytes decide what a file is, with the type it was sent as (D51). */
function readFile(bytes: Uint8Array<ArrayBuffer>, contentType: string): Got {
  const type = imageTypeOf(bytes, contentType);
  return type === null ? notAnImage(contentType) : { kind: 'image', type, bytes };
}

/** What an answer means for one image. `ownHost`: it came from the store itself, not a CDN. */
function readImage(outcome: Outcome, ownHost: boolean, now: number): Got {
  switch (outcome.kind) {
    case 'image-file':
      return readFile(outcome.bytes, outcome.contentType);
    case 'paused':
      return { kind: 'pause', reason: 'store-limiting', until: outcome.until };
    case 'rate-limited':
      return { kind: 'pause', reason: 'store-limiting', until: now + outcome.retryAfterMs };
    case 'offline':
      return { kind: 'pause', reason: 'offline', until: null };
    case 'access-ended':
      return { kind: 'pause', reason: 'access-ended', until: null };
    case 'cancelled':
      return { kind: 'cancelled' };
    case 'challenge':
    case 'blocked':
      return { kind: 'stop' };
    case 'password':
      return ownHost ? { kind: 'stop' } : failed('refused');
    case 'refused':
    case 'not-available':
    case 'redirected':
    case 'too-large':
    case 'server-error':
    case 'network-error':
    case 'timeout':
      return failed(outcome.kind);
    case 'failed':
      return failed(outcome.last);
    case 'unexpected-page':
    case 'html':
      return notAnImage('text/html');
    case 'unexpected-answer':
    case 'json':
    case 'xml':
    case 'image':
      return notAnImage('');
  }
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** What is noted of an image that arrived, as it is saved. */
const factsOf = ({ type, bytes, size, made, kept }: Ready, sha: string): Partial<ImageItem> => ({
  type,
  bytes: bytes.byteLength,
  sha256: sha,
  ...(size === undefined ? {} : { size }),
  ...(made === undefined ? {} : { made }),
  ...(kept === undefined ? {} : { kept }),
});

/** An error's name: the ZIP worker's own, where that is where it happened. */
const nameOf = (error: unknown): string =>
  error instanceof ZipFailed ? error.reason : error instanceof DOMException ? error.name : '';

type Items = Parameters<typeof writePlan>[0];

export class ImageRun {
  private readonly now: () => number;
  private readonly files: JobFiles;
  private readonly size: PartSize;
  private readonly zip: ZipFile;
  private readonly jobId: string;
  private readonly settings: Settings;
  private readonly rules: ConvertRules;
  /** Stops the fetching without stopping the job: its part is still saved. */
  private readonly halt = new AbortController();
  private readonly fetching: AbortSignal;
  /** Chrome's own downloads go on while the job is paused, and are looked up when it resumes. */
  private readonly chrome = new AbortController();
  private dest: Destination;
  /** The ZIP being written straight into the chosen folder. */
  private openFile: string | null = null;
  /** The other sites we can read; Chrome downloads what is on the rest (F11). */
  private readable: ReadonlySet<string> = new Set();
  /** Other sites that refused everything (a bot check): not asked again by this run. */
  private readonly closed = new Set<string>();
  private lost: string | null = null;
  private cursor: ImageCursor;
  private done = 0;
  private paused: { reason: JobReason; until: number | null } | null = null;
  private stoppedByStore = false;
  /** Everything that touches the part being built, and everything saved, one after the other. */
  private writing: Promise<unknown> = Promise.resolve();
  private saving: Promise<unknown> = Promise.resolve();
  private settled: ImageItem[] = [];
  private savedAt = 0;
  private saveLater: ReturnType<typeof setTimeout> | undefined;
  /** Images read from the database, those in work or not saved yet, and whether any are left. */
  private queue: ImageItem[] = [];
  private readonly inHand = new Set<number>();
  private filling: Promise<void> | null = null;
  private noneLeft = false;
  /** Images in a row that didn't work out: failed only once another one gets through. */
  private unanswered: ImageItem[] = [];
  /** "Store once": the file that holds these bytes already, or will in a moment. */
  private readonly bySha = new Map<string, Promise<{ seq: number; file: ImageFile } | null>>();
  /** Whether images with the same bytes are saved once: always for a page's (F10). */
  private readonly once: boolean;
  /** Whether each URL rule works, as its first image shows: the others wait for that (F10). */
  private readonly trials = new Map<string, Promise<boolean>>();
  /** Files that hold many icons: asked for once, whichever of them are saved. */
  private readonly iconFiles = new Map<string, Promise<Got>>();

  constructor(
    private readonly deps: ImageDeps,
    private readonly ctx: JobContext,
    private readonly scope: ImageScope,
    private readonly source: ImageSource,
    private readonly start: JobStart,
    private readonly converters: ImageConverters,
  ) {
    this.now = deps.now ?? Date.now;
    this.jobId = ctx.job.id;
    // A job saved before a setting existed has its default.
    this.settings = clampSettings(ctx.job.settings);
    this.rules = convertRules(this.settings);
    this.once = scope.page !== undefined || this.settings.duplicateImages === 'storeOnce';
    this.cursor = readImageCursor(ctx.job.cursor) ?? firstImageCursor();
    this.files = filesOf(ctx.job, scope, source, start.folder !== undefined);
    this.dest = downloadsFolder(this.files.folder, deps.save);
    this.size = new PartSize(deps.partLimits);
    this.zip = new ZipFile(deps.startWorker);
    this.fetching = AbortSignal.any([ctx.signal, this.halt.signal]);
    this.fetching.addEventListener('abort', () => {
      this.chrome.abort(ctx.signal.aborted ? ctx.signal.reason : 'user-paused');
    });
  }

  /** Access to other sites was taken away while the job runs (§12.2). */
  lostAccess(origins: readonly string[]): void {
    const lost = origins.find((origin) => this.readable.has(origin));
    if (lost === undefined || this.halted()) return;
    this.lost = new URL(lost).host;
    this.pauseWith('site-access-removed', null);
  }

  /** Pause, from the user: what is in the part being built is saved first. */
  pauseSoon(): void {
    this.pauseWith('user-paused', null);
  }

  async run(): Promise<JobOutcome> {
    const pin = this.deps.pinCeiling ?? pinCeiling;
    const others = (this.scope.sites?.origins ?? []).map((origin) => new URL(origin).host);
    others.forEach(asOtherSite);
    const unpin = [SHOPIFY_IMAGE_CDN, new URL(this.source.origin).host, ...others].map((host) =>
      pin(host, concurrencyFor(host, this.settings)),
    );
    try {
      if (!(await this.settleIn())) return PAUSED;
      return await this.work();
    } catch (error) {
      if (this.ctx.signal.aborted) return PAUSED;
      const reason = this.pauseReasonOf(error);
      if (reason === null) throw error;
      await this.ctx.pause(reason);
      return PAUSED;
    } finally {
      clearTimeout(this.saveLater);
      this.zip.drop();
      if (this.openFile !== null) await this.dest.discard(this.openFile).catch(() => undefined);
      for (const undo of unpin) undo();
      if (this.ctx.signal.reason === 'user-cancelled') {
        await reportCancelled(this.deps, this.ended(), this.dest);
      }
    }
  }

  /** An error Resume may get past: a full disk, a folder that is gone, a worker that crashed. */
  private pauseReasonOf(error: unknown): JobReason | null {
    const name = nameOf(error);
    if (name === 'QuotaExceededError') return 'disk-full';
    const byFolder = this.start.folder === undefined ? null : stopsAll(folderReason(name));
    if (byFolder !== null) return byFolder;
    if (!(error instanceof ZipFailed)) return null;
    logDiagnostic({ area: 'jobs', code: 'images.worker-failed', detail: error.reason });
    return 'worker-crashed';
  }

  private ended(): EndedJob {
    const { ctx, scope, source, cursor, files } = this;
    return {
      job: ctx.job,
      scope,
      source,
      cursor,
      files,
      chosenFolder: this.start.folder !== undefined,
      unwritten: this.settled,
    };
  }

  /** Finds the job's folder and the sites it may read; false when it has to wait for the user. */
  private async settleIn(): Promise<boolean> {
    const { folder: root } = this.start;
    let folder: string | undefined;
    if (root !== undefined) {
      if (!(await mayWrite(root))) {
        await this.ctx.pause('folder-unavailable');
        return false;
      }
      folder =
        this.cursor.folder ??
        this.scope.retry?.folder ??
        (await newFolder(root, this.files.folder));
      this.dest = chosenFolder(root, folder);
    }
    this.readable = await this.deps.sites.readable(this.scope.sites?.origins ?? []);
    if (this.cursor.place !== this.dest.folder || this.cursor.lost !== undefined) {
      await this.save(({ lost: _found, ...cursor }) => ({
        ...cursor,
        place: this.dest.folder,
        ...(folder === undefined ? {} : { folder }),
      }));
    }
    return true;
  }

  private async work(): Promise<JobOutcome> {
    if (!this.cursor.planned) {
      const planned = await this.plan();
      if (!planned) return { state: 'failed', reason: 'data-deleted' };
    } else {
      await this.carryOn();
    }
    const left = await countImageItems(this.deps.db, this.jobId, 'planned');
    this.done = this.cursor.total - left;
    if (!this.halted()) await this.fetchAll();
    if (this.ctx.signal.aborted) return PAUSED;
    return this.paused === null ? this.finish() : this.pauseNow();
  }

  private halted(): boolean {
    return this.fetching.aborted;
  }

  private pauseWith(reason: JobReason, until: number | null): void {
    this.paused = { reason, until };
    this.halt.abort(reason);
  }

  /** What is already here is kept: the part is saved as it is, then the job pauses. */
  private async pauseNow(): Promise<JobOutcome> {
    if (this.size.files > 0) await this.deliver(false);
    if (this.ctx.signal.aborted || this.paused === null) return PAUSED;
    const { reason, until } = this.paused;
    const { lost } = this;
    if (lost !== null) await this.save((cursor) => ({ ...cursor, lost }));
    await this.ctx.pause(reason);
    if (reason !== 'user-paused') this.deps.onSelfPause?.(this.jobId, reason, until);
    return PAUSED;
  }

  /** Writes one item per address, with every path it will have; false if the choice is gone. */
  private async plan(): Promise<boolean> {
    const { db } = this.deps;
    const { snapshotId, kind, loose, retry, sites } = this.scope;
    if (retry !== undefined || snapshotId === undefined) {
      // Its images came with it, their paths given already.
      const planned = await countImageItems(db, this.jobId, 'planned');
      await this.save((cursor) => ({ ...cursor, planned: true, total: planned }));
      return true;
    }
    const ids = kind === 'all' || kind === 'collection' ? null : this.start.productIds;
    if (ids === undefined) return false;
    await clearPlan(db, this.jobId);
    const planner = new ImagePlanner(
      this.source.origin,
      namingRules(this.settings, loose === true ? this.files.pathMax : undefined),
      FIRST_IMAGE_SEQ,
      sites !== undefined,
    );
    let total = 0;
    let missing = 0;
    for await (const chunk of exportChunks(db, snapshotId, ids)) {
      if (this.halted()) return true;
      const step = planner.add(chunk.products.map(({ product }) => product));
      total += step.created.length;
      missing += chunk.missing;
      await this.save(
        (cursor) => ({ ...cursor, total, missing }),
        (items) => writePlan(items, this.jobId, step),
      );
    }
    await this.save((cursor) => ({ ...cursor, planned: true }));
    return true;
  }

  /** A resumed job: a part Chrome finished saving meanwhile is kept, any other starts again. */
  private async carryOn(): Promise<void> {
    const { delivering, part } = this.cursor;
    if (delivering !== undefined && delivering.part === part) {
      const look = this.deps.lookUp ?? downloadOutcome;
      const outcome = await look(delivering.downloadId, this.ctx.signal);
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'saved') await this.partSaved(outcome.name);
    }
    if (this.scope.loose !== true) {
      await restartPart(this.deps.db, this.jobId, this.cursor.part);
    }
    if (!this.once) return;
    for await (const item of imageItems(this.deps.db, this.jobId)) {
      const { seq, status, sha256: sha, sameAs } = item;
      if (status !== 'saved' || sha === undefined || sameAs !== undefined) continue;
      const file = firstFile(item);
      if (file !== null) this.bySha.set(sha, Promise.resolve({ seq, file }));
    }
  }

  private async fetchAll(): Promise<void> {
    const lanes = Array.from({ length: CDN_REQUESTS_MAX }, () => this.lane());
    const ends = await Promise.allSettled(lanes);
    for (const end of ends) if (end.status === 'rejected') throw end.reason;
    if (this.ctx.signal.aborted) return;
    // The last ones without an answer: nothing came after them. A pausing job tries them again.
    if (this.paused === null && !this.stoppedByStore)
      await this.inTurn(() => this.failUnanswered());
    await this.save((cursor) => cursor);
  }

  private async lane(): Promise<void> {
    try {
      while (!this.halted()) {
        const item = await this.next();
        if (item === null) return;
        const hold = await budget.take(IMAGE_HELD_BYTES, this.fetching);
        if (hold === null) return;
        try {
          await this.one(item, hold);
        } finally {
          hold.release();
        }
      }
    } catch (error) {
      this.halt.abort('failed');
      throw error;
    }
  }

  private async next(): Promise<ImageItem | null> {
    for (;;) {
      const item = this.queue.shift();
      if (item !== undefined) return item;
      if (this.noneLeft) return null;
      this.filling ??= this.fill().finally(() => {
        this.filling = null;
      });
      await this.filling;
    }
  }

  private async fill(): Promise<void> {
    const rows = await plannedImages(this.deps.db, this.jobId, BATCH + this.inHand.size);
    const fresh = rows.filter(({ seq }) => !this.inHand.has(seq));
    this.noneLeft = fresh.length === 0;
    for (const { seq } of fresh) this.inHand.add(seq);
    this.queue.push(...fresh);
  }

  private async one(item: ImageItem, hold: Hold): Promise<void> {
    const rule = item.byChrome === true ? undefined : item.rewrite;
    const byChrome = item.byChrome === true || !this.canRead(item.url);
    const why = rule === undefined ? null : this.whyNot(rule);
    if (byChrome && (rule === undefined || why !== null)) {
      hold.resize(0);
      const about = rule === undefined || why === null ? {} : { rewrite: { ...rule, how: why } };
      return this.fromChrome({ ...item, ...about });
    }
    let next = await this.lookBack(item);
    if (next === null) return;
    if (rule !== undefined) {
      const { result, how } = await this.byRule(next, rule, hold);
      next = { ...next, rewrite: { ...rule, how } };
      if (result !== null) return this.finishOne(next, result);
      if (byChrome) {
        hold.resize(0);
        return this.fromChrome(next);
      }
    }
    const got = await this.get(next, this.otherSite(next.url));
    return this.finishOne(next, await this.resultOf(got, next, hold));
  }

  /** Whether Store Scan may ask for an address itself. */
  private canRead(url: string): boolean {
    const site = this.otherSite(url);
    return site === null || this.readable.has(site);
  }

  /** Why an address a URL rule made isn't asked for; null when it may be. */
  private whyNot({ id, url, how }: Rewrite): 'no-access' | 'dropped' | null {
    if (how === 'no-access' || !this.canRead(url)) return 'no-access';
    return this.cursor.dropped?.includes(id) === true ? 'dropped' : null;
  }

  /**
   * The address a URL rule made (F10). Its first image shows whether the rule works at all: if it
   * doesn't, no other image is asked for twice. `result`: null when the page's own address is next.
   */
  private async byRule(
    item: ImageItem,
    rule: Rewrite,
    hold: Hold,
  ): Promise<{ result: Result | null; how: NonNullable<Rewrite['how']> }> {
    const { id, url } = rule;
    const why = this.whyNot(rule);
    if (why !== null) return { result: null, how: why };
    const trial = this.trials.get(id);
    if (trial !== undefined && !(await trial)) return { result: null, how: 'dropped' };
    let tell: (works: boolean) => void = () => undefined;
    if (trial === undefined) this.trials.set(id, new Promise((resolve) => (tell = resolve)));
    let works = true;
    try {
      const got = await this.fetch(url, this.otherSite(url));
      const result = await this.resultOf(got, item, hold);
      if (result.kind !== 'not-saved') return { result, how: 'used' };
      // One that is over the limit (F10) is there: the rule leads to the right place.
      works = result.reason === 'too-large';
      if (trial === undefined && !works) {
        await this.save((cursor) => ({ ...cursor, dropped: [...(cursor.dropped ?? []), id] }));
      }
      return { result: null, how: 'failed' };
    } finally {
      tell(works);
    }
  }

  private async resultOf(got: Got, item: ImageItem, hold: Hold): Promise<Result> {
    if (got.kind !== 'image') return got;
    return (await this.ready(got, item, hold)) ?? { kind: 'cancelled' };
  }

  private async finishOne(item: ImageItem, result: Result): Promise<void> {
    switch (result.kind) {
      case 'cancelled':
        return;
      case 'pause':
        return this.pauseWith(result.reason, result.until);
      case 'stop':
        this.stoppedByStore = true;
        this.halt.abort('stopped-by-store');
        return;
      case 'not-saved':
        return this.failOne(item, result);
      case 'ready': {
        const sha = await sha256(result.bytes);
        if (this.scope.loose === true) return this.putSingle(item, result, sha);
        return this.inTurn(async () => {
          await this.failUnanswered();
          await this.put(item, result, sha);
        });
      }
    }
  }

  private failOne(item: ImageItem, { kind: _failed, ...why }: NotSaved): Promise<void> {
    const { copies } = item;
    return this.inTurn(() =>
      this.notSaved({
        ...unsaved(item),
        status: 'failed',
        ...why,
        ...(copies === undefined ? {} : { copies }),
      }),
    );
  }

  /** Converts or shrinks an image where the user asked for it; null when stopped meanwhile. */
  private async ready(
    { type, bytes }: Extract<Got, { kind: 'image' }>,
    item: ImageItem,
    hold: Hold,
  ): Promise<Ready | NotSaved | null> {
    const received = bytes.byteLength;
    hold.resize(received);
    if (type === 'svg') return this.drawing(bytes, iconIn(item));
    const size = this.scope.page === undefined ? null : imageSize(bytes, type);
    const asIs: Ready = { kind: 'ready', type, bytes, ...(size === null ? {} : { size }) };
    const conversion = conversionFor(bytes, type, this.rules);
    if (conversion === null) return asIs;
    if (conversion.kind === 'kept') return { ...asIs, kept: conversion.reason };
    // The worker gets a copy.
    hold.resize(received * 2);
    const answer = await this.converters.convert(bytes, conversion, this.fetching);
    if (answer === null) return null;
    if (answer.kind === 'kept') {
      hold.resize(received);
      return { ...asIs, kept: answer.reason };
    }
    const { was, width, height } = answer;
    hold.resize(answer.bytes.byteLength);
    return {
      kind: 'ready',
      type: conversion.order.to,
      bytes: answer.bytes,
      made: { from: type, bytes: received, was, is: { width, height } },
    };
  }

  /** A drawing is never saved as it came: cleaned, or drawn as the picture asked for (F10, F11). */
  private async drawing(
    received: Uint8Array<ArrayBuffer>,
    icon: string | null,
  ): Promise<Ready | NotSaved> {
    const { drawings } = this.deps;
    if (received.byteLength > SVG_MAX_CHARS) return failed('svg-too-large');
    const cleaned = drawings.clean(new TextDecoder().decode(received), icon ?? undefined);
    if (cleaned.kind === 'refused') return failed(cleaned.reason);
    const { size } = cleaned;
    const asIs: Ready = {
      kind: 'ready',
      type: 'svg',
      bytes: new TextEncoder().encode(cleaned.text),
      ...(size === null || this.scope.page === undefined ? {} : { size }),
    };
    const { format, quality, background } = this.rules;
    // A drawing has no pixels to have fewer of.
    if (format === 'original') return asIs;
    const drawnAt = drawnSize(cleaned, this.rules);
    if (drawnAt === null) return { ...asIs, kept: 'too-large-to-convert' };
    const drawn = await drawings.draw(cleaned.text, {
      to: format,
      quality,
      background,
      ...drawnAt,
    });
    if (drawn === null) return { ...asIs, kept: 'unreadable' };
    return {
      kind: 'ready',
      type: format,
      bytes: drawn,
      made: { from: 'svg', bytes: received.byteLength, was: size ?? drawnAt, is: drawnAt },
    };
  }

  /** The image itself: from the page that holds it, from a file of icons, or from its address. */
  private async get(item: ImageItem, site: string | null): Promise<Got> {
    const { url, held } = item;
    if (held !== undefined) {
      return readFile(new Uint8Array(await held.arrayBuffer()), held.type);
    }
    if (url.startsWith('blob:')) {
      const read = await this.deps.readBlob(url, this.fetching);
      if (this.fetching.aborted) return { kind: 'cancelled' };
      if (read === 'gone') return failed('page-gone');
      return read === 'too-large'
        ? failed('page-too-large')
        : readFile(read.bytes, read.contentType);
    }
    if (iconIn(item) === null) return this.fetch(url, site);
    const file = url.replace(/#.*$/s, '');
    const known = this.iconFiles.get(file);
    if (known !== undefined) return known;
    const got = this.fetch(file, site);
    this.iconFiles.set(file, got);
    // Only a file that came is kept: another try may get it.
    const { kind } = await got;
    if (kind !== 'image') this.iconFiles.delete(file);
    return got;
  }

  /** The site an image is on, if that isn't the store's own or Shopify's image CDN. */
  private otherSite(url: string): string | null {
    const { origin } = new URL(url);
    return this.scope.sites?.origins.includes(origin) === true ? origin : null;
  }

  private async fetch(url: string, site: string | null): Promise<Got> {
    const { origin } = this.source;
    const from = new URL(url).origin;
    if (this.closed.has(from)) return failed('refused');
    const ownHost = from === origin;
    const accessEnded = (): boolean => ownHost && this.deps.access.hasEnded(origin);
    if (accessEnded()) return { kind: 'pause', reason: 'access-ended', until: null };
    const outcome = await (this.deps.request ?? storeRequest)(url, {
      expect: 'image-file',
      signal: this.fetching,
      // One larger than this waits for the user: the ended job offers it (F10, F14).
      maxBytes: this.settings.askBeforeFileMb * 1_000_000,
      accessEnded,
    });
    const isPage = this.scope.page !== undefined;
    // F10 "Images that refuse our request": what the user can do about it differs.
    if (isPage && outcome.kind === 'password') return failed('refused', 'SIGN_IN');
    if (isPage && outcome.kind === 'refused') return failed('refused', 'OUTSIDE');
    const got = readImage(outcome, ownHost, this.now());
    if (got.kind !== 'stop' || (site === null && !isPage)) return got;
    // Another site's bot check ends what is asked of that site, not the job (S6).
    this.closed.add(from);
    return failed('refused');
  }

  /**
   * One at a time: writing into the part, saving it, and noting what became of an image.
   * `onDisk`: its file is there, so it is noted even while the job pauses or is cancelled.
   */
  private inTurn(work: () => Promise<void>, onDisk = false): Promise<void> {
    const turn = this.writing.then(() => (this.halted() && !onDisk ? undefined : work()));
    this.writing = turn.catch(() => undefined);
    return turn;
  }

  /** `item`: as it will be listed. */
  private async notSaved(item: ImageItem): Promise<void> {
    if (item.reason !== undefined && MAYBE_ALL.has(item.reason)) {
      this.unanswered.push(item);
      // Not these images' fault: the job pauses, and Resume tries them again.
      if (this.unanswered.length >= IMAGES_FAILING_MAX) {
        const written = item.reason === 'not-written';
        this.pauseWith(written ? 'download-failed' : 'images-unreachable', null);
      }
      return;
    }
    await this.failUnanswered();
    await this.settle({ ...item, part: this.cursor.part });
  }

  private async failUnanswered(): Promise<void> {
    for (const item of this.unanswered.splice(0)) {
      await this.settle({ ...item, part: this.cursor.part });
    }
  }

  /** Notes something about an image that isn't settled yet, at once (§9.6). */
  private note(item: ImageItem): Promise<void> {
    const noted = this.save(
      (cursor) => cursor,
      (items) => {
        writeItems(items, this.jobId, [item]);
        return Promise.resolve();
      },
    );
    noted.catch(() => undefined);
    return noted;
  }

  /**
   * A single file Chrome was still saving when the panel closed (V60) is looked up, never saved
   * twice. Null when that settles the image; otherwise it is fetched again, for what is missing.
   */
  private async lookBack(item: ImageItem): Promise<ImageItem | null> {
    if (item.copies === undefined) return item;
    const copies = [...item.copies];
    for (const [at, { path, downloadId, name }] of copies.entries()) {
      if (name !== undefined || downloadId === undefined) continue;
      const found = await (this.deps.lookUp ?? downloadOutcome)(downloadId, this.chrome.signal);
      if (found.kind === 'cancelled') return null;
      copies[at] = found.kind === 'saved' ? { path, downloadId, name: found.name } : { path };
    }
    if (copies.some(({ name }) => name === undefined)) return { ...item, copies };
    await this.inTurn(() => this.settleSingles({ ...item, copies }), true);
    return null;
  }

  /** All its files are on the disk. */
  private async settleSingles(item: ImageItem): Promise<void> {
    await this.failUnanswered();
    const [first] = item.copies ?? [];
    const one = first !== undefined && item.places.length > (item.copies?.length ?? 0);
    const { held: _saved, ...rest } = item;
    await this.settle({
      ...rest,
      status: 'saved',
      part: this.cursor.part,
      ...(one ? { file: { path: savedPath(first) } } : {}),
    });
  }

  /** Saves an image as files of its own (F11): one for each place, or one for them all. */
  private async putSingle(item: ImageItem, ready: Ready, sha: string): Promise<void> {
    const { once } = this;
    const { seq, places, copies: had = [] } = item;
    const { type, bytes } = ready;
    const known: ImageItem = { ...unsaved(item), status: 'planned', ...factsOf(ready, sha) };
    let found: (file: { seq: number; file: ImageFile } | null) => void = () => undefined;
    if (once) {
      // Another image with the same bytes may be on its way to the disk right now.
      for (let same = this.bySha.get(sha); same !== undefined; same = this.bySha.get(sha)) {
        const other = await same;
        if (other === null) continue;
        const { file, seq: sameAs } = other;
        return this.inTurn(async () => {
          await this.failUnanswered();
          const { held: _saved, ...rest } = known;
          await this.settle({ ...rest, status: 'saved', part: this.cursor.part, file, sameAs });
        }, true);
      }
      this.bySha.set(sha, new Promise((resolve) => (found = resolve)));
    }
    let settled: { seq: number; file: ImageFile } | null = null;
    try {
      const paths = places.map(({ path }) => `${path}${EXTENSIONS[type]}`);
      const copies = (once ? paths.slice(0, 1) : paths).map(
        (path): ImageCopy =>
          had.find((copy) => copy.path === path && copy.name !== undefined) ?? { path },
      );
      const file = new Blob([bytes], { type: MIME_TYPES[type] });
      for (const [at, { path, name }] of copies.entries()) {
        if (name !== undefined) continue;
        let noted: Promise<void> = Promise.resolve();
        const outcome = await this.dest.save(file, path, this.ctx.signal, (downloadId) => {
          copies[at] = { path, downloadId };
          noted = this.note({ ...known, copies: [...copies] });
        });
        await noted;
        if (outcome.kind === 'cancelled') return;
        if (outcome.kind === 'interrupted') {
          return await this.notWritten({ ...unsaved(item), copies }, outcome.reason, false);
        }
        copies[at] = { ...copies[at], path, name: outcome.name };
      }
      const [first] = copies;
      if (first !== undefined) settled = { seq, file: { path: savedPath(first) } };
      await this.inTurn(() => this.settleSingles({ ...known, copies }), true);
    } finally {
      if (once && settled === null) this.bySha.delete(sha);
      found(settled);
    }
  }

  /** A single file Chrome or the disk didn't take: the image's own fault, or everyone's. */
  private async notWritten(
    item: Omit<ImageItem, 'status'>,
    code: string,
    asked: boolean,
  ): Promise<void> {
    if (isShutdown(code)) return;
    const all = stopsAll(code);
    if (all !== null) return this.pauseWith(all, null);
    logDiagnostic({ area: 'jobs', code: 'images.download-failed', detail: code });
    // Those that are there stay noted beside those that aren't: another go saves only the rest.
    const { copies = [], ...rest } = item;
    const some = copies.some(({ name }) => name !== undefined);
    const left = copies.map((copy) => (copy.name === undefined ? { path: copy.path } : copy));
    const why = asked ? chromeReason(code) : { reason: 'not-written' as const, code };
    return this.inTurn(() =>
      this.notSaved({
        ...rest,
        ...(some ? { copies: left } : {}),
        status: 'failed',
        ...why,
      }),
    );
  }

  /**
   * Chrome downloads an address itself, as right-click "Save image as" does (F11, §9.6): one file,
   * however many products use it. What it is can only be read afterwards.
   */
  private async fromChrome(item: ImageItem): Promise<void> {
    const { url, places, copies } = item;
    const [place] = places;
    if (place === undefined) return;
    const about = { ...unsaved(item), byChrome: true as const };
    const { signal } = this.chrome;
    const path = `${place.path}${addressExtension(url)}`;
    let copy: ImageCopy = copies?.[0] ?? { path };
    let noted: Promise<void> = Promise.resolve();
    const outcome = await inDownloadTurn(signal, async () => {
      if (copy.downloadId !== undefined) {
        const found = await (this.deps.lookUp ?? downloadOutcome)(copy.downloadId, signal);
        if (found.kind !== 'interrupted') return found;
      }
      const name = `${this.files.folder}/${path}`;
      return (this.deps.saveAddress ?? saveAddress)(url, name, signal, (downloadId) => {
        copy = { path, downloadId };
        noted = this.note({ ...about, status: 'planned', copies: [copy] });
      });
    });
    await noted;
    if (outcome.kind === 'cancelled') return;
    if (outcome.kind === 'interrupted') return this.notWritten(about, outcome.reason, true);
    copy = { ...copy, name: outcome.name };
    const file = chromeFile(outcome.type ?? '');
    const bytes = outcome.bytes === undefined ? {} : { bytes: outcome.bytes };
    if (file.kind === 'other') {
      const { reason } = file;
      return this.inTurn(async () => {
        await this.failUnanswered();
        await this.settle({
          ...about,
          ...bytes,
          copies: [copy],
          status: 'failed',
          reason,
          declared: outcome.type ?? '',
          part: this.cursor.part,
        });
      }, true);
    }
    const type = file.type === undefined ? {} : { type: file.type };
    return this.inTurn(
      () => this.settleSingles({ ...about, ...bytes, ...type, copies: [copy], status: 'planned' }),
      true,
    );
  }

  /** Writes an image into the part being built, closing that one first if it is full. */
  private async put(planned: ImageItem, ready: Ready, sha: string): Promise<void> {
    const { once } = this;
    const { seq, places } = planned;
    const { type, bytes } = ready;
    const item: ImageItem = { ...unsaved(planned), status: 'in-part', ...factsOf(ready, sha) };
    const same = once ? await this.bySha.get(sha) : undefined;
    if (same !== undefined && same !== null) {
      await this.settle({ ...item, part: this.cursor.part, file: same.file, sameAs: same.seq });
      return;
    }
    const all = places.map(({ path }) => `${path}${EXTENSIONS[type]}`);
    // More copies than a whole part holds: one file, and the manifest says where it is.
    const single = all.length > 1 && (once || !this.size.fitsAlone(all, bytes.byteLength));
    const paths = single ? all.slice(0, 1) : all;
    if (this.size.files > 0 && !this.size.fits(paths, bytes.byteLength)) {
      if (!(await this.deliver(false))) return;
    }
    const { part } = this.cursor;
    if (this.size.files === 0) await this.openPart();
    this.size.add(paths, bytes.byteLength);
    // Last: the bytes move to the worker.
    await this.zip.add(paths, bytes);
    const file: ImageFile = { part, path: paths[0] ?? '' };
    if (once) this.bySha.set(sha, Promise.resolve({ seq, file }));
    await this.settle({ ...item, part, ...(single ? { file } : {}) });
  }

  /** In a chosen folder, a part is written straight into its file (§9.4). */
  private async openPart(): Promise<void> {
    const name = this.files.zip(this.cursor.part, false);
    const file = await this.dest.open(name);
    if (file === null) return;
    this.openFile = name;
    await this.zip.open(file);
  }

  /** Ends the part being built and has it saved; false when the job can't go on. */
  private async deliver(last: boolean): Promise<boolean> {
    const { part } = this.cursor;
    await this.save((cursor) => cursor);
    if (this.settings.imageManifest) {
      await this.zip.addText(this.files.manifest(part, last), await this.manifest(part, last));
    }
    const file = await this.zip.close();
    this.size.clear();
    const name = this.files.zip(part, last);
    if (file !== null) return this.handOver(file, name);
    // Written straight into the chosen folder.
    this.openFile = null;
    await this.partSaved(name);
    return true;
  }

  private async manifest(part: number, last: boolean): Promise<string> {
    return manifestCsv(
      await partItems(this.deps.db, this.jobId, part),
      (number) => this.files.zip(number, last && number === part),
      this.settings.analysisSeparator,
      this.scope.page,
    );
  }

  /** Saves a part's file. A download is noted at once: it outlives the panel (V60). */
  private async handOver(file: Blob, name: string): Promise<boolean> {
    const { part } = this.cursor;
    let noted: Promise<void> = Promise.resolve();
    const outcome = await this.dest.save(file, name, this.ctx.signal, (downloadId) => {
      noted = this.save((cursor) => ({ ...cursor, delivering: { part, downloadId } }));
      noted.catch(() => undefined);
    });
    await noted;
    if (outcome.kind !== 'saved') return this.notDelivered(outcome);
    await this.partSaved(outcome.name);
    return true;
  }

  private notDelivered(outcome: Exclude<SaveOutcome, { kind: 'saved' }>): false {
    if (outcome.kind === 'interrupted') {
      logDiagnostic({ area: 'jobs', code: 'images.download-failed', detail: outcome.reason });
      this.pauseWith(stopsAll(outcome.reason) ?? 'download-failed', null);
    }
    return false;
  }

  /** Step two of D49: the part is on the disk, so its images are saved. */
  private partSaved(name: string | null): Promise<void> {
    const { part } = this.cursor;
    return this.save(
      ({ delivering: _done, ...cursor }) => ({
        ...cursor,
        part: part + 1,
        files: name === null ? cursor.files : [...cursor.files, name],
      }),
      (items) => savePart(items, this.jobId, part),
    );
  }

  private async finish(): Promise<JobOutcome> {
    if (this.stoppedByStore) {
      await this.save(
        (cursor) => cursor,
        (items) => skipRest(items, this.jobId, this.cursor.part),
      );
      this.done = this.cursor.total;
    }
    if (this.size.files > 0) {
      if (!(await this.deliver(true))) return this.pauseNow();
    } else if (!(await this.listTheRest())) {
      return this.pauseNow();
    }
    const input = await reportInput(
      this.deps,
      this.ended(),
      this.stoppedByStore ? 'stopped' : 'finished',
    );
    const outcome = await this.dest.save(reportFile(input), this.files.report, this.ctx.signal);
    if (outcome.kind !== 'saved') {
      this.notDelivered(outcome);
      return this.pauseNow();
    }
    const { saved, failed: lost, skipped, retry } = input.totals;
    await this.save((cursor) => ({ ...cursor, files: [...cursor.files, outcome.name], retry }));
    if (saved === 0) return { state: 'failed', reason: 'nothing-saved' };
    if (this.stoppedByStore) return { state: 'completed_with_gaps', reason: 'stopped-by-store' };
    return lost + skipped + input.missing > 0
      ? { state: 'completed_with_gaps', reason: 'finished-with-gaps' }
      : { state: 'completed' };
  }

  /**
   * The list of a job of single files, or of the images settled after the last ZIP: saved beside
   * them, so none is left out.
   */
  private async listTheRest(): Promise<boolean> {
    const { part } = this.cursor;
    if (this.scope.loose === true) {
      // Once: a job resumed after its list was saved only lacks the report.
      if (part > 1 || !this.settings.imageManifest) return true;
      return this.handOver(await wholeManifest(this.deps, this.ended()), this.files.looseManifest);
    }
    if ((await partItems(this.deps.db, this.jobId, part)).length === 0) return true;
    if (!this.settings.imageManifest) {
      await this.partSaved(null);
      return true;
    }
    const text = await this.manifest(part, false);
    return this.handOver(new Blob([text], { type: 'text/csv' }), this.files.looseManifest);
  }

  private async settle(item: ImageItem): Promise<void> {
    this.settled.push(item);
    this.done += 1;
    // Nothing is written after that; a cancelled job's report still lists it.
    if (this.ctx.signal.aborted) return;
    if (
      this.settled.length >= IMAGE_SAVE_EVERY ||
      this.now() - this.savedAt >= IMAGE_SAVE_EVERY_MS
    ) {
      await this.save((cursor) => cursor);
      return;
    }
    // The images after it may take long: this one doesn't wait for them.
    this.saveLater ??= setTimeout(() => {
      this.save((cursor) => cursor).catch(() => undefined);
    }, IMAGE_SAVE_EVERY_MS);
  }

  /** One checkpoint (§5.3): what was settled, a change of the cursor, and further writes. */
  private save(
    change: (cursor: ImageCursor) => ImageCursor,
    write?: (items: Items) => Promise<void>,
  ): Promise<void> {
    const turn = this.saving.then(async () => {
      clearTimeout(this.saveLater);
      this.saveLater = undefined;
      const rows = this.settled.splice(0);
      const cursor = change(this.cursor);
      try {
        await this.ctx.checkpoint(
          ['jobItems'],
          async (tx) => {
            const items = tx.objectStore('jobItems');
            writeItems(items, this.jobId, rows);
            await write?.(items);
          },
          { cursor, progress: { done: this.done, total: cursor.total, unit: 'images' } },
        );
      } catch (error) {
        // Not lost: the next step writes them, or fails the same way and ends the run.
        this.settled.unshift(...rows);
        throw error;
      }
      this.cursor = cursor;
      this.savedAt = this.now();
      for (const { seq } of rows) this.inHand.delete(seq);
    });
    this.saving = turn.catch(() => undefined);
    return turn;
  }
}
