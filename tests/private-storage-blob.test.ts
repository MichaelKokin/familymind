import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import path from "node:path";

vi.mock("@vercel/blob", async () => (await import("./helpers/blob-stand")).createBlobStand());

import * as blobModule from "@vercel/blob";
import { LocalCaseAccess, SESSION_COOKIE } from "../src/private-case/access";
import { PrivateCaseStore } from "../src/private-case/server-store";
import { PrivateSpaceStore } from "../src/private-case/space-store";
import { blobKey, blobStorage } from "../src/private-case/storage-blob";
import { assistantAvailable, privateStorage } from "../src/private-case/storage";
import { readResearch } from "../src/private-case/research-server";
import { readCaseReport } from "../src/private-case/report";
import { getSpace, mutateSpace, serveMedia, type SpaceStateResponse } from "../src/private-case/space-api";
import * as sessionApi from "../src/private-case/session-api";
import * as membersApi from "../src/private-case/member-api";
import { syntheticResearch } from "../e2e/fixtures/private-research";

type FakeStore = Map<string, { bytes: Buffer; etag: string; uploadedAt: Date }>;
const fake = blobModule as unknown as { __store: FakeStore; __calls: string[] };
const root = "/familymind";
const origin = "http://127.0.0.1:3000";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZQAAAABJRU5ErkJggg==", "base64");
const syntheticCase = (id = "case_synthetic") => ({ schemaVersion: 1 as const, id, title: "SYNTHETIC blob case", revision: 0, updatedAt: new Date().toISOString(), subject: { personId: "synthetic-a", name: "Анна Учебная", dateText: "около 1900", livingStatus: "deceased" as const }, sources: [], known: [], question: "Синтетическая проверка", notes: "", aiRuns: [], reviews: [] });
function request(route: string, method = "GET", cookie?: string, body?: unknown) {
  return new Request(`${origin}/api/private/${route}`, { method, headers: { host: "127.0.0.1:3000", ...(method === "GET" ? {} : { origin, "Content-Type": "application/json" }), ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

beforeEach(() => { fake.__store.clear(); fake.__calls.length = 0; vi.stubEnv("FAMILYMIND_STORAGE", "blob"); vi.stubEnv("FAMILYMIND_PRIVATE_ROOT", root); vi.stubEnv("FAMILYMIND_ORIGIN", origin); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("private root inside a Vercel Blob store", () => {
  it("maps absolute virtual paths to keys and refuses escapes", () => {
    expect(privateStorage().kind).toBe("blob");
    expect(assistantAvailable()).toBe(false);
    expect(blobKey("/familymind/cases/a.json")).toBe("cases/a.json");
    expect(blobKey("/familymind")).toBe("");
    for (const bad of ["/elsewhere/cases/a.json", "/familymind/../x", "/familymind/cases/../../x", "relative/x"]) expect(() => blobKey(bad), bad).toThrow("UNSAFE_STORAGE_PATH");
    vi.stubEnv("FAMILYMIND_PRIVATE_ROOT", "relative");
    expect(() => blobKey("/familymind/x")).toThrow("BLOB_ROOT_REQUIRED");
  });

  it("keeps the case store's revisions, backups and locks on object keys", async () => {
    const store = new PrivateCaseStore(root);
    expect(await store.load("case_synthetic")).toBeNull();
    const first = await store.save(syntheticCase(), null);
    const second = await store.save({ ...first, notes: "Synthetic edit" }, first.revision);
    expect(second.revision).toBe(2);
    expect([...fake.__store.keys()].sort()).toEqual(["backups/case_synthetic/1.json", "cases/case_synthetic.json"]);
    expect(fake.__calls).toContain("put cases/.case_synthetic.lock");
    expect(fake.__calls).toContain("del cases/.case_synthetic.lock");
    // Mutable documents are always read from origin, never from the CDN cache.
    expect(fake.__calls.filter((call) => call.startsWith("get cases/case_synthetic.json")).every((call) => call.endsWith("fresh"))).toBe(true);
    await expect(store.save({ ...second, notes: "stale" }, first.revision)).rejects.toThrow("STALE_REVISION");
    expect((await store.load("case_synthetic"))?.notes).toBe("Synthetic edit");
    expect(await privateStorage().listFiles(path.join(root, "cases"))).toEqual(["case_synthetic.json"]);
    expect(await privateStorage().listFiles(path.join(root, "missing"))).toEqual([]);
  });

  it("serialises concurrent saves, expires stale locks and refuses writes after a lost lock", async () => {
    const store = new PrivateCaseStore(root);
    const first = await store.save(syntheticCase(), null);
    const results = await Promise.allSettled([store.save({ ...first, notes: "A" }, first.revision), store.save({ ...first, notes: "B" }, first.revision)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected" && String((result as PromiseRejectedResult).reason).includes("STALE_REVISION"))).toHaveLength(1);
    expect(fake.__store.has("cases/.case_synthetic.lock")).toBe(false);
    // A lock left by a crashed function older than the TTL is taken over.
    const current = (await store.load("case_synthetic"))!;
    fake.__store.set("cases/.case_synthetic.lock", { bytes: Buffer.from("old"), etag: '"old"', uploadedAt: new Date(Date.now() - 60_000) });
    expect((await store.save({ ...current, notes: "after stale lock" }, current.revision)).revision).toBe(current.revision + 1);
    // Inside a held lock, losing it (someone else took it over) stops every further write.
    await expect(blobStorage.withLock(path.join(root, "cases"), "case_synthetic", async () => {
      await blobStorage.writeJson(path.join(root, "cases", "probe.json"), { ok: true });
      fake.__store.set("cases/.case_synthetic.lock", { bytes: Buffer.from("stolen"), etag: '"stolen"', uploadedAt: new Date() });
      await blobStorage.writeJson(path.join(root, "cases", "probe.json"), { ok: false });
    })).rejects.toThrow("STORE_BUSY");
    expect(JSON.parse(fake.__store.get("cases/probe.json")!.bytes.toString("utf8"))).toEqual({ ok: true });
  });

  it("stores originals write-once and reads research and reports through the same root", async () => {
    const space = new PrivateSpaceStore(root);
    const written = await space.writeMedia("case_synthetic", "material_1", PNG, "image/png");
    expect(written).toMatchObject({ created: true, size: PNG.length });
    expect(await space.writeMedia("case_synthetic", "material_1", PNG, "image/png")).toMatchObject({ created: false });
    await expect(space.writeMedia("case_synthetic", "material_1", Buffer.concat([PNG, Buffer.from([0])]), "image/png")).rejects.toThrow("ORIGINAL_IMMUTABLE");
    expect(await space.hasMedia("case_synthetic", "material_1")).toBe(true);
    expect(await space.hasMedia("case_synthetic", "material_2")).toBe(false);
    const stored = fake.__store.get("space-media/case_synthetic/material_1.bin")!;
    expect(stored.bytes.equals(PNG)).toBe(true);
    await space.discardMedia("case_synthetic", "material_1");
    expect(await space.hasMedia("case_synthetic", "material_1")).toBe(false);
    await blobStorage.writeBytes(path.join(root, "research", "case_synthetic.json"), Buffer.from(JSON.stringify(syntheticResearch())));
    expect((await readResearch(root, "case_synthetic")).people.length).toBeGreaterThan(0);
    await expect(readResearch(root, "case_missing")).rejects.toMatchObject({ code: "ENOENT" });
    await blobStorage.writeBytes(path.join(root, "reports", "case_synthetic.html"), Buffer.from("<!doctype html><title>SYNTHETIC</title>"));
    expect(await readCaseReport(root, "case_synthetic")).toContain("SYNTHETIC");
    await expect(readCaseReport(root, "case_missing")).rejects.toThrow("REPORT_MISSING");
    await expect(blobStorage.readBytes(path.join(root, "reports", "case_synthetic.html"), 8)).rejects.toThrow("INVALID_STORED_DATA");
  });

  it("runs the owner and viewer flows end to end on the store", async () => {
    await new PrivateCaseStore(root).save(syntheticCase(), null);
    await blobStorage.writeBytes(path.join(root, "research", "case_synthetic.json"), Buffer.from(JSON.stringify(syntheticResearch())));
    const capability = await new LocalCaseAccess(root).createBootstrap("case_synthetic");
    const signIn = await sessionApi.POST(request("session", "POST", undefined, { token: capability.token }));
    expect(signIn.status).toBe(200);
    const ownerCookie = signIn.headers.getSetCookie()[0].split(";")[0];
    expect(ownerCookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
    expect([...fake.__store.keys()]).toContain("auth/sessions.json");
    const loaded = await getSpace(request("space", "GET", ownerCookie));
    expect(loaded.status).toBe(200);
    const state = await loaded.json() as SpaceStateResponse;
    expect(state.principal).toEqual({ role: "owner" });
    expect(state.assistant).toBe("unavailable");
    expect(state.snapshot?.people.map((person) => person.name)).toContain("Иван Учебный");
    const mutated = await mutateSpace(request("space/mutate", "POST", ownerCookie, { expectedRevision: 0, action: { action: "add_person", person: { name: "Пётр Примерный", dateText: "около 1905", livingStatus: "unknown", notes: "" }, asOwner: false, relation: { anchorPersonId: "synthetic-b", newPersonIs: "parent", parentRole: "father", label: "", rationale: "" } } }));
    expect(mutated.status).toBe(200);
    expect((await mutated.json() as SpaceStateResponse).space.revision).toBe(1);
    expect([...fake.__store.keys()]).toContain("space/case_synthetic.json");
    const invite = await membersApi.POST(request("members", "POST", ownerCookie, { action: "invite", displayName: "Synthetic viewer", access: "space" }));
    expect(invite.status).toBe(201);
    const exchange = await membersApi.POST(request("members", "POST", undefined, { action: "exchange", token: (await invite.json() as { token: string }).token }));
    const viewerCookie = exchange.headers.getSetCookie()[0].split(";")[0];
    const viewed = await getSpace(request("space", "GET", viewerCookie));
    expect(viewed.status).toBe(200);
    expect((await viewed.json() as SpaceStateResponse).principal).toMatchObject({ role: "viewer", displayName: "Synthetic viewer" });
    expect((await mutateSpace(request("space/mutate", "POST", viewerCookie, { expectedRevision: 1, action: { action: "guide_reset" } }))).status).toBe(403);
    expect((await serveMedia(request("space/media?id=material_missing", "GET", viewerCookie))).status).toBe(404);
    expect([...fake.__store.keys()].filter((key) => key.endsWith(".lock"))).toEqual([]);
  });
});
