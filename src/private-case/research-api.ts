import { after } from "next/server";
import { z } from "zod";
import { canViewSpace } from "./member-model";
import { PrivateCaseError, privateId } from "./model";
import { memberRuntime } from "./notes-runtime";
import { ACTIVE_JOB_STATUSES, ResearchJobStore } from "./research-jobs";
import { researchMode } from "./research-mode";
import { ResearchQueueIndex } from "./research-queue";
import { newResearchJob, researchSubject, runResearchQueue, sweepResearchJobs } from "./research-runner";
import { readResearch } from "./research-server";
import { boundedJson, privateFailure, privateJson } from "./runtime";
import { initialSpace } from "./space-logic";
import { PrivateSpaceStore } from "./space-store";

/** The owner starts searches; a family member with a space grant may watch them. One session read, no case read:
 * on a hosted store every read is a counted operation and this route is polled while a search runs. */
async function researchSession(request: Request, mode: "read" | "write") {
  const members = memberRuntime();
  const principal = await members.access.require(request);
  if (principal.role !== "owner" && (mode !== "read" || !canViewSpace(principal))) throw new PrivateCaseError("CASE_ACCESS_FORBIDDEN");
  return { caseId: principal.caseId, root: members.store.root };
}

/** Starts the queue where it can run: here (local) or by handing the jobs to the worker's list (hosting). */
export async function scheduleResearch(root: string, caseId: string, jobIds: readonly string[]): Promise<void> {
  const mode = researchMode();
  if (mode === "local") after(() => runResearchQueue(root, caseId));
  else if (mode === "worker") for (const jobId of jobIds) await new ResearchQueueIndex(root).push(caseId, jobId);
}

function researchFailure(error: unknown) {
  if (error instanceof PrivateCaseError) {
    if (error.code === "PERSON_NOT_FOUND") return privateJson({ error: error.code }, 404);
    if (["RESEARCH_SUBJECT_NOT_DECEASED", "RESEARCH_UNAVAILABLE"].includes(error.code)) return privateJson({ error: error.code }, 409);
  }
  return privateFailure(error);
}

/** GET /api/private/space/research — the space's searches with their live steps. */
export async function researchGET(request: Request) {
  try {
    const { caseId, root } = await researchSession(request, "read");
    const mode = researchMode();
    const restart = await sweepResearchJobs(root, caseId);
    if (restart && mode === "local") after(() => runResearchQueue(root, caseId));
    const jobs = await new ResearchJobStore(root).list(caseId);
    return privateJson({ available: mode !== "off", mode, jobs: jobs.slice(-30) });
  } catch (error) {
    return researchFailure(error);
  }
}

const startSchema = z.object({ personId: privateId, question: z.string().trim().min(3).max(1000).optional() }).strict();

/** POST /api/private/space/research — queue a live search about one deceased person. */
export async function researchPOST(request: Request) {
  try {
    const { caseId, root } = await researchSession(request, "write");
    if (researchMode() === "off") throw new PrivateCaseError("RESEARCH_UNAVAILABLE");
    const parsed = startSchema.safeParse(await boundedJson(request, 4096));
    if (!parsed.success) throw new PrivateCaseError("INVALID_REQUEST");
    const job = await queueResearch(root, caseId, parsed.data.personId, parsed.data.question);
    await scheduleResearch(root, caseId, [job.id]);
    return privateJson({ job }, 202);
  } catch (error) {
    return researchFailure(error);
  }
}

/** Validates the subject and records a queued job; the caller schedules the queue. */
export async function queueResearch(root: string, caseId: string, personId: string, question?: string) {
  let snapshot = null;
  try { snapshot = await readResearch(root, caseId); }
  catch (error) { if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error; }
  const space = (await new PrivateSpaceStore(root).load(caseId)) ?? initialSpace(caseId, null, new Date().toISOString());
  const subject = researchSubject(snapshot, space, personId);
  const jobs = new ResearchJobStore(root);
  return jobs.mutate(caseId, (current) => {
    if (current.some((job) => job.personId === personId && ACTIVE_JOB_STATUSES.has(job.status))) throw new PrivateCaseError("RESEARCH_ALREADY_RUNNING");
    const job = newResearchJob(subject, question?.trim() || `Найти записи, документы и публикации о человеке: ${subject.name}`);
    return { jobs: [...current, job], result: job };
  });
}
