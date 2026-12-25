import { ResearchJobStore } from "./research-jobs";
import { ResearchQueueIndex } from "./research-queue";
import { claimJob, executeResearchJob } from "./research-runner";

export type WorkerTick = { claimed: number; finished: Array<{ jobId: string; status: string; finds: number }>; dropped: number };

/**
 * One pass of the Mac-side worker for the hosted app: read the pending list,
 * claim up to `concurrency` searches, run them here through the subscription CLI
 * and write the results back to the same store. Entries whose job is no longer
 * queued (taken, finished, gone) are dropped from the list.
 */
export async function processPendingResearch(root: string, options: { concurrency?: number } = {}): Promise<WorkerTick> {
  const concurrency = options.concurrency ?? 2;
  const index = new ResearchQueueIndex(root);
  const jobs = new ResearchJobStore(root);
  const pending = await index.list();
  const claimed: Array<{ caseId: string; jobId: string }> = [];
  const stale: string[] = [];
  for (const entry of pending) {
    if (claimed.length >= concurrency) break;
    const job = await claimJob(jobs, entry.caseId, entry.jobId).catch(() => null);
    if (job) claimed.push(entry);
    else stale.push(entry.jobId);
  }
  await index.remove([...stale, ...claimed.map((entry) => entry.jobId)]);
  const finished = await Promise.all(claimed.map(async (entry) => {
    const job = await executeResearchJob(root, entry.caseId, entry.jobId);
    return { jobId: entry.jobId, status: job.status, finds: job.findIds.length };
  }));
  return { claimed: claimed.length, finished, dropped: stale.length };
}
