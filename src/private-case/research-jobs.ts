import path from "node:path";
import { z } from "zod";
import { assertPrivateId, PrivateCaseError, privateId } from "./model";
import { DEFAULT_PRIVATE_ROOT, ensurePrivateDir, ensurePrivateRoot, readPrivateJson, withPrivateLock, writePrivateJson } from "./server-store";

/**
 * Live research jobs of one family space. Each job is one search about one
 * deceased person, run by the researcher through the founder's ChatGPT
 * subscription (Codex CLI with live web search). Steps are the real search
 * events the CLI reported, never a simulated progress bar.
 */
export const MAX_RESEARCH_JOBS = 200;
export const MAX_JOB_STEPS = 80;
const timestamp = z.iso.datetime();
export const researchJobStatusSchema = z.enum(["queued", "running", "found", "nothing", "failed", "cancelled"]);
export const researchStepSchema = z.object({ at: timestamp, kind: z.enum(["search", "open", "note"]), text: z.string().max(300) }).strict();
export const researchJobSchema = z
  .object({
    id: privateId,
    personId: privateId,
    personName: z.string().max(300),
    question: z.string().max(1000),
    status: researchJobStatusSchema,
    createdAt: timestamp,
    startedAt: timestamp.nullable(),
    finishedAt: timestamp.nullable(),
    steps: z.array(researchStepSchema).max(MAX_JOB_STEPS),
    searches: z.number().int().nonnegative(),
    leadId: privateId.nullable(),
    findIds: z.array(privateId).max(10),
    dropped: z.number().int().nonnegative(),
    // Pages the space already held for this person and did not take again; jobs saved before this count read as 0.
    repeated: z.number().int().nonnegative().default(0),
    summary: z.string().max(3000),
    nextStep: z.string().max(1000),
    error: z.string().max(120),
    provider: z.literal("codex-chatgpt"),
  })
  .strict();
const documentSchema = z.object({ caseId: privateId, jobs: z.array(researchJobSchema).max(MAX_RESEARCH_JOBS) }).strict();
export type ResearchJob = z.infer<typeof researchJobSchema>;
export type ResearchJobStatus = z.infer<typeof researchJobStatusSchema>;
export const ACTIVE_JOB_STATUSES: ReadonlySet<ResearchJobStatus> = new Set(["queued", "running"]);

export class ResearchJobStore {
  readonly root: string;
  constructor(root = DEFAULT_PRIVATE_ROOT) {
    if (!path.isAbsolute(root)) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
    this.root = root;
  }
  private get directory() {
    return path.join(this.root, "research-jobs");
  }
  private file(caseId: string) {
    return path.join(this.directory, `${assertPrivateId(caseId)}.json`);
  }
  private async prepare() {
    await ensurePrivateRoot(this.root);
    await ensurePrivateDir(this.directory);
  }
  async list(caseId: string): Promise<ResearchJob[]> {
    await this.prepare();
    const raw = await readPrivateJson(this.file(caseId));
    if (raw === null) return [];
    const parsed = documentSchema.safeParse(raw);
    if (!parsed.success || parsed.data.caseId !== caseId) throw new PrivateCaseError("RESEARCH_STORAGE_CORRUPT");
    return parsed.data.jobs;
  }
  /** Read-modify-write of the whole job list under the case's lock. */
  async mutate<T>(caseId: string, fn: (jobs: ResearchJob[]) => { jobs: ResearchJob[]; result: T }): Promise<T> {
    await this.prepare();
    return withPrivateLock(this.directory, caseId, async () => {
      const { jobs, result } = fn(await this.list(caseId));
      const value = documentSchema.parse({ caseId, jobs: jobs.slice(-MAX_RESEARCH_JOBS) });
      await writePrivateJson(this.file(caseId), value);
      return result;
    });
  }
  async add(caseId: string, job: ResearchJob): Promise<ResearchJob> {
    return this.mutate(caseId, (jobs) => ({ jobs: [...jobs, researchJobSchema.parse(job)], result: job }));
  }
  async update(caseId: string, jobId: string, patch: (job: ResearchJob) => ResearchJob): Promise<ResearchJob> {
    return this.mutate(caseId, (jobs) => {
      const index = jobs.findIndex((job) => job.id === jobId);
      if (index < 0) throw new PrivateCaseError("RESEARCH_JOB_NOT_FOUND");
      const next = researchJobSchema.parse(patch(jobs[index]));
      const copy = [...jobs];
      copy[index] = next;
      return { jobs: copy, result: next };
    });
  }
}
