import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const mocks = vi.hoisted(() => ({ callbacks: [] as Array<() => Promise<void>> }));
vi.mock("next/server", () => ({ after: (callback: () => Promise<void>) => mocks.callbacks.push(callback) }));

import { LocalCaseAccess, SESSION_COOKIE } from "../src/private-case/access";
import * as membersApi from "../src/private-case/member-api";
import type { PrivateResearch } from "../src/private-case/research-model";
import { researchGET, researchPOST } from "../src/private-case/research-api";
import { ResearchJobStore } from "../src/private-case/research-jobs";
import { executeResearchJob, findsFromResult, readSearchEvent, newResearchJob, researchCodexArguments, researchPrompt, researchSubject, runResearchQueue } from "../src/private-case/research-runner";
import { PrivateCaseStore } from "../src/private-case/server-store";
import { applySpaceAction, initialSpace, type SpaceAction } from "../src/private-case/space-logic";
import { PrivateSpaceStore } from "../src/private-case/space-store";
import { startLinksPOST, startPOST } from "../src/private-case/start-api";

const origin = "http://127.0.0.1:3000";
const fixture = path.resolve("tests/helpers/codex-research-fixture.mjs");
let root: string;
function request(route: string, method = "GET", cookie?: string, body?: unknown) {
  return new Request(`${origin}/api/private/${route}`, { method, headers: { host: "127.0.0.1:3000", ...(method === "GET" ? {} : { origin, "Content-Type": "application/json" }), ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
const snapshot = (): PrivateResearch => ({
  schemaVersion: 1, title: "СИНТЕТИЧЕСКАЯ семья", owner: { name: "Учебный Владелец", personId: "syn-owner" }, summary: "Вымышленная семья для теста.",
  people: [
    { id: "syn-owner", name: "Учебный Владелец", dates: "1985", relation: "Вы", biography: "", branch: "owner", status: "", livingStatus: "living", sourceIds: [], photoIds: [], generation: 0 },
    { id: "syn-father", name: "Отец Учебный", dates: "1955", relation: "Отец", biography: "", branch: "paternal", status: "", livingStatus: "unknown", sourceIds: [], photoIds: [], generation: 1 },
    { id: "syn-grandfather", name: "Пётр Учебный", dates: "1900 — 1960", relation: "Дедушка", biography: "Вымышленный человек.", branch: "paternal", status: "", livingStatus: "deceased", sourceIds: ["syn-known"], photoIds: [], generation: 2, birthPlace: "Учебный город" },
    { id: "syn-grandmother", name: "Мария Учебная", dates: "1905 — 1970", relation: "Бабушка", biography: "", branch: "paternal", status: "", livingStatus: "deceased", sourceIds: [], photoIds: [], generation: 2 },
    { id: "syn-great", name: "Семён Учебный", dates: "1870 — 1930", relation: "Прадедушка", biography: "", branch: "paternal", status: "", livingStatus: "deceased", sourceIds: [], photoIds: [], generation: 3 },
  ],
  relationships: [
    { id: "r-1", from: "syn-grandfather", to: "syn-father", label: "отец", status: "", sourceIds: [], kind: "parent_child", parentRole: "father" },
    { id: "r-2", from: "syn-grandmother", to: "syn-father", label: "мать", status: "", sourceIds: [], kind: "parent_child", parentRole: "mother" },
    { id: "r-3", from: "syn-father", to: "syn-owner", label: "отец", status: "", sourceIds: [], kind: "parent_child", parentRole: "father" },
    { id: "r-4", from: "syn-grandfather", to: "syn-grandmother", label: "супруги", status: "", sourceIds: [], kind: "partner" },
    { id: "r-5", from: "syn-great", to: "syn-grandfather", label: "отец", status: "", sourceIds: [], kind: "parent_child", parentRole: "father" },
  ],
  sources: [{ id: "syn-known", title: "Учебный известный источник", url: "https://known.example.test/page", locator: "", kind: "Учебный" }],
  photos: [], questions: [],
});
async function seedCase(caseId: string) {
  await new PrivateCaseStore(root).save({ schemaVersion: 1, id: caseId, title: "SYNTHETIC research case", revision: 0, updatedAt: new Date().toISOString(), subject: { personId: "syn-owner", name: "Учебный Владелец", dateText: "", livingStatus: "unknown" }, sources: [], known: [], question: "Синтетический вопрос", notes: "", aiRuns: [], reviews: [] }, null);
  await mkdir(path.join(root, "research"), { recursive: true, mode: 0o700 });
  await writeFile(path.join(root, "research", `${caseId}.json`), JSON.stringify(snapshot()), { mode: 0o600 });
  const access = new LocalCaseAccess(root, origin);
  const session = await access.exchange(request("session", "POST"), (await access.createBootstrap(caseId)).token);
  return `${SESSION_COOKIE}=${session.token}`;
}
/** The owner's own action on the stored space, as the space API applies it. */
async function ownerAction(caseId: string, action: SpaceAction) {
  const store = new PrivateSpaceStore(root);
  const space = (await store.load(caseId))!;
  const context = { now: new Date().toISOString(), snapshotPeopleIds: new Set(snapshot().people.map((person) => person.id)), snapshotOwnerId: "syn-owner", snapshotRelationships: [], newId: (prefix: string) => `${prefix}_${randomUUID()}` };
  await store.save(applySpaceAction(space, action, context).space, space.revision);
}
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "familymind-researcher-synthetic-"));
  vi.stubEnv("FAMILYMIND_PRIVATE_ROOT", root);
  vi.stubEnv("FAMILYMIND_ORIGIN", origin);
  vi.stubEnv("FAMILYMIND_STORAGE", "fs");
  vi.stubEnv("FAMILYMIND_CODEX_BINARY", fixture);
  vi.stubEnv("FIXTURE_RESEARCH_MODE", "found");
  mocks.callbacks.length = 0;
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

describe("the live researcher", () => {
  it("searches only people marked deceased and never passes names of possibly living relatives", () => {
    const space = initialSpace("case_x", null, new Date().toISOString());
    expect(() => researchSubject(snapshot(), space, "syn-owner")).toThrow("RESEARCH_SUBJECT_NOT_DECEASED");
    expect(() => researchSubject(snapshot(), space, "syn-father")).toThrow("RESEARCH_SUBJECT_NOT_DECEASED");
    const subject = researchSubject(snapshot(), space, "syn-grandfather");
    expect(subject.name).toBe("Пётр Учебный");
    expect(subject.relatives).toContainEqual({ relation: "супруг(а)", name: "Мария Учебная", dates: "1905 — 1970" });
    expect(subject.relatives).toContainEqual({ relation: "ребёнок", name: "", dates: "" });
    expect(JSON.stringify(subject)).not.toContain("Отец Учебный");
    expect(subject.knownSources).toEqual([{ title: "Учебный известный источник", url: "https://known.example.test/page" }]);
  });

  it("allows live web search and nothing that executes", () => {
    const args = researchCodexArguments("/tmp/job");
    expect(args.slice(0, 3)).toEqual(["--no-daemon", "--search", "exec"]);
    for (const flag of ["--ignore-user-config", "--ignore-rules", "--ephemeral"]) expect(args).toContain(flag);
    expect(args[args.indexOf("--sandbox") + 1]).toBe("read-only");
    for (const feature of ["shell_tool", "apps", "plugins", "computer_use", "browser_use", "memories"]) expect(args.join(" ")).toContain(`--disable ${feature}`);
  });

  it("keeps only candidates whose page was really seen in the search", () => {
    const evidence = { urls: new Set(["https://archive.example.test/record/42"]), hosts: new Set(["archive.example.test"]), searches: 1 };
    const { finds, dropped } = findsFromResult({ summary: "", checked: [], missingDetail: "", nextStep: "", candidates: [
      { title: "Настоящая", url: "https://archive.example.test/record/42", sourceName: "База", locator: "", excerpt: "", dateText: "", why: "имя", mismatch: "", strength: "possible", novelty: "new" },
      { title: "Дубликат", url: "https://archive.example.test/record/42#x", sourceName: "База", locator: "", excerpt: "", dateText: "", why: "имя", mismatch: "", strength: "weak", novelty: "new" },
      { title: "Выдуманная", url: "https://invented.test/x", sourceName: "", locator: "", excerpt: "", dateText: "", why: "имя", mismatch: "", strength: "weak", novelty: "new" },
      { title: "Не ссылка", url: "javascript:alert(1)", sourceName: "", locator: "", excerpt: "", dateText: "", why: "имя", mismatch: "", strength: "weak", novelty: "new" },
    ] }, evidence, "syn-grandfather", "lead_1");
    expect(finds.map((find) => find.title)).toEqual(["Настоящая"]);
    expect(dropped).toBe(3);
    expect(finds[0].source.kind).toBe("Найдено исследователем");
  });

  it("rejects an unseen record even on an observed archive domain", () => {
    const evidence = { urls: new Set<string>(), hosts: new Set<string>(), searches: 0 };
    readSearchEvent({ type: "item.completed", item: { type: "web_search", action: { type: "search", query: "synthetic ancestor" }, results: [{ url: "https://archive.example.test/record/42", domain: "archive.example.test" }, { domain: "domain-only.example.test" }] } }, evidence);
    const candidate = { title: "Учебная запись", sourceName: "Архив", locator: "", excerpt: "", dateText: "", why: "Имя и год", mismatch: "", strength: "possible" as const, novelty: "new" as const };
    const result = findsFromResult({ summary: "", checked: [], missingDetail: "", nextStep: "", candidates: [
      { ...candidate, url: "https://archive.example.test/record/999" },
      { ...candidate, url: "https://domain-only.example.test/record/1" },
      { ...candidate, url: "https://archive.example.test/record/42#scan" },
    ] }, evidence, "syn-grandfather", "lead_1");
    expect(result.finds.map((find) => find.source.url)).toEqual(["https://archive.example.test/record/42"]);
    expect(result.dropped).toBe(2);
    readSearchEvent({ type: "item.completed", item: { type: "web_search", action: { type: "open_page", url: "https://archive.example.test/record/999" } } }, evidence);
    expect(findsFromResult({ summary: "", checked: [], missingDetail: "", nextStep: "", candidates: [{ ...candidate, url: "https://archive.example.test/record/999" }] }, evidence, "syn-grandfather", "lead_1").finds).toHaveLength(1);
  });

  it("persists only observed pages through the real research job entry point", async () => {
    await seedCase("case_same_host");
    vi.stubEnv("FIXTURE_RESEARCH_MODE", "same-host");
    const jobs = new ResearchJobStore(root);
    const job = await jobs.add("case_same_host", newResearchJob({ personId: "syn-grandfather", name: "Пётр Учебный" }, "Найти запись"));
    const done = await executeResearchJob(root, "case_same_host", job.id);
    expect(done).toMatchObject({ status: "found", dropped: 1 });
    const space = (await new PrivateSpaceStore(root).load("case_same_host"))!;
    expect(space.finds.map((find) => find.source.url)).toEqual(["https://archive.example.test/record/42"]);
  });

  it("runs a search end to end: a researcher lead, one observed candidate, the invented one dropped, real steps recorded", async () => {
    const cookie = await seedCase("case_research");
    const queued = await researchPOST(request("space/research", "POST", cookie, { personId: "syn-grandfather" }));
    expect(queued.status).toBe(202);
    expect((await researchPOST(request("space/research", "POST", cookie, { personId: "syn-grandfather" }))).status).toBe(409);
    expect(mocks.callbacks).toHaveLength(1);
    await mocks.callbacks[0]();
    const [job] = await new ResearchJobStore(root).list("case_research");
    expect(job).toMatchObject({ status: "found", personId: "syn-grandfather", dropped: 1, provider: "codex-chatgpt" });
    expect(job.findIds).toHaveLength(1);
    expect(job.steps.some((step) => step.kind === "search" && step.text.includes("Пётр Учебный"))).toBe(true);
    const space = (await new PrivateSpaceStore(root).load("case_research"))!;
    const lead = space.leads.find((item) => item.id === job.leadId)!;
    expect(lead).toMatchObject({ mode: "researcher", status: "candidate", personId: "syn-grandfather" });
    expect(space.finds).toHaveLength(1);
    expect(space.finds[0]).toMatchObject({ performedBy: "researcher", status: "candidate", personIds: ["syn-grandfather"] });
    expect(space.finds[0].source.url).toBe("https://archive.example.test/record/42");
    // Prompts and raw CLI output are not kept on disk.
    expect(await readdir(path.join(root, "research-runs")).catch(() => [])).toEqual([]);
    const listed = await (await researchGET(request("space/research", "GET", cookie))).json() as { available: boolean; jobs: unknown[] };
    expect(listed.available).toBe(true);
    expect(listed.jobs).toHaveLength(1);
  });

  it("records an honest nothing-found with what was checked", async () => {
    await seedCase("case_nothing");
    vi.stubEnv("FIXTURE_RESEARCH_MODE", "nothing");
    const jobs = new ResearchJobStore(root);
    const job = await jobs.add("case_nothing", newResearchJob({ personId: "syn-grandmother", name: "Мария Учебная" }, "Найти записи"));
    const done = await executeResearchJob(root, "case_nothing", job.id);
    expect(done.status).toBe("nothing");
    const lead = (await new PrivateSpaceStore(root).load("case_nothing"))!.leads[0];
    expect(lead).toMatchObject({ status: "nothing_found", mode: "researcher", missingDetail: "Точный год рождения" });
    expect(lead.coverage).toContain("Учебная база");
  });

  it("stops a run that tries anything but web search and leaves the lead open", async () => {
    await seedCase("case_tool");
    vi.stubEnv("FIXTURE_RESEARCH_MODE", "tool");
    const jobs = new ResearchJobStore(root);
    const job = await jobs.add("case_tool", newResearchJob({ personId: "syn-grandfather", name: "Пётр Учебный" }, "Найти записи"));
    const done = await executeResearchJob(root, "case_tool", job.id);
    expect(done).toMatchObject({ status: "failed", error: "RESEARCH_TOOL_REFUSED" });
    const space = (await new PrivateSpaceStore(root).load("case_tool"))!;
    expect(space.finds).toHaveLength(0);
    expect(space.leads[0]).toMatchObject({ status: "open", mode: "researcher" });
  });

  it("runs a queue of three searches two at a time, each exactly once", async () => {
    await seedCase("case_queue");
    const jobs = new ResearchJobStore(root);
    for (const [personId, name] of [["syn-grandfather", "Пётр Учебный"], ["syn-grandmother", "Мария Учебная"], ["syn-great", "Семён Учебный"]]) await jobs.add("case_queue", newResearchJob({ personId, name }, "Найти записи"));
    await Promise.all([runResearchQueue(root, "case_queue"), runResearchQueue(root, "case_queue")]);
    const done = await jobs.list("case_queue");
    expect(done.map((job) => job.status)).toEqual(["found", "found", "found"]);
    for (const job of done) expect(job.steps.filter((step) => step.kind === "note")).toHaveLength(1);
    const space = (await new PrivateSpaceStore(root).load("case_queue"))!;
    expect(space.leads).toHaveLength(3);
    expect(space.finds).toHaveLength(3);
  });

  it("does not bring back a page the family already has for that person, whatever was decided about it", async () => {
    await seedCase("case_repeat");
    const jobs = new ResearchJobStore(root);
    const store = new PrivateSpaceStore(root);
    const search = async (personId: string, name: string) => executeResearchJob(root, "case_repeat", (await jobs.add("case_repeat", newResearchJob({ personId, name }, "Найти записи"))).id);
    const first = await search("syn-grandfather", "Пётр Учебный");
    expect(first).toMatchObject({ status: "found", repeated: 0, summary: "Нашлась одна учебная запись." });
    // The owner decides it is another person: the page must not return as a fresh candidate.
    await ownerAction("case_repeat", { action: "decide_find", id: first.findIds[0], decision: "rejected", reason: "Другой человек.", nextQuestion: "" });
    const second = await search("syn-grandfather", "Пётр Учебный");
    expect(second).toMatchObject({ status: "nothing", findIds: [], repeated: 1, dropped: 1, summary: "Нашлась одна учебная запись. Уже есть в находках и повторно не добавлено: 1." });
    let space = (await store.load("case_repeat"))!;
    expect(space.finds).toHaveLength(1);
    expect(space.finds[0]).toMatchObject({ id: first.findIds[0], status: "rejected" });
    const repeatLead = space.leads.find((lead) => lead.id === second.leadId)!;
    expect(repeatLead).toMatchObject({ status: "nothing_found", mode: "researcher" });
    expect(repeatLead.coverage).toContain("Учебная база");
    // The same page is still a separate find for another person: the owner decides about each of them.
    const other = await search("syn-grandmother", "Мария Учебная");
    expect(other).toMatchObject({ status: "found", repeated: 0 });
    expect(other.findIds).toHaveLength(1);
    space = (await store.load("case_repeat"))!;
    expect(space.finds.map((find) => find.personIds)).toEqual([["syn-grandfather"], ["syn-grandmother"]]);
    expect(new Set(space.finds.map((find) => find.source.url)).size).toBe(1);
    expect(space.leads.find((lead) => lead.id === other.leadId)).toMatchObject({ status: "candidate" });
  });

  it("tells the next search which pages it has already brought for the person, and only those", async () => {
    await seedCase("case_hint");
    const jobs = new ResearchJobStore(root);
    await executeResearchJob(root, "case_hint", (await jobs.add("case_hint", newResearchJob({ personId: "syn-grandfather", name: "Пётр Учебный" }, "Найти записи"))).id);
    // A page the family added by hand stays in the space: its address is not sent to the search.
    await ownerAction("case_hint", { action: "add_find", find: { leadId: null, personIds: ["syn-grandfather"], title: "Семейная страница", source: { title: "Семейный сайт", url: "https://family.example.test/private", locator: "", excerpt: "", kind: "", dateText: "" }, why: "Добавили сами", novelty: "new" } });
    const space = (await new PrivateSpaceStore(root).load("case_hint"))!;
    expect(space.finds).toHaveLength(2);
    const subject = researchSubject(snapshot(), space, "syn-grandfather");
    expect(subject.foundPages).toEqual(["https://archive.example.test/record/42"]);
    expect(researchSubject(snapshot(), space, "syn-grandmother").foundPages).toEqual([]);
    const prompt = await researchPrompt(subject, "Найти записи");
    expect(prompt).toContain("Страницы из foundPages уже есть среди находок семьи");
    expect(prompt).toContain("https://archive.example.test/record/42");
    expect(prompt).not.toContain("family.example.test");
  });

  it("refuses living people, viewers and hosted copies", async () => {
    const cookie = await seedCase("case_rules");
    expect((await researchPOST(request("space/research", "POST", cookie, { personId: "syn-father" }))).status).toBe(409);
    expect((await researchPOST(request("space/research", "POST", cookie, { personId: "missing-person" }))).status).toBe(404);
    const invite = await membersApi.POST(request("members", "POST", cookie, { action: "invite", displayName: "Синтетический зритель", access: "space" }));
    const exchange = await membersApi.POST(request("members", "POST", undefined, { action: "exchange", token: (await invite.json() as { token: string }).token }));
    const viewer = exchange.headers.getSetCookie()[0].split(";")[0];
    expect((await researchPOST(request("space/research", "POST", viewer, { personId: "syn-grandfather" }))).status).toBe(403);
    expect((await researchGET(request("space/research", "GET", viewer))).status).toBe(200);
    vi.stubEnv("FAMILYMIND_ASSISTANT", "off");
    expect((await researchPOST(request("space/research", "POST", cookie, { personId: "syn-grandfather" }))).status).toBe(409);
    expect(mocks.callbacks).toHaveLength(0);
  });

  it("a prepared start link opens the family from the seed snapshot and starts the first searches", async () => {
    const operator = await seedCase("case_seed");
    const issued = await startLinksPOST(request("start/links", "POST", operator, { action: "issue", maxUses: 2, days: 2, label: "Синтетика" }));
    expect(issued.status).toBe(201);
    // Seeded links are issued by the operator's command; the store call here mirrors `case:start-link --seed`.
    const { StartLinks } = await import("../src/private-case/start-links");
    const { token } = await new StartLinks(root).issue({ maxUses: 1, days: 1, seedCaseId: "case_seed" });
    const created = await startPOST(request("start", "POST", undefined, { action: "create", code: token, name: "Учебный Владелец" }));
    expect(created.status).toBe(201);
    const body = await created.json() as { caseId: string; searches: number };
    expect(body.searches).toBe(3);
    const space = (await new PrivateSpaceStore(root).load(body.caseId))!;
    expect(space.base.kind).toBe("research-snapshot");
    expect(space.ownerPersonId).toBeNull();
    const queued = await new ResearchJobStore(root).list(body.caseId);
    expect(queued.map((job) => job.personId).sort()).toEqual(["syn-grandfather", "syn-grandmother", "syn-great"]);
    expect(mocks.callbacks).toHaveLength(1);
  });
});
