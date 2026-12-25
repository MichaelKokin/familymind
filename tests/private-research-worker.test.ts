import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import path from "node:path";

vi.mock("@vercel/blob", async () => (await import("./helpers/blob-stand")).createBlobStand());
const mocks = vi.hoisted(() => ({ callbacks: [] as Array<() => Promise<void>> }));
vi.mock("next/server", () => ({ after: (callback: () => Promise<void>) => mocks.callbacks.push(callback) }));

import * as blobModule from "@vercel/blob";
import { LocalCaseAccess, SESSION_COOKIE } from "../src/private-case/access";
import type { PrivateResearch } from "../src/private-case/research-model";
import { researchGET, researchPOST } from "../src/private-case/research-api";
import { ResearchJobStore } from "../src/private-case/research-jobs";
import { ResearchQueueIndex } from "../src/private-case/research-queue";
import { processPendingResearch } from "../src/private-case/research-worker";
import { PrivateCaseStore } from "../src/private-case/server-store";
import { PrivateSpaceStore } from "../src/private-case/space-store";
import { startPOST } from "../src/private-case/start-api";
import { StartLinks } from "../src/private-case/start-links";
import { blobStorage } from "../src/private-case/storage-blob";

type FakeStore = Map<string, { bytes: Buffer }>;
const fake = blobModule as unknown as { __store: FakeStore; __calls: string[] };
const root = "/familymind";
const origin = "https://family.example.test";
const fixture = path.resolve("tests/helpers/codex-research-fixture.mjs");
function request(route: string, method = "GET", cookie?: string, body?: unknown) {
  return new Request(`${origin}/api/private/${route}`, { method, headers: { host: "family.example.test", "x-forwarded-proto": "https", ...(method === "GET" ? {} : { origin, "Content-Type": "application/json" }), ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
const snapshot = (): PrivateResearch => ({
  schemaVersion: 1, title: "СИНТЕТИЧЕСКАЯ семья", owner: { name: "Учебный Владелец", personId: "syn-owner" }, summary: "",
  people: [
    { id: "syn-owner", name: "Учебный Владелец", dates: "1985", relation: "Вы", biography: "", branch: "owner", status: "", livingStatus: "living", sourceIds: [], photoIds: [], generation: 0 },
    { id: "syn-grandfather", name: "Пётр Учебный", dates: "1900 — 1960", relation: "Дедушка", biography: "", branch: "paternal", status: "", livingStatus: "deceased", sourceIds: [], photoIds: [], generation: 2 },
  ],
  relationships: [{ id: "r-1", from: "syn-grandfather", to: "syn-owner", label: "дедушка", status: "", sourceIds: [], kind: "other" }],
  sources: [], photos: [], questions: [],
});
async function seed(caseId: string) {
  await new PrivateCaseStore(root).save({ schemaVersion: 1, id: caseId, title: "SYNTHETIC hosted case", revision: 0, updatedAt: new Date().toISOString(), subject: { personId: "syn-owner", name: "Учебный Владелец", dateText: "", livingStatus: "unknown" }, sources: [], known: [], question: "Синтетический вопрос", notes: "", aiRuns: [], reviews: [] }, null);
  await blobStorage.writeBytes(path.join(root, "research", `${caseId}.json`), Buffer.from(JSON.stringify(snapshot())));
  const access = new LocalCaseAccess(root, origin);
  const session = await access.exchange(request("session", "POST"), (await access.createBootstrap(caseId)).token);
  return `${SESSION_COOKIE}=${session.token}`;
}
beforeEach(() => {
  fake.__store.clear(); fake.__calls.length = 0; mocks.callbacks.length = 0;
  vi.stubEnv("FAMILYMIND_STORAGE", "blob");
  vi.stubEnv("FAMILYMIND_PRIVATE_ROOT", root);
  vi.stubEnv("FAMILYMIND_ORIGIN", origin);
  vi.stubEnv("FAMILYMIND_ASSISTANT", "off");
  vi.stubEnv("FAMILYMIND_RESEARCH", "worker");
  vi.stubEnv("FAMILYMIND_CODEX_BINARY", fixture);
  vi.stubEnv("FIXTURE_RESEARCH_MODE", "found");
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("hosted researcher: the app queues, the worker on the founder's computer runs", () => {
  it("queues on the hosted store without running anything there, then the worker writes the finds back", async () => {
    const cookie = await seed("case_hosted");
    const queued = await researchPOST(request("space/research", "POST", cookie, { personId: "syn-grandfather" }));
    expect(queued.status).toBe(202);
    expect(mocks.callbacks).toHaveLength(0);
    expect((await new ResearchQueueIndex(root).list()).map((entry) => entry.caseId)).toEqual(["case_hosted"]);
    const listed = await (await researchGET(request("space/research", "GET", cookie))).json() as { available: boolean; mode: string; jobs: Array<{ status: string }> };
    expect(listed).toMatchObject({ available: true, mode: "worker" });
    expect(listed.jobs.map((job) => job.status)).toEqual(["queued"]);

    fake.__calls.length = 0;
    const tick = await processPendingResearch(root);
    expect(tick).toMatchObject({ claimed: 1, dropped: 0 });
    expect(tick.finished).toEqual([expect.objectContaining({ status: "found", finds: 1 })]);
    expect(await new ResearchQueueIndex(root).list()).toEqual([]);
    const space = (await new PrivateSpaceStore(root).load("case_hosted"))!;
    expect(space.finds).toEqual([expect.objectContaining({ performedBy: "researcher", status: "candidate" })]);
    // A hosted store bills every write: one search stays within a small, fixed number of them.
    const writes = fake.__calls.filter((call) => call.startsWith("put "));
    // Claim 2, queue list 2, lead 2, progress 2, finds with outcome 3, result 2.
    expect(writes.length).toBeLessThanOrEqual(13);
    expect(await processPendingResearch(root)).toMatchObject({ claimed: 0, dropped: 0 });
  });

  it("drops list entries whose search is no longer waiting", async () => {
    await seed("case_stale");
    await new ResearchQueueIndex(root).push("case_stale", "research_missing");
    expect(await processPendingResearch(root)).toMatchObject({ claimed: 0, dropped: 1 });
    expect(await new ResearchQueueIndex(root).list()).toEqual([]);
  });

  it("a prepared start link on hosting hands its first searches to the worker", async () => {
    await seed("case_seed_hosted");
    const { token } = await new StartLinks(root).issue({ maxUses: 1, days: 1, seedCaseId: "case_seed_hosted" });
    const created = await startPOST(request("start", "POST", undefined, { action: "create", code: token, name: "Учебный Владелец" }));
    expect(created.status).toBe(201);
    const body = await created.json() as { caseId: string; searches: number };
    expect(body.searches).toBe(1);
    expect(mocks.callbacks).toHaveLength(0);
    expect((await new ResearchQueueIndex(root).list()).map((entry) => entry.caseId)).toEqual([body.caseId]);
    expect((await new ResearchJobStore(root).list(body.caseId)).map((job) => job.status)).toEqual(["queued"]);
  });

  it("stays off on hosting unless the worker mode is switched on", async () => {
    const cookie = await seed("case_off");
    vi.stubEnv("FAMILYMIND_RESEARCH", "");
    expect((await researchPOST(request("space/research", "POST", cookie, { personId: "syn-grandfather" }))).status).toBe(409);
    expect(await (await researchGET(request("space/research", "GET", cookie))).json()).toMatchObject({ available: false, mode: "off" });
  });
});
