import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LocalCaseAccess, SESSION_COOKIE, assertLocalRequest, clearSessionCookie, isHostedOrigin, sessionCookie, trustedOrigin } from "../src/private-case/access";
import { MemberSessionAccess, MEMBER_COOKIE, clearMemberCookie, memberSessionCookie } from "../src/private-case/member-access";
import { PrivateCaseStore } from "../src/private-case/server-store";
import * as sessionApi from "../src/private-case/session-api";
import * as membersApi from "../src/private-case/member-api";
import { getSpace } from "../src/private-case/space-api";

// Hosted mode: the app listens on loopback, a TLS proxy on the same machine terminates
// https for one hostname and forwards every request with X-Forwarded-Proto: https.
const hosted = "https://family.example.test";
const hostedHeaders = { host: "family.example.test", "x-forwarded-proto": "https", "x-forwarded-host": "family.example.test" };
// Next builds Route Handler URLs from its own listen address, never from the client.
const internal = (route: string) => `https://localhost:3000/api/private/${route}`;
function hostedRequest(route: string, method = "GET", extra: Record<string, string> = {}, body?: unknown, cookie?: string) {
  return new Request(internal(route), { method, headers: { ...hostedHeaders, ...(method === "GET" ? {} : { origin: hosted, "Content-Type": "application/json" }), ...(cookie ? { cookie } : {}), ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "familymind-hosting-synthetic-")); vi.stubEnv("FAMILYMIND_PRIVATE_ROOT", root); vi.stubEnv("FAMILYMIND_ORIGIN", hosted); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

describe("trusted origins", () => {
  it("accepts loopback http and https hostnames only", () => {
    expect(trustedOrigin("http://127.0.0.1:3000").origin).toBe("http://127.0.0.1:3000");
    expect(trustedOrigin(hosted).host).toBe("family.example.test");
    expect(trustedOrigin("https://family.example.test:443").host).toBe("family.example.test");
    expect(isHostedOrigin(hosted)).toBe(true);
    expect(isHostedOrigin("http://127.0.0.1:3008")).toBe(false);
    for (const bad of ["http://family.example.test", "http://localhost:3000", "http://0.0.0.0:3000", "https://family.example.test/case", "https://user:pw@family.example.test", "https://family.example.test/?x=1", "https://family.example.test/#f", "ftp://family.example.test", "not a url"]) {
      expect(() => trustedOrigin(bad), bad).toThrow("INVALID_LOCAL_ORIGIN");
    }
  });
  it("marks cookies Secure only for the hosted origin", () => {
    const token = "a".repeat(43), expires = new Date(Date.now() + 60_000).toISOString();
    expect(new LocalCaseAccess(root, hosted).secure).toBe(true);
    expect(new LocalCaseAccess(root).secure).toBe(false);
    expect(sessionCookie(token, expires, true)).toContain("HttpOnly; SameSite=Strict; Path=/api/private; Secure; Expires=");
    expect(sessionCookie(token, expires)).not.toContain("Secure");
    expect(clearSessionCookie(true)).toBe(`${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/api/private; Secure; Max-Age=0`);
    expect(memberSessionCookie(token, expires, true)).toContain("; Secure; Expires=");
    expect(clearMemberCookie(true)).toContain("; Secure; Max-Age=0");
    expect(clearMemberCookie()).not.toContain("Secure");
  });
});

describe("requests behind the TLS proxy", () => {
  it("requires the exact external Host and an https-only forwarded chain", () => {
    expect(() => assertLocalRequest(hostedRequest("case"), hosted)).not.toThrow();
    expect(() => assertLocalRequest(new Request("http://127.0.0.1:3000/api/private/case", { headers: hostedHeaders }), hosted)).not.toThrow();
    expect(() => assertLocalRequest(new Request("https://family.example.test/api/private/case", { headers: hostedHeaders }), hosted)).not.toThrow();
    expect(() => assertLocalRequest(hostedRequest("case", "GET", { host: "evil.example.test" }), hosted)).toThrow("HOST_FORBIDDEN");
    expect(() => assertLocalRequest(hostedRequest("case", "GET", { host: "family.example.test:3000" }), hosted)).toThrow("HOST_FORBIDDEN");
    expect(() => assertLocalRequest(hostedRequest("case", "GET", { "x-forwarded-host": "evil.example.test" }), hosted)).toThrow("HOST_FORBIDDEN");
    expect(() => assertLocalRequest(new Request("http://evil.example.test/api/private/case", { headers: hostedHeaders }), hosted)).toThrow("HOST_FORBIDDEN");
    expect(() => assertLocalRequest(hostedRequest("case", "GET", { "x-forwarded-proto": "http" }), hosted)).toThrow("TRANSPORT_FORBIDDEN");
    expect(() => assertLocalRequest(hostedRequest("case", "GET", { "x-forwarded-proto": "https, http" }), hosted)).toThrow("TRANSPORT_FORBIDDEN");
    expect(() => assertLocalRequest(new Request(internal("case"), { headers: { host: "family.example.test" } }), hosted)).toThrow("TRANSPORT_FORBIDDEN");
    expect(() => assertLocalRequest(hostedRequest("case", "GET", { "sec-fetch-site": "cross-site" }), hosted)).toThrow("ORIGIN_FORBIDDEN");
    expect(() => assertLocalRequest(hostedRequest("case", "GET", { origin: "https://evil.example.test" }), hosted)).toThrow("ORIGIN_FORBIDDEN");
    expect(() => assertLocalRequest(hostedRequest("space/mutate", "POST", { origin: "https://evil.example.test" }), hosted)).toThrow("ORIGIN_FORBIDDEN");
    expect(() => assertLocalRequest(hostedRequest("space/mutate", "POST", { origin: "http://family.example.test" }), hosted)).toThrow("ORIGIN_FORBIDDEN");
    expect(() => assertLocalRequest(hostedRequest("space/mutate", "POST"), hosted)).not.toThrow();
    // The local-only configuration keeps refusing anything that is not the loopback origin.
    expect(() => assertLocalRequest(hostedRequest("case"))).toThrow("HOST_FORBIDDEN");
  });
  it("issues Secure owner and member sessions and serves the space through the proxy", async () => {
    const store = new PrivateCaseStore(root);
    await store.save({ schemaVersion: 1, id: "case_hosted", title: "SYNTHETIC HOSTED", revision: 0, updatedAt: new Date().toISOString(), subject: { personId: "synthetic_person", name: "Учебный Человек", dateText: "около 1900", livingStatus: "deceased" }, sources: [], known: [], question: "Синтетическая проверка", notes: "", aiRuns: [], reviews: [] }, null);
    const capability = await new LocalCaseAccess(root, hosted).createBootstrap("case_hosted");
    const signIn = await sessionApi.POST(hostedRequest("session", "POST", {}, { token: capability.token }));
    expect(signIn.status).toBe(200);
    const cookies = signIn.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=/api/private; Secure; Expires=`));
    expect(cookies[1]).toBe(clearMemberCookie(true));
    const ownerCookie = cookies[0].split(";")[0];
    expect((await getSpace(hostedRequest("space", "GET", {}, undefined, ownerCookie))).status).toBe(200);
    // A request that reached the port without the proxy is refused even with a valid session.
    expect((await getSpace(hostedRequest("space", "GET", { "x-forwarded-proto": "http" }, undefined, ownerCookie))).status).toBe(403);
    expect((await getSpace(new Request("http://127.0.0.1:3000/api/private/space", { headers: { host: "127.0.0.1:3000", cookie: ownerCookie } }))).status).toBe(403);
    const invite = await membersApi.POST(hostedRequest("members", "POST", {}, { action: "invite", displayName: "Synthetic viewer", access: "space" }, ownerCookie));
    expect(invite.status).toBe(201);
    const invitation = await invite.json() as { token: string; member: { access: string } };
    expect(invitation.member.access).toBe("space");
    const exchange = await membersApi.POST(hostedRequest("members", "POST", {}, { action: "exchange", token: invitation.token }));
    expect(exchange.status).toBe(200);
    const memberCookies = exchange.headers.getSetCookie();
    expect(memberCookies[0]).toMatch(new RegExp(`^${MEMBER_COOKIE}=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=/api/private; Secure; Expires=`));
    expect(memberCookies[1]).toBe(clearSessionCookie(true));
    const viewerCookie = memberCookies[0].split(";")[0];
    const viewed = await getSpace(hostedRequest("space", "GET", {}, undefined, viewerCookie));
    expect(viewed.status).toBe(200);
    expect((await viewed.json() as { principal: unknown }).principal).toEqual({ role: "viewer", memberId: invitation.member && (await new MemberSessionAccess(root, hosted).require(hostedRequest("space", "GET", {}, undefined, viewerCookie))).memberId, displayName: "Synthetic viewer" });
  });
});
