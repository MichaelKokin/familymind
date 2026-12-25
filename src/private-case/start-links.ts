import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { assertPrivateId, PrivateCaseError, privateId } from "./model";
import {
  DEFAULT_PRIVATE_ROOT,
  ensurePrivateDir,
  ensurePrivateRoot,
  readPrivateJson,
  withPrivateLock,
  writePrivateJson,
} from "./server-store";

/**
 * Start links let people create their own family space without an operator.
 * The deployment's operator issues a link for a bounded number of people and
 * days; every person who opens it gets a separate case and space. Only the
 * SHA-256 of the link secret is stored, next to the list of spaces it created.
 */
export const START_LINK_MAX_USES = 100;
export const START_LINK_MAX_DAYS = 60;
const MAX_LINKS = 200;
/** Expired or revoked links stay visible to the operator for this long, then are dropped. */
const KEEP_EXPIRED_MS = 30 * 24 * 60 * 60 * 1000;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const timestamp = z.iso.datetime();
const linkSchema = z
  .object({
    id: z.string().uuid(),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    label: z.string().max(200),
    maxUses: z.number().int().min(1).max(START_LINK_MAX_USES),
    uses: z.array(z.object({ caseId: privateId, at: timestamp }).strict()).max(START_LINK_MAX_USES),
    createdAt: timestamp,
    expiresAt: timestamp,
    revokedAt: timestamp.nullable(),
    /** A link prepared for one family: its spaces start from a copy of this case's research snapshot. */
    seedCaseId: privateId.nullable().optional(),
  })
  .strict();
const stateSchema = z.object({ links: z.array(linkSchema).max(MAX_LINKS) }).strict();
type StartLink = z.infer<typeof linkSchema>;
type StartState = z.infer<typeof stateSchema>;

export type StartLinkStatus = "ready" | "used_up" | "expired" | "unknown";
export type StartLinkSummary = { id: string; label: string; maxUses: number; used: number; createdAt: string; expiresAt: string; revoked: boolean; seeded: boolean; status: Exclude<StartLinkStatus, "unknown"> };

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const equal = (a: string, b: string) => timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

function statusOf(link: StartLink | null, now = Date.now()): StartLinkStatus {
  if (!link) return "unknown";
  if (link.revokedAt || Date.parse(link.expiresAt) <= now) return "expired";
  if (link.uses.length >= link.maxUses) return "used_up";
  return "ready";
}

function summary(link: StartLink): StartLinkSummary {
  const status = statusOf(link);
  return {
    id: link.id,
    label: link.label,
    maxUses: link.maxUses,
    used: link.uses.length,
    createdAt: link.createdAt,
    expiresAt: link.expiresAt,
    revoked: link.revokedAt !== null,
    seeded: Boolean(link.seedCaseId),
    status: status === "unknown" ? "expired" : status,
  };
}

export class StartLinks {
  readonly root: string;
  constructor(root = DEFAULT_PRIVATE_ROOT) {
    if (!path.isAbsolute(root)) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
    this.root = root;
  }
  private get directory() {
    return path.join(this.root, "start");
  }
  private get file() {
    return path.join(this.directory, "links.json");
  }
  private async prepare() {
    await ensurePrivateRoot(this.root);
    await ensurePrivateDir(this.directory);
  }
  private async read(): Promise<StartState> {
    const raw = await readPrivateJson(this.file);
    if (raw === null) return { links: [] };
    const parsed = stateSchema.safeParse(raw);
    if (!parsed.success) throw new PrivateCaseError("START_STORAGE_CORRUPT");
    return parsed.data;
  }
  private find(state: StartState, token: string): StartLink | null {
    if (!tokenPattern.test(token)) return null;
    const hash = digest(token);
    return state.links.find((link) => equal(link.digest, hash)) ?? null;
  }

  /** Issues a link for `maxUses` people valid for `days`; the secret is returned once and never stored. */
  async issue(input: { maxUses: number; days: number; label?: string; seedCaseId?: string | null }): Promise<{ token: string; link: StartLinkSummary }> {
    const { maxUses, days } = input;
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > START_LINK_MAX_USES) throw new PrivateCaseError("INVALID_START_LINK");
    if (!Number.isInteger(days) || days < 1 || days > START_LINK_MAX_DAYS) throw new PrivateCaseError("INVALID_EXPIRY");
    const label = (input.label ?? "").trim().slice(0, 200);
    const seedCaseId = input.seedCaseId ? assertPrivateId(input.seedCaseId) : null;
    await this.prepare();
    return withPrivateLock(this.directory, "links", async () => {
      const state = await this.read();
      const now = Date.now();
      state.links = state.links.filter((link) => Date.parse(link.revokedAt ?? link.expiresAt) > now - KEEP_EXPIRED_MS);
      if (state.links.length >= MAX_LINKS) throw new PrivateCaseError("AUTH_LIMIT");
      const token = randomBytes(32).toString("base64url");
      const link: StartLink = {
        id: randomUUID(),
        digest: digest(token),
        label,
        maxUses,
        uses: [],
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + days * 24 * 60 * 60 * 1000).toISOString(),
        revokedAt: null,
        seedCaseId,
      };
      state.links.push(link);
      await writePrivateJson(this.file, state);
      return { token, link: summary(link) };
    });
  }

  /** What a person holding `token` may do; reveals nothing beyond the status and remaining places. */
  async check(token: string): Promise<{ status: StartLinkStatus; remaining: number }> {
    await this.prepare();
    const link = this.find(await this.read(), token);
    const status = statusOf(link);
    return { status, remaining: status === "ready" && link ? link.maxUses - link.uses.length : 0 };
  }

  /** Takes one place on the link for a new case id. Concurrent openings never exceed maxUses. */
  async reserve(token: string, caseId: string): Promise<{ linkId: string; seedCaseId: string | null }> {
    assertPrivateId(caseId);
    await this.prepare();
    return withPrivateLock(this.directory, "links", async () => {
      const state = await this.read();
      const link = this.find(state, token);
      const status = statusOf(link);
      if (!link || status !== "ready")
        throw new PrivateCaseError(status === "used_up" ? "START_LINK_USED_UP" : status === "expired" ? "START_LINK_EXPIRED" : "START_LINK_UNKNOWN");
      link.uses.push({ caseId, at: new Date().toISOString() });
      await writePrivateJson(this.file, state);
      return { linkId: link.id, seedCaseId: link.seedCaseId ?? null };
    });
  }

  /** Gives the place back when creating the space failed after reserve(). */
  async release(linkId: string, caseId: string): Promise<void> {
    await this.prepare();
    await withPrivateLock(this.directory, "links", async () => {
      const state = await this.read();
      const link = state.links.find((item) => item.id === linkId);
      if (!link) return;
      link.uses = link.uses.filter((use) => use.caseId !== caseId);
      await writePrivateJson(this.file, state);
    });
  }

  async list(): Promise<StartLinkSummary[]> {
    await this.prepare();
    return (await this.read()).links.map(summary).reverse();
  }

  async revoke(linkId: string): Promise<StartLinkSummary> {
    await this.prepare();
    return withPrivateLock(this.directory, "links", async () => {
      const state = await this.read();
      const link = state.links.find((item) => item.id === linkId);
      if (!link) throw new PrivateCaseError("START_LINK_NOT_FOUND");
      link.revokedAt ??= new Date().toISOString();
      await writePrivateJson(this.file, state);
      return summary(link);
    });
  }
}
