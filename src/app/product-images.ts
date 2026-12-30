// Images as a job (SRS F9–F11; docs/DESIGN.md §5.1, §9; D49–D51, D85), a load's products' or a page's:
// starting one from the dialog, resuming, pausing and cancelling it, and what a finished one still offers — another go at
// what failed, and deleting files that turned out not to be images. The work is `image-run.ts`.
import type { ProductRecord } from '../core/catalog/record';
import type { ExportSource } from '../core/export/notes';
import {
  isStray,
  readImageCursor,
  readImageScope,
  retryWays,
  unsaved,
  type ImagePage,
  type ImageScope,
  type ProductImagesKind,
} from '../core/images/job';
import type { FoundImage } from '../core/images/found';
import type { NamingRules } from '../core/images/naming';
import { planPageImages, type Rewrites } from '../core/images/page-plan';
import {
  ImageCounter,
  asSingleFiles,
  isPagePlace,
  type ImageCount,
  type ImageSum,
} from '../core/images/plan';
import type { JobRecord } from '../core/jobs/job';
import type { Settings } from '../core/settings/schema';
import { getProductsSnapshot } from '../db/catalog';
import { visibleSnapshot } from '../db/history';
import { exportChunks } from '../db/export';
import { changeEnded, imageItems, jobStart } from '../db/images';
import { getJob, jobsOfStore } from '../db/jobs';
import type { StoreScanDb } from '../db/open';
import { deleteDownloaded, downloadOutcome, type SaveOutcome } from '../platform/downloads';
import { askToWrite, mayWrite } from '../platform/folder';
import { ImageConverters } from './convert';
import { chosenFolder, downloadsFolder } from './destination';
import { filesOf, reportCancelled, type ImageSource } from './image-report';
import { ImageRun, type ImageDeps } from './image-run';
import type { JobContext, JobEngine, JobOutcome, StartResult } from './jobs';
import { SelfResume } from './self-resume';
import type { SiteAsk } from './site-access';

export { namingRules, type ImageDeps } from './image-run';

/** What every dialog says about how and where images are saved. */
export interface ImageTarget {
  /** Whether the user agreed to this many images (F9, F14). */
  agreed: boolean;
  /** The folder the user chose; without it, Chrome's Downloads. */
  folder?: FileSystemDirectoryHandle;
  /** The other sites whose images are saved too, asked for inside the click (F11). */
  sites?: { ask: SiteAsk; remember: boolean };
}

export interface ImageStart extends ImageTarget {
  /** The load whose products' images are saved. */
  source: ExportSource;
  kind: ProductImagesKind;
  /** The products chosen; none for everything the load holds. */
  productIds?: readonly string[];
  products: number;
  /** Images, as the dialog counted them. */
  images: Pick<ImageSum, 'images' | 'repeats'>;
  /** The handle of the one product, or of the collection. */
  handle?: string;
}

export interface PageImagesStart extends ImageTarget {
  page: ImagePage;
  /** The images chosen, in the page's order. */
  images: readonly FoundImage[];
  /** What the user's URL rules make of their addresses (F10). */
  rewrites?: Rewrites;
}

/** How a page's images are named: they are all in one folder. */
export const pageNamingRules = (
  settings: Pick<Settings, 'fileNames' | 'pageNameTemplate'>,
  pathMax?: number,
): NamingRules => ({
  folders: 'flat',
  names: settings.fileNames,
  template: settings.pageNameTemplate,
  ...(pathMax === undefined ? {} : { pathMax }),
});

const sitesOf = (sites: ImageTarget['sites']): Pick<ImageScope, 'sites'> =>
  sites === undefined
    ? {}
    : { sites: { origins: [...sites.ask.origins], remember: sites.remember } };

export type ImageStartResult = StartResult | { kind: 'needs-ok' };

/** Again as the first time, or by Chrome itself where Store Scan can't (F11). */
export type RetryWay = 'again' | 'chrome';

/** What the dialog shows before a job: the count, and a product to show the names with. */
export async function countImages(
  db: StoreScanDb,
  source: Pick<ExportSource, 'id' | 'origin'>,
  productIds: readonly string[] | null,
  signal: AbortSignal,
): Promise<{ count: ImageCount; sample: ProductRecord | null } | null> {
  const counter = new ImageCounter(source.origin);
  let sample: ProductRecord | null = null;
  for await (const { products } of exportChunks(db, source.id, productIds)) {
    if (signal.aborted) return null;
    for (const { product } of products) {
      counter.add(product);
      if (product.images.length > 0) sample ??= product;
    }
  }
  return { count: counter.count, sample };
}

/** Image jobs shown with the collections: one collection's products (F6). */
export const isCollectionImages = (job: Pick<JobRecord, 'type' | 'scope'>): boolean =>
  job.type === 'product-images' && readImageScope(job.scope)?.kind === 'collection';

export class ImageJobs {
  private readonly waits: SelfResume;
  private readonly runs = new Map<string, { run: ImageRun; ended: Promise<unknown> }>();
  private readonly deps: ImageDeps;
  private readonly converters: ImageConverters;

  constructor(
    private readonly engine: JobEngine,
    deps: Omit<ImageDeps, 'onSelfPause'>,
  ) {
    this.waits = new SelfResume((jobId) => this.engine.resume(jobId, this.run, 'read'));
    this.deps = { ...deps, onSelfPause: this.waits.later };
    this.converters = new ImageConverters(deps.startImageWorker);
    deps.sites.follow(({ removed }) => {
      if (removed.length === 0) return;
      for (const { run } of this.runs.values()) run.lostAccess(removed);
    });
  }

  /** Starts saving. More images than the setting's number need the user's OK first (F9, F14). */
  async start(input: ImageStart, settings: Settings): Promise<ImageStartResult> {
    if (input.images.images > settings.askBeforeImages && !input.agreed) {
      return { kind: 'needs-ok' };
    }
    const { source, kind, productIds, products, handle, folder, sites } = input;
    const scope: ImageScope = {
      snapshotId: source.id,
      kind,
      products,
      ...(handle === undefined
        ? {}
        : { name: kind === 'collection' ? `collection-${handle}` : handle }),
      ...(asSingleFiles(settings.delivery, input.images) ? { loose: true } : {}),
      ...sitesOf(sites),
    };
    const first = {
      status: 'products',
      ...(productIds === undefined ? {} : { productIds }),
      ...(folder === undefined ? {} : { folder }),
    };
    return this.begin(source.storeKey, scope, settings, [first], sites?.ask ?? null);
  }

  /** Saves the images chosen on a page (F10): they come with the job, as a retry's do. */
  async startPage(input: PageImagesStart, settings: Settings): Promise<ImageStartResult> {
    const { page, images, agreed, folder, sites, rewrites } = input;
    if (images.length > settings.askBeforeImages && !agreed) return { kind: 'needs-ok' };
    const { origin, host } = new URL(page.url);
    const scope: ImageScope = {
      page,
      kind: 'page',
      products: 0,
      ...(asSingleFiles(settings.delivery, { images: images.length, repeats: 0 })
        ? { loose: true }
        : {}),
      ...sitesOf(sites),
    };
    const { pathMax } = filesOf({ createdAt: page.at }, scope, { origin }, folder !== undefined);
    const rules = pageNamingRules(settings, scope.loose === true ? pathMax : undefined);
    const items = planPageImages(images, page, rules, sites !== undefined, rewrites);
    const first = { status: 'products', ...(folder === undefined ? {} : { folder }) };
    return this.begin(host, scope, settings, [first, ...items], sites?.ask ?? null);
  }

  /** Adds the job and starts it, noted beforehand with the sites it may read (§12.2). */
  private async begin(
    storeKey: string,
    scope: ImageScope,
    settings: Settings,
    items: readonly object[],
    ask: SiteAsk | null,
  ): Promise<StartResult> {
    const id = crypto.randomUUID();
    const { snapshotId } = scope;
    const start = async (): Promise<StartResult> => {
      const { result } = await this.engine.start(
        {
          id,
          type: snapshotId === undefined ? 'page-images' : 'product-images',
          storeKey,
          scope,
          settings,
          unit: 'images',
          ...(snapshotId === undefined ? {} : { snapshotId }),
          items: items.map((item) => ({ ...item })),
        },
        this.run,
        'read',
      );
      return result;
    };
    return ask === null ? start() : this.useSites(ask, id, scope, start);
  }

  private useSites(
    ask: SiteAsk,
    jobId: string,
    scope: ImageScope | null,
    start: () => Promise<StartResult>,
  ): Promise<StartResult> {
    return this.deps.sites.use(ask, { jobId, remember: scope?.sites?.remember === true }, start);
  }

  /** Resume (a click). `ask`: access to its other sites, asked for again as the click's first act. */
  async resume(jobId: string, ask: SiteAsk | null = null): Promise<StartResult> {
    this.waits.forget(jobId);
    const { folder } = await jobStart(this.deps.db, jobId);
    // Chrome may want the user's OK for the folder again (§9.4); refused, the job says so.
    if (folder !== undefined) await askToWrite(folder);
    const go = (): Promise<StartResult> => this.engine.resume(jobId, this.run, 'read');
    if (ask === null) return go();
    const job = await getJob(this.deps.db, jobId);
    return this.useSites(ask, jobId, readImageScope(job?.scope), go);
  }

  /**
   * "Retry failed" (F11): a new job with the images the ended one couldn't save, into the same
   * folder, under the names they were to have. Null when there are none left.
   */
  async retry(
    jobId: string,
    way: RetryWay,
    ask: SiteAsk | null = null,
  ): Promise<StartResult | null> {
    const { db } = this.deps;
    const { folder } = await jobStart(db, jobId);
    if (folder !== undefined) await askToWrite(folder);
    const job = await getJob(db, jobId);
    const scope = readImageScope(job?.scope);
    const cursor = readImageCursor(job?.cursor ?? null);
    if (job === null || scope === null || cursor === null) return null;
    const items: Record<string, unknown>[] = [];
    const products = new Set<string>();
    const taken = new Set<number>();
    for await (const item of imageItems(db, jobId)) {
      if (!retryWays(item)[way]) continue;
      const { places, copies } = item;
      const { seq, ...rest } = unsaved(item);
      taken.add(seq);
      for (const place of places) if (!isPagePlace(place)) products.add(place.productId);
      items.push({
        ...rest,
        status: 'planned',
        ...(way === 'chrome' ? { byChrome: true } : copies === undefined ? {} : { copies }),
      });
    }
    if (items.length === 0) return null;
    const at = scope.retry?.at ?? job.createdAt;
    const next: ImageScope = {
      ...scope,
      products: products.size,
      retry: {
        n: await this.nextRetry(job.storeKey, at),
        at,
        ...(cursor.folder === undefined ? {} : { folder: cursor.folder }),
      },
    };
    const first = { status: 'products', ...(folder === undefined ? {} : { folder }) };
    const result = await this.begin(job.storeKey, next, job.settings, [first, ...items], ask);
    await this.changeEnded(jobId, (item) =>
      taken.has(item.seq) ? { ...item, status: 'retried' } : item,
    );
    return result;
  }

  /** What an ended job still offers has changed: its row says so in every panel. */
  private async changeEnded(jobId: string, change: Parameters<typeof changeEnded>[2]) {
    await changeEnded(this.deps.db, jobId, change);
    this.engine.changed();
  }

  /** Its files have their own names in the first job's folder. */
  private async nextRetry(storeKey: string, at: number): Promise<number> {
    const before = (await jobsOfStore(this.deps.db, storeKey)).map(
      ({ scope }) => readImageScope(scope)?.retry,
    );
    return 1 + Math.max(0, ...before.map((retry) => (retry?.at === at ? retry.n : 0)));
  }

  /** Deletes the files Chrome saved that turned out not to be images (F11). */
  async deleteStrays(jobId: string): Promise<void> {
    const gone = new Set<number>();
    for await (const item of imageItems(this.deps.db, jobId)) {
      const id = isStray(item) ? item.copies?.[0]?.downloadId : undefined;
      if (id === undefined) continue;
      await (this.deps.deleteFile ?? deleteDownloaded)(id);
      gone.add(item.seq);
    }
    await this.changeEnded(jobId, (item) => {
      if (!gone.has(item.seq)) return item;
      const { copies: _deleted, ...rest } = item;
      return rest;
    });
  }

  /** Running here, it saves the part it has first; in another window, that window's part is lost. */
  async pause(jobId: string): Promise<boolean> {
    this.waits.forget(jobId);
    const here = this.runs.get(jobId);
    if (here === undefined) return this.engine.pause(jobId);
    here.run.pauseSoon();
    await here.ended;
    return true;
  }

  async cancel(jobId: string): Promise<boolean> {
    this.waits.forget(jobId);
    const job = await this.engine.job(jobId);
    const cancelled = await this.engine.cancel(jobId);
    // A run says for itself what it saved; a paused job has none.
    if (cancelled && job?.state === 'paused') await this.endPaused(job);
    return cancelled;
  }

  /** The last ZIP may be on the disk already, or on its way there: then it is stopped. */
  private async endPaused(job: JobRecord): Promise<void> {
    const scope = readImageScope(job.scope);
    let cursor = readImageCursor(job.cursor);
    if (scope === null || cursor === null) return;
    const { db } = this.deps;
    const source = await this.sourceOf(scope);
    const stop = AbortSignal.abort('user-cancelled');
    const endOf = (downloadId: number): Promise<SaveOutcome> =>
      (this.deps.lookUp ?? downloadOutcome)(downloadId, stop);
    if (cursor.delivering !== undefined) {
      const { part, downloadId } = cursor.delivering;
      const outcome = await endOf(downloadId);
      if (outcome.kind === 'saved') {
        cursor = { ...cursor, part: part + 1, files: [...cursor.files, outcome.name] };
      }
    }
    for await (const item of imageItems(db, job.id)) {
      if (item.status !== 'planned') continue;
      for (const { downloadId, name } of item.copies ?? []) {
        if (name === undefined && downloadId !== undefined) await endOf(downloadId);
      }
    }
    if (source === null) return;
    const { folder } = await jobStart(db, job.id);
    const files = filesOf(job, scope, source, folder !== undefined);
    if (folder !== undefined && !(await mayWrite(folder))) return;
    const dest =
      folder === undefined
        ? downloadsFolder(files.folder, this.deps.save)
        : chosenFolder(folder, cursor.folder ?? files.folder);
    const ended = { job, scope, source, cursor, files, chosenFolder: folder !== undefined };
    await reportCancelled(this.deps, ended, dest);
  }

  /** The load the images are from, or the page's site; null when the load was deleted. */
  private async sourceOf({ page, snapshotId = '' }: ImageScope): Promise<ImageSource | null> {
    if (page !== undefined) return { origin: new URL(page.url).origin, products: null };
    const products = await getProductsSnapshot(this.deps.db, snapshotId);
    return products === null ? null : { origin: products.origin, products };
  }

  /** When a job paused by a host's wait resumes by itself, or null. */
  resumeTime(jobId: string): number | null {
    return this.waits.timeOf(jobId);
  }

  close(): void {
    this.waits.close();
  }

  private readonly run = async (ctx: JobContext): Promise<JobOutcome> => {
    const scope = readImageScope(ctx.job.scope);
    if (scope === null) return { state: 'failed', reason: 'older-version' };
    const source = await this.sourceOf(scope);
    if (
      source === null ||
      (source.products !== null && !visibleSnapshot(source.products, Date.now()))
    ) {
      return { state: 'failed', reason: 'data-deleted' };
    }
    const start = await jobStart(this.deps.db, ctx.job.id);
    const run = new ImageRun(this.deps, ctx, scope, source, start, this.converters);
    const ended = run.run();
    this.runs.set(ctx.job.id, { run, ended: ended.catch(() => undefined) });
    try {
      return await ended;
    } finally {
      this.runs.delete(ctx.job.id);
      if (this.runs.size === 0) this.converters.drop();
    }
  };
}
