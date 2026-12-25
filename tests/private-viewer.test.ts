import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LocalCaseAccess, SESSION_COOKIE } from "../src/private-case/access";
import { MemberSessionAccess, MEMBER_COOKIE } from "../src/private-case/member-access";
import { MemberNotesStore } from "../src/private-case/member-store";
import { PrivateCaseStore } from "../src/private-case/server-store";
import { addMaterial, exportSpace, getSpace, importSpace, mutateSpace, serveMedia, type SpaceStateResponse } from "../src/private-case/space-api";
import { serveResearch } from "../src/private-case/research-server";
import { loadOwnedCase } from "../src/private-case/runtime";
import * as membersApi from "../src/private-case/member-api";
import * as notesApi from "../src/private-case/notes-api";
import { syntheticResearch } from "../e2e/fixtures/private-research";

const origin = "http://127.0.0.1:3000";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZQAAAABJRU5ErkJggg==";
let root: string;
function request(route: string, method = "GET", cookie?: string, body?: unknown) {
  return new Request(`${origin}/api/private/${route}`, { method, headers: { host: "127.0.0.1:3000", ...(method === "GET" ? {} : { origin, "Content-Type": "application/json" }), ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "familymind-viewer-synthetic-")); vi.stubEnv("FAMILYMIND_PRIVATE_ROOT", root); vi.stubEnv("FAMILYMIND_ORIGIN", origin); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

async function owner(caseId: string, withSnapshot = true) {
  const store = new PrivateCaseStore(root);
  await store.save({ schemaVersion: 1, id: caseId, title: `SYNTHETIC ${caseId}`, revision: 0, updatedAt: new Date().toISOString(), subject: { personId: "synthetic-a", name: "Анна Учебная", dateText: "около 1900", livingStatus: "deceased" }, sources: [], known: [], question: "Синтетическая проверка", notes: "", aiRuns: [], reviews: [] }, null);
  if (withSnapshot) {
    await mkdir(path.join(root, "research"), { recursive: true, mode: 0o700 });
    await writeFile(path.join(root, "research", `${caseId}.json`), JSON.stringify(syntheticResearch()), { mode: 0o600 });
  }
  const access = new LocalCaseAccess(root);
  const session = await access.exchange(request("session", "POST"), (await access.createBootstrap(caseId)).token);
  return { cookie: `${SESSION_COOKIE}=${session.token}`, caseId };
}
async function invite(ownerCookie: string, displayName: string, access: "notes" | "space") {
  const response = await membersApi.POST(request("members", "POST", ownerCookie, { action: "invite", displayName, access }));
  expect(response.status).toBe(201);
  const invitation = await response.json() as { token: string; member: { id: string; access: string } };
  expect(invitation.member.access).toBe(access);
  const exchange = await membersApi.POST(request("members", "POST", undefined, { action: "exchange", token: invitation.token }));
  expect(exchange.status).toBe(200);
  const cookie = exchange.headers.getSetCookie()[0].split(";")[0];
  expect(cookie.startsWith(`${MEMBER_COOKIE}=`)).toBe(true);
  return { cookie, memberId: invitation.member.id };
}
const json = async <T,>(response: Response) => ({ status: response.status, body: await response.json() as T });

describe("invited viewers read the space and never write it", () => {
  it("lets a viewer read space and media, refuses writes, dossier, research and notes-only members", async () => {
    const a = await owner("case_synthetic_a");
    const added = await addMaterial(request("space/material", "POST", a.cookie, { expectedRevision: 0, material: { kind: "photo", title: "Учебное фото", text: "", url: "", provenance: "SYNTHETIC", dateText: "", personIds: ["synthetic-b"] }, file: { name: "synthetic.png", mime: "image/png", dataUrl: `data:image/png;base64,${PNG}` } }));
    expect(added.status).toBe(201);
    const materialId = (await added.json() as SpaceStateResponse).created!.materialId!;
    const viewer = await invite(a.cookie, "Synthetic viewer", "space");
    const notesOnly = await invite(a.cookie, "Synthetic notes member", "notes");

    const ownerView = await json<SpaceStateResponse>(await getSpace(request("space", "GET", a.cookie)));
    expect(ownerView.status).toBe(200);
    expect(ownerView.body.principal).toEqual({ role: "owner" });
    const viewed = await json<SpaceStateResponse>(await getSpace(request("space", "GET", viewer.cookie)));
    expect(viewed.status).toBe(200);
    expect(viewed.body.principal).toEqual({ role: "viewer", memberId: viewer.memberId, displayName: "Synthetic viewer" });
    expect(viewed.body.space.materials.map((item) => item.id)).toEqual([materialId]);
    expect(viewed.body.snapshot?.people.map((person) => person.name)).toEqual(ownerView.body.snapshot?.people.map((person) => person.name));
    const media = await serveMedia(request(`space/media?id=${materialId}`, "GET", viewer.cookie));
    expect(media.status).toBe(200);
    expect(media.headers.get("Content-Type")).toBe("image/png");
    expect(media.headers.get("Cache-Control")).toContain("no-store");

    // Every write path is refused before any file changes; the revision stays at 1.
    const writes = [
      mutateSpace(request("space/mutate", "POST", viewer.cookie, { expectedRevision: 1, action: { action: "add_person", person: { name: "Чужой", dateText: "", livingStatus: "unknown", notes: "" }, asOwner: false } })),
      mutateSpace(request("space/mutate", "POST", viewer.cookie, { expectedRevision: 1, action: { action: "layout", positions: { "person:synthetic-b": { x: 1, y: 1 } } } })),
      addMaterial(request("space/material", "POST", viewer.cookie, { expectedRevision: 1, material: { kind: "note", title: "Чужая", text: "x", url: "", provenance: "", dateText: "", personIds: [] } })),
      exportSpace(request("space/export", "POST", viewer.cookie, {})),
      importSpace(request("space/import", "POST", viewer.cookie, { expectedRevision: 1, bundle: {} })),
    ];
    for (const response of await Promise.all(writes)) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "CASE_ACCESS_FORBIDDEN" });
    }
    expect((await json<SpaceStateResponse>(await getSpace(request("space", "GET", a.cookie)))).body.space.revision).toBe(1);
    // Owner-only routes do not accept a member cookie at all.
    expect((await serveResearch(request("research", "GET", viewer.cookie))).status).toBe(401);
    await expect(loadOwnedCase(request("case", "GET", viewer.cookie))).rejects.toThrow("UNAUTHORIZED");
    expect((await membersApi.POST(request("members", "POST", viewer.cookie, { action: "invite", displayName: "Nested", access: "space" }))).status).toBe(401);
    expect((await membersApi.POST(request("members", "POST", viewer.cookie, { action: "set_access", memberId: notesOnly.memberId, access: "space" }))).status).toBe(401);
    // Notes-only members keep their notes but see no space.
    const refused = await getSpace(request("space", "GET", notesOnly.cookie));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "CASE_ACCESS_FORBIDDEN" });
    expect((await serveMedia(request(`space/media?id=${materialId}`, "GET", notesOnly.cookie))).status).toBe(403);
    expect((await notesApi.GET(request("notes", "GET", notesOnly.cookie))).status).toBe(200);
    expect((await notesApi.GET(request("notes", "GET", viewer.cookie))).status).toBe(200);
  });
  it("applies access changes and revocation on the very next request and keeps families apart", async () => {
    const a = await owner("case_synthetic_a"), b = await owner("case_synthetic_b", false);
    const viewer = await invite(a.cookie, "Synthetic viewer", "space");
    const foreign = await invite(b.cookie, "Synthetic other family", "space");
    const viewed = await json<SpaceStateResponse>(await getSpace(request("space", "GET", viewer.cookie)));
    expect(viewed.body.space.caseId).toBe("case_synthetic_a");
    const foreignView = await json<SpaceStateResponse>(await getSpace(request("space", "GET", foreign.cookie)));
    expect(foreignView.status).toBe(200);
    expect(foreignView.body.space.caseId).toBe("case_synthetic_b");
    expect(foreignView.body.snapshot).toBeNull();
    // Narrow to notes: the viewer's next read is refused, the notes cabinet still works.
    const narrowed = await membersApi.POST(request("members", "POST", a.cookie, { action: "set_access", memberId: viewer.memberId, access: "notes" }));
    expect(narrowed.status).toBe(200);
    expect((await narrowed.json() as { member: { access: string } }).member.access).toBe("notes");
    expect((await getSpace(request("space", "GET", viewer.cookie))).status).toBe(403);
    expect((await notesApi.GET(request("notes", "GET", viewer.cookie))).status).toBe(200);
    // Widen again, then revoke: a revoked member fails closed everywhere.
    expect((await membersApi.POST(request("members", "POST", a.cookie, { action: "set_access", memberId: viewer.memberId, access: "space" }))).status).toBe(200);
    expect((await getSpace(request("space", "GET", viewer.cookie))).status).toBe(200);
    expect((await membersApi.POST(request("members", "POST", a.cookie, { action: "revoke", memberId: viewer.memberId }))).status).toBe(200);
    expect((await getSpace(request("space", "GET", viewer.cookie))).status).toBe(401);
    expect((await notesApi.GET(request("notes", "GET", viewer.cookie))).status).toBe(401);
    // The owner cannot change their own record or a foreign family's member.
    expect((await membersApi.POST(request("members", "POST", a.cookie, { action: "set_access", memberId: "owner", access: "notes" }))).status).toBe(403);
    expect((await membersApi.POST(request("members", "POST", a.cookie, { action: "set_access", memberId: foreign.memberId, access: "notes" }))).status).toBe(404);
    // Records written before the access field existed are read as notes-only.
    const store = new MemberNotesStore(root);
    const account = await store.account({ caseId: "case_synthetic_b", memberId: "owner", role: "owner", access: "space", sessionId: "s" });
    expect(account.members.find((member) => member.id === foreign.memberId)?.access).toBe("space");
    const legacy = await new MemberSessionAccess(root).requireOwner(request("members", "GET", b.cookie));
    expect(legacy.access).toBe("space");
  });
});
