import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { assertPrivateId, PrivateCaseError } from "./model";
import {
  DEFAULT_PRIVATE_ROOT,
  ensurePrivateDir,
  ensurePrivateRoot,
  readPrivateJson,
  withPrivateLock,
  writePrivateJson,
} from "./server-store";

export const SESSION_COOKIE = "fm_private_session";
export const DEFAULT_LOCAL_ORIGIN = "http://127.0.0.1:3000";
/** Owner session created by a one-use link: a month on that device; the server can revoke it (logout, sessions file). */
const OWNER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Owner sessions across every space of this deployment (start links create one space per person). */
const MAX_OWNER_SESSIONS = 500;
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const recordSchema = z
  .object({
    id: z.string().uuid(),
    caseId: z.string(),
    digest: digestSchema,
    expiresAt: z.iso.datetime(),
  })
  .strict();
const authSchema = z
  .object({
    bootstraps: z.array(recordSchema).max(100),
    sessions: z.array(recordSchema).max(MAX_OWNER_SESSIONS),
  })
  .strict();
type AuthState = z.infer<typeof authSchema>;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const constantEqual = (a: string, b: string) =>
  timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

/**
 * Two trusted shapes, nothing else: plain http on the loopback address for the
 * founder's own computer, or an https hostname served by a TLS proxy on the same
 * machine (private hosting). Paths, credentials, queries and fragments are refused.
 */
export function trustedOrigin(origin: string): URL {
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new PrivateCaseError("INVALID_LOCAL_ORIGIN");
  }
  const loopback = url.protocol === "http:" && url.hostname === "127.0.0.1";
  const hosted = url.protocol === "https:" && url.hostname !== "";
  if (
    (!loopback && !hosted) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new PrivateCaseError("INVALID_LOCAL_ORIGIN");
  return url;
}

/** True when the configured origin is served over https behind a proxy. */
export const isHostedOrigin = (origin: string) =>
  trustedOrigin(origin).protocol === "https:";

/** Protect reads too: a loopback socket alone does not stop DNS rebinding or CSRF. */
export function assertLocalRequest(
  request: Request,
  origin = DEFAULT_LOCAL_ORIGIN,
): void {
  const allowed = trustedOrigin(origin);
  const hosted = allowed.protocol === "https:";
  const incoming = new URL(request.url);
  // Next builds Route Handler URLs from its own listen address (localhost or
  // 127.0.0.1 and the listen port; the scheme follows X-Forwarded-Proto), never
  // from the client. That internal spelling is accepted only together with the
  // exact external Host below; client Origin and forwarded Host stay independent.
  const internalHost = ["localhost", "127.0.0.1"].includes(incoming.hostname);
  const nextInternalOrigin = hosted
    ? internalHost
    : internalHost && incoming.protocol === allowed.protocol &&
      incoming.port === allowed.port;
  if (
    (incoming.origin !== allowed.origin && !nextInternalOrigin) ||
    request.headers.get("host") !== allowed.host
  )
    throw new PrivateCaseError("HOST_FORBIDDEN");
  const forwardedHost = request.headers.get("x-forwarded-host");
  if (forwardedHost && forwardedHost !== allowed.host)
    throw new PrivateCaseError("HOST_FORBIDDEN");
  if (hosted) {
    // The app listens on loopback only; the TLS proxy in front of it must mark
    // every hop as https. A plain-http request that reached the port is refused.
    const hops = (request.headers.get("x-forwarded-proto") || "")
      .split(",")
      .map((part) => part.trim());
    if (hops.some((part) => part !== "https"))
      throw new PrivateCaseError("TRANSPORT_FORBIDDEN");
  }
  const requestOrigin = request.headers.get("origin");
  const mutation = !["GET", "HEAD", "OPTIONS"].includes(
    request.method.toUpperCase(),
  );
  if (
    (mutation && requestOrigin !== allowed.origin) ||
    (requestOrigin !== null && requestOrigin !== allowed.origin) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    throw new PrivateCaseError("ORIGIN_FORBIDDEN");
}

/** Shared cookie attributes; `Secure` is added for the hosted https origin. */
export const cookieAttributes = (secure: boolean) =>
  `HttpOnly; SameSite=Strict; Path=/api/private${secure ? "; Secure" : ""}`;

export function sessionCookie(
  token: string,
  expiresAt: string,
  secure = false,
): string {
  if (!tokenPattern.test(token) || !Number.isFinite(Date.parse(expiresAt)))
    throw new PrivateCaseError("INVALID_SESSION");
  return `${SESSION_COOKIE}=${token}; ${cookieAttributes(secure)}; Expires=${new Date(expiresAt).toUTCString()}`;
}
export function clearSessionCookie(secure = false): string {
  return `${SESSION_COOKIE}=; ${cookieAttributes(secure)}; Max-Age=0`;
}

export class LocalCaseAccess {
  readonly root: string;
  readonly origin: string;
  /** Cookies carry `Secure` when the trusted origin is https. */
  readonly secure: boolean;
  constructor(root = DEFAULT_PRIVATE_ROOT, origin = DEFAULT_LOCAL_ORIGIN) {
    if (!path.isAbsolute(root)) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
    this.root = root;
    const trusted = trustedOrigin(origin);
    this.origin = trusted.origin;
    this.secure = trusted.protocol === "https:";
  }
  private get directory() {
    return path.join(this.root, "auth");
  }
  private get file() {
    return path.join(this.directory, "sessions.json");
  }
  private async prepare() {
    await ensurePrivateRoot(this.root);
    await ensurePrivateDir(this.directory);
  }
  private async read(): Promise<AuthState> {
    const raw = await readPrivateJson(this.file);
    if (raw === null) return { bootstraps: [], sessions: [] };
    const parsed = authSchema.safeParse(raw);
    if (!parsed.success) throw new PrivateCaseError("AUTH_STORAGE_CORRUPT");
    for (const item of [...parsed.data.bootstraps, ...parsed.data.sessions])
      assertPrivateId(item.caseId);
    return parsed.data;
  }
  private prune(state: AuthState): AuthState {
    const live = (item: z.infer<typeof recordSchema>) =>
      Date.parse(item.expiresAt) > Date.now();
    return {
      bootstraps: state.bootstraps.filter(live),
      sessions: state.sessions.filter(live),
    };
  }
  private cookieToken(request: Request): string {
    const cookies = (request.headers.get("cookie") || "")
      .split(";")
      .map((part) => part.trim());
    const matches = cookies.filter((part) =>
      part.startsWith(`${SESSION_COOKIE}=`),
    );
    if (matches.length !== 1) throw new PrivateCaseError("UNAUTHORIZED");
    const token = matches[0].slice(SESSION_COOKIE.length + 1);
    if (!tokenPattern.test(token)) throw new PrivateCaseError("UNAUTHORIZED");
    return token;
  }

  async createBootstrap(
    caseId: string,
    ttlMs = 5 * 60 * 1000,
  ): Promise<{ token: string; expiresAt: string }> {
    assertPrivateId(caseId);
    if (!Number.isFinite(ttlMs) || ttlMs <= 0 || ttlMs > 10 * 60 * 1000)
      throw new PrivateCaseError("INVALID_EXPIRY");
    await this.prepare();
    return withPrivateLock(this.directory, "auth", async () => {
      const state = this.prune(await this.read());
      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + ttlMs).toISOString();
      // Creating a fresh launch capability revokes older unredeemed capabilities for this case.
      state.bootstraps = state.bootstraps.filter(
        (item) => item.caseId !== caseId,
      );
      state.bootstraps.push({
        id: randomUUID(),
        caseId,
        digest: digest(token),
        expiresAt,
      });
      if (state.bootstraps.length > 100)
        throw new PrivateCaseError("AUTH_LIMIT");
      await writePrivateJson(this.file, state);
      return { token, expiresAt };
    });
  }

  async exchange(
    request: Request,
    token: string,
  ): Promise<{ token: string; caseId: string; expiresAt: string }> {
    assertLocalRequest(request, this.origin);
    if (request.method !== "POST" || !tokenPattern.test(token))
      throw new PrivateCaseError("UNAUTHORIZED");
    await this.prepare();
    return withPrivateLock(this.directory, "auth", async () => {
      const state = this.prune(await this.read());
      const hash = digest(token);
      const found = state.bootstraps.find((item) =>
        constantEqual(item.digest, hash),
      );
      if (!found) throw new PrivateCaseError("UNAUTHORIZED");
      state.bootstraps = state.bootstraps.filter(
        (item) => item.id !== found.id,
      );
      const session = this.pushSession(state, found.caseId);
      await writePrivateJson(this.file, state);
      return { ...session, caseId: found.caseId };
    });
  }

  /**
   * Opens an owner session for a space created a moment ago through a start link.
   * The caller has already verified the start link and created the case; there is
   * no bootstrap step because the person is the one who just named themself.
   */
  async openSession(caseId: string): Promise<{ token: string; expiresAt: string }> {
    assertPrivateId(caseId);
    await this.prepare();
    return withPrivateLock(this.directory, "auth", async () => {
      const state = this.prune(await this.read());
      const session = this.pushSession(state, caseId);
      await writePrivateJson(this.file, state);
      return session;
    });
  }

  private pushSession(state: AuthState, caseId: string): { token: string; expiresAt: string } {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + OWNER_SESSION_TTL_MS).toISOString();
    state.sessions.push({ id: randomUUID(), caseId, digest: digest(token), expiresAt });
    if (state.sessions.length > MAX_OWNER_SESSIONS) throw new PrivateCaseError("AUTH_LIMIT");
    return { token, expiresAt };
  }

  async require(
    request: Request,
    caseId?: string,
  ): Promise<{ caseId: string; sessionId: string }> {
    assertLocalRequest(request, this.origin);
    if (caseId) assertPrivateId(caseId);
    const hash = digest(this.cookieToken(request));
    await this.prepare();
    const session = (await this.read()).sessions.find(
      (item) =>
        constantEqual(item.digest, hash) &&
        Date.parse(item.expiresAt) > Date.now(),
    );
    if (!session) throw new PrivateCaseError("UNAUTHORIZED");
    if (caseId && session.caseId !== caseId)
      throw new PrivateCaseError("CASE_FORBIDDEN");
    return { caseId: session.caseId, sessionId: session.id };
  }

  async revoke(request: Request): Promise<void> {
    if (request.method !== "POST")
      throw new PrivateCaseError("METHOD_FORBIDDEN");
    const session = await this.require(request);
    await withPrivateLock(this.directory, "auth", async () => {
      const state = this.prune(await this.read());
      state.sessions = state.sessions.filter(
        (item) => item.id !== session.sessionId,
      );
      await writePrivateJson(this.file, state);
    });
  }
}
