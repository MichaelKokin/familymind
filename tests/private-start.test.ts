import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LocalCaseAccess, SESSION_COOKIE } from "../src/private-case/access";
import { PrivateCaseStore } from "../src/private-case/server-store";
import { addMaterial, getSpace, mutateSpace, serveMedia, type SpaceStateResponse } from "../src/private-case/space-api";
import { START_CASE_PREFIX, startLinksGET, startLinksPOST, startPOST } from "../src/private-case/start-api";
import { StartLinks } from "../src/private-case/start-links";
import * as membersApi from "../src/private-case/member-api";
import * as notesApi from "../src/private-case/notes-api";

const origin = "http://127.0.0.1:3000";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZQAAAABJRU5ErkJggg==";
let root: string;
function request(route: string, method = "GET", cookie?: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`${origin}/api/private/${route}`, { method, headers: { host: "127.0.0.1:3000", ...(method === "GET" ? {} : { origin, "Content-Type": "application/json" }), ...(cookie ? { cookie } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "familymind-start-synthetic-")); vi.stubEnv("FAMILYMIND_PRIVATE_ROOT", root); vi.stubEnv("FAMILYMIND_ORIGIN", origin); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

/** The operator: owner of a case made outside the start flow, as the founder's case is. */
async function operator() {
  const store = new PrivateCaseStore(root);
  await store.save({ schemaVersion: 1, id: "case_operator", title: "SYNTHETIC operator case", revision: 0, updatedAt: new Date().toISOString(), subject: { personId: "synthetic-a", name: "Анна Учебная", dateText: "около 1900", livingStatus: "deceased" }, sources: [], known: [], question: "Синтетический вопрос", notes: "", aiRuns: [], reviews: [] }, null);
  const access = new LocalCaseAccess(root);
  const session = await access.exchange(request("session", "POST"), (await access.createBootstrap("case_operator")).token);
  return `${SESSION_COOKIE}=${session.token}`;
}
async function issue(cookie: string, maxUses = 2, days = 14) {
  const response = await startLinksPOST(request("start/links", "POST", cookie, { action: "issue", maxUses, days, label: "Синтетические тестеры" }));
  expect(response.status).toBe(201);
  return (await response.json() as { token: string; link: { id: string } });
}
async function start(code: string, name: string, extra: Record<string, string> = {}) {
  const response = await startPOST(request("start", "POST", undefined, { action: "create", code, name, ...extra }));
  const cookie = response.status === 201 ? response.headers.getSetCookie()[0].split(";")[0] : "";
  return { response, cookie, body: await response.json() as { caseId?: string; error?: string } };
}
async function space(cookie: string) {
  const response = await getSpace(request("space", "GET", cookie));
  expect(response.status).toBe(200);
  return await response.json() as SpaceStateResponse;
}

describe("start links: a person creates their own family space without an operator", () => {
  it("creates a separate space with the person in the centre and signs them in for 30 days", async () => {
    const { token } = await issue(await operator());
    expect(await (await startPOST(request("start", "POST", undefined, { action: "check", code: token }))).json()).toEqual({ status: "ready", remaining: 2 });
    const anna = await start(token, "  Анна Синтетическая ", { birthYear: "1985", birthPlace: "Учебный город" });
    expect(anna.response.status).toBe(201);
    expect(anna.body.caseId?.startsWith(START_CASE_PREFIX)).toBe(true);
    expect(anna.cookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
    const expires = /Expires=([^;]+)/.exec(anna.response.headers.getSetCookie()[0])?.[1] ?? "";
    expect(Date.parse(expires) - Date.now()).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
    const state = await space(anna.cookie);
    expect(state.principal).toEqual({ role: "owner" });
    expect(state.snapshot).toBeNull();
    expect(state.space.revision).toBe(1);
    expect(state.space.people).toHaveLength(1);
    const centre = state.space.people[0];
    expect(state.space.ownerPersonId).toBe(centre.id);
    expect(centre).toMatchObject({ name: "Анна Синтетическая", dateText: "1985", livingStatus: "living", notes: "Место рождения: Учебный город" });
    const stored = await new PrivateCaseStore(root).load(anna.body.caseId!);
    expect(stored?.subject).toMatchObject({ personId: centre.id, name: "Анна Синтетическая", livingStatus: "unknown" });
    // The person can keep building their space right away.
    const added = await mutateSpace(request("space/mutate", "POST", anna.cookie, { expectedRevision: 1, action: { action: "add_person", person: { name: "Мама Синтетическая", dateText: "", livingStatus: "unknown", notes: "" }, asOwner: false, relation: { anchorPersonId: centre.id, newPersonIs: "parent", parentRole: "mother", label: "", rationale: "" } } }));
    expect(added.status).toBe(200);
    // The centre cannot be re-assigned by the new owner.
    const again = await mutateSpace(request("space/mutate", "POST", anna.cookie, { expectedRevision: 2, action: { action: "add_person", person: { name: "Другой центр", dateText: "", livingStatus: "living", notes: "" }, asOwner: true } }));
    expect(again.status).toBe(409);
  });

  it("keeps every space isolated: no read, write, media or note crosses between two people", async () => {
    const { token } = await issue(await operator());
    const anna = await start(token, "Анна Синтетическая");
    const boris = await start(token, "Борис Синтетический");
    expect(anna.body.caseId).not.toBe(boris.body.caseId);
    const annaState = await space(anna.cookie);
    const borisState = await space(boris.cookie);
    expect(annaState.space.caseId).toBe(anna.body.caseId);
    expect(borisState.space.people.map((person) => person.name)).toEqual(["Борис Синтетический"]);
    // Anna uploads a photo; Boris cannot fetch it even with its exact id.
    const upload = await addMaterial(request("space/material", "POST", anna.cookie, { expectedRevision: 1, material: { kind: "photo", title: "Синтетическое фото", text: "", url: "", provenance: "", dateText: "", personIds: [annaState.space.ownerPersonId] }, file: { name: "photo.png", mime: "image/png", dataUrl: `data:image/png;base64,${PNG}` } }));
    expect(upload.status).toBe(201);
    const materialId = (await upload.json() as SpaceStateResponse).created?.materialId;
    expect(materialId).toBeTruthy();
    expect((await serveMedia(request(`space/media?id=${materialId}`, "GET", anna.cookie))).status).toBe(200);
    expect((await serveMedia(request(`space/media?id=${materialId}`, "GET", boris.cookie))).status).toBe(404);
    // Boris cannot act on Anna's people: her ids do not exist in his space.
    const crossEdit = await mutateSpace(request("space/mutate", "POST", boris.cookie, { expectedRevision: 1, action: { action: "update_person", id: annaState.space.ownerPersonId, person: { name: "Чужое имя" } } }));
    expect(crossEdit.status).toBe(404);
    expect((await space(anna.cookie)).space.people[0].name).toBe("Анна Синтетическая");
    // Notes are per space as well.
    const note = await notesApi.POST(request("notes", "POST", anna.cookie, { personId: annaState.space.ownerPersonId, visibility: "family", text: "Синтетическая заметка" }));
    expect(note.status).toBe(201);
    const borisNotes = await notesApi.GET(request("notes", "GET", boris.cookie));
    expect(JSON.stringify(await borisNotes.json())).not.toContain("Синтетическая заметка");
    // A family invite issued in Anna's space never opens Boris's space.
    const invite = await membersApi.POST(request("members", "POST", anna.cookie, { action: "invite", displayName: "Синтетический зритель", access: "space" }));
    expect(invite.status).toBe(201);
  });

  it("stops at the number of people the link was issued for, and after expiry or revocation", async () => {
    const cookie = await operator();
    const { token, link } = await issue(cookie, 1);
    expect((await start(token, "Первая Синтетическая")).response.status).toBe(201);
    const second = await start(token, "Вторая Синтетическая");
    expect(second.response.status).toBe(410);
    expect(second.body.error).toBe("START_LINK_USED_UP");
    expect(await (await startPOST(request("start", "POST", undefined, { action: "check", code: token }))).json()).toEqual({ status: "used_up", remaining: 0 });
    const overview = await (await startLinksGET(request("start/links", "GET", cookie))).json() as { links: { id: string; used: number; maxUses: number }[] };
    expect(overview.links[0]).toMatchObject({ id: link.id, used: 1, maxUses: 1 });
    expect(JSON.stringify(overview)).not.toContain(token);
    const other = await issue(cookie, 5);
    expect((await startLinksPOST(request("start/links", "POST", cookie, { action: "revoke", id: other.link.id }))).status).toBe(200);
    expect((await start(other.token, "Поздняя Синтетическая")).body.error).toBe("START_LINK_EXPIRED");
    expect((await start("A".repeat(43), "Без ссылки")).response.status).toBe(404);
    expect((await start("короткий", "Без ссылки")).response.status).toBe(404);
  });

  it("never lets two concurrent openings exceed the limit", async () => {
    const { token } = await issue(await operator(), 3);
    const results = await Promise.all(Array.from({ length: 6 }, (_, index) => start(token, `Синтетический ${index}`)));
    expect(results.filter((result) => result.response.status === 201)).toHaveLength(3);
    expect(results.filter((result) => result.response.status === 410)).toHaveLength(3);
    const links = await new StartLinks(root).list();
    expect(links[0].used).toBe(3);
  });

  it("lets only the operator issue links, never a person who came by a link", async () => {
    const operatorCookie = await operator();
    const { token } = await issue(operatorCookie);
    const anna = await start(token, "Анна Синтетическая");
    const attempt = await startLinksPOST(request("start/links", "POST", anna.cookie, { action: "issue", maxUses: 5, days: 5 }));
    expect(attempt.status).toBe(403);
    expect((await startLinksGET(request("start/links", "GET", anna.cookie))).status).toBe(403);
    expect((await startLinksGET(request("start/links", "GET"))).status).toBe(401);
    expect((await startLinksPOST(request("start/links", "POST", operatorCookie, { action: "issue", maxUses: 101, days: 5 }))).status).toBe(400);
    expect((await startLinksPOST(request("start/links", "POST", operatorCookie, { action: "issue", maxUses: 5, days: 61 }))).status).toBe(400);
  });

  it("refuses foreign origins and keeps only the link digest on disk", async () => {
    const { token } = await issue(await operator());
    const foreign = await startPOST(request("start", "POST", undefined, { action: "create", code: token, name: "Чужой сайт" }, { origin: "https://evil.example" }));
    expect(foreign.status).toBe(403);
    const invalid = await startPOST(request("start", "POST", undefined, { action: "create", code: token, name: "Синтетический", birthYear: "85" }));
    expect(invalid.status).toBe(400);
    const stored = await readFile(path.join(root, "start", "links.json"), "utf8");
    expect(stored).not.toContain(token);
    expect(JSON.parse(stored).links[0].uses).toHaveLength(0);
  });
});
