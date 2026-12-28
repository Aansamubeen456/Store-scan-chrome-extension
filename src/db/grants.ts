// The sites a job asked access to, and which jobs use them (SRS B10 HostGrant; docs/DESIGN.md §7.2,
// §12.2). `app/site-access.ts` calls these under the browser lock `permissions`.
import { FINAL_STATES } from '../core/jobs/job';
import type { StoreScanDb } from './open';
import type { HostGrantRow } from './schema';

export async function grants(db: StoreScanDb): Promise<HostGrantRow[]> {
  return db.getAll('hostGrants');
}

/** Notes that a job uses these sites. `mine`: those Chrome gave for this, not the user before. */
export async function useSites(
  db: StoreScanDb,
  jobId: string,
  { origins, mine }: { origins: readonly string[]; mine: ReadonlySet<string> },
  remember: boolean,
  now: number,
): Promise<void> {
  const tx = db.transaction('hostGrants', 'readwrite');
  for (const origin of origins) {
    const row = await tx.store.get(origin);
    if (row === undefined && !mine.has(origin)) continue;
    const jobs = new Set(row?.jobs).add(jobId);
    void tx.store.put({
      origin,
      grantedAt: row?.grantedAt ?? now,
      remember: remember || row?.remember === true,
      jobs: [...jobs],
    });
  }
  await tx.done;
}

/** Drops the jobs that ended from every site; returns the sites nothing holds on to any more. */
export async function settleGrants(db: StoreScanDb): Promise<string[]> {
  const tx = db.transaction(['hostGrants', 'jobs'], 'readwrite');
  const sites = tx.objectStore('hostGrants');
  const unused: string[] = [];
  for (const row of await sites.getAll()) {
    const jobs: string[] = [];
    for (const id of row.jobs) {
      const job = await tx.objectStore('jobs').get(id);
      if (job !== undefined && !FINAL_STATES.has(job.state)) jobs.push(id);
    }
    if (jobs.length < row.jobs.length) void sites.put({ ...row, jobs });
    if (jobs.length === 0 && !row.remember) unused.push(row.origin);
  }
  await tx.done;
  return unused;
}

export async function forgetGrant(db: StoreScanDb, origin: string): Promise<void> {
  await db.delete('hostGrants', origin);
}
