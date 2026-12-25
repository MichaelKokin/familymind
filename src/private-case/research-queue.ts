import path from "node:path";
import { z } from "zod";
import { assertPrivateId, PrivateCaseError, privateId } from "./model";
import { DEFAULT_PRIVATE_ROOT, ensurePrivateDir, ensurePrivateRoot, readPrivateJson, withPrivateLock, writePrivateJson } from "./server-store";

/**
 * The cross-space list of searches waiting for the worker. One small document,
 * so the worker reads a single object per poll instead of listing the store.
 */
const MAX_PENDING = 500;
const entrySchema = z.object({ caseId: privateId, jobId: privateId, queuedAt: z.iso.datetime() }).strict();
const indexSchema = z.object({ pending: z.array(entrySchema).max(MAX_PENDING) }).strict();
export type PendingResearch = z.infer<typeof entrySchema>;

export class ResearchQueueIndex {
  readonly root: string;
  constructor(root = DEFAULT_PRIVATE_ROOT) {
    if (!path.isAbsolute(root)) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
    this.root = root;
  }
  private get directory() {
    return path.join(this.root, "research-queue");
  }
  private get file() {
    return path.join(this.directory, "pending.json");
  }
  private async prepare() {
    await ensurePrivateRoot(this.root);
    await ensurePrivateDir(this.directory);
  }
  async list(): Promise<PendingResearch[]> {
    await this.prepare();
    const raw = await readPrivateJson(this.file);
    if (raw === null) return [];
    const parsed = indexSchema.safeParse(raw);
    if (!parsed.success) throw new PrivateCaseError("RESEARCH_QUEUE_CORRUPT");
    return parsed.data.pending;
  }
  private async change(fn: (pending: PendingResearch[]) => PendingResearch[]): Promise<void> {
    await this.prepare();
    await withPrivateLock(this.directory, "pending", async () => {
      const next = fn(await this.list());
      if (next.length > MAX_PENDING) throw new PrivateCaseError("RESEARCH_QUEUE_FULL");
      await writePrivateJson(this.file, indexSchema.parse({ pending: next }));
    });
  }
  async push(caseId: string, jobId: string): Promise<void> {
    assertPrivateId(caseId);
    assertPrivateId(jobId);
    await this.change((pending) => (pending.some((entry) => entry.jobId === jobId) ? pending : [...pending, { caseId, jobId, queuedAt: new Date().toISOString() }]));
  }
  async remove(jobIds: readonly string[]): Promise<void> {
    if (!jobIds.length) return;
    await this.change((pending) => pending.filter((entry) => !jobIds.includes(entry.jobId)));
  }
}
