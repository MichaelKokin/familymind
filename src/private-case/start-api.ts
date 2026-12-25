import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { assertLocalRequest, sessionCookie } from "./access";
import { clearMemberCookie } from "./member-access";
import { assertPrivateId, PrivateCaseError } from "./model";
import { queueResearch, scheduleResearch } from "./research-api";
import { researchMode } from "./research-mode";
import { parseResearch, type PrivateResearch } from "./research-model";
import { MAX_RESEARCH_BYTES, readResearch } from "./research-server";
import { boundedJson, privateFailure, privateJson, privateRuntime } from "./runtime";
import type { PrivateCaseStore } from "./server-store";
import { applySpaceAction, initialSpace, type SpaceContext } from "./space-logic";
import { PrivateSpaceStore, sha256Hex } from "./space-store";
import { privateStorage } from "./storage";
import { START_LINK_MAX_DAYS, START_LINK_MAX_USES, StartLinks } from "./start-links";
import { startText } from "../i18n/start";

import { isStartCase, START_CASE_PREFIX } from "./start-model";
export { isStartCase, START_CASE_PREFIX };

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
const codeSchema = z.string().max(100);
const startRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("check"), code: codeSchema }).strict(),
  z
    .object({
      action: z.literal("create"),
      code: codeSchema,
      name: z.string().trim().min(1).max(200),
      birthYear: z.string().trim().regex(/^(\d{4})?$/).default(""),
      birthPlace: z.string().trim().max(200).default(""),
    })
    .strict(),
]);
export type StartPerson = { name: string; birthYear: string; birthPlace: string };

function startFailure(error: unknown) {
  if (error instanceof PrivateCaseError) {
    if (error.code === "START_LINK_UNKNOWN") return privateJson({ error: error.code }, 404);
    if (error.code === "START_LINK_USED_UP" || error.code === "START_LINK_EXPIRED") return privateJson({ error: error.code }, 410);
    if (error.code === "START_LINK_NOT_FOUND") return privateJson({ error: error.code }, 404);
  }
  return privateFailure(error);
}

/**
 * Creates the case document and the space of a person who arrived by a start link,
 * with that person as the space's centre. The case subject is the same person
 * (status "unknown" in the research model, which treats it as possibly living),
 * so the people list never shows them twice.
 */
export async function createStartSpace(store: PrivateCaseStore, caseId: string, input: StartPerson, seedCaseId: string | null = null): Promise<{ personId: string; snapshot: PrivateResearch | null }> {
  if (!isStartCase(caseId)) throw new PrivateCaseError("INVALID_ID");
  if (seedCaseId) return createSeededSpace(store, caseId, input, seedCaseId);
  const now = new Date().toISOString();
  const context: SpaceContext = {
    now,
    snapshotPeopleIds: new Set(),
    snapshotOwnerId: null,
    snapshotRelationships: [],
    newId: (prefix) => `${prefix}_${randomUUID()}`,
  };
  const name = input.name.trim();
  const dateText = input.birthYear ? fill(startText.birthYearText, { year: input.birthYear }) : "";
  const notes = input.birthPlace ? fill(startText.birthPlaceNote, { place: input.birthPlace.trim() }) : "";
  const { space, created } = applySpaceAction(
    initialSpace(caseId, null, now),
    { action: "add_person", person: { name, dateText, livingStatus: "living", notes }, asOwner: true },
    context,
  );
  const personId = created.personId;
  if (!personId) throw new PrivateCaseError("REQUEST_FAILED");
  await store.save(
    {
      schemaVersion: 1,
      id: caseId,
      title: fill(startText.caseTitle, { name }),
      revision: 0,
      updatedAt: now,
      subject: { personId, name, dateText, livingStatus: "unknown" },
      sources: [],
      known: [],
      question: startText.caseQuestion,
      notes: "",
      aiRuns: [],
      reviews: [],
    },
    null,
  );
  await new PrivateSpaceStore(store.root).save(space, 0);
  return { personId, snapshot: null };
}

/**
 * A link prepared for one family: the new space starts from a copy of the seed
 * case's research snapshot (the family's tree, photos and sources gathered
 * earlier), and the snapshot's owner card is the centre. The typed name only
 * titles the case; nothing is guessed from it.
 */
async function createSeededSpace(store: PrivateCaseStore, caseId: string, input: StartPerson, seedCaseId: string): Promise<{ personId: string; snapshot: PrivateResearch }> {
  assertPrivateId(seedCaseId);
  const bytes = await privateStorage().readBytes(path.join(store.root, "research", `${seedCaseId}.json`), MAX_RESEARCH_BYTES, { fresh: true });
  if (!bytes) throw new PrivateCaseError("START_SEED_MISSING");
  const snapshot = parseResearch(JSON.parse(bytes.toString("utf8")));
  const ownerId = snapshot.owner.personId;
  if (!ownerId) throw new PrivateCaseError("START_SEED_INVALID");
  await privateStorage().writeBytes(path.join(store.root, "research", `${caseId}.json`), bytes, { overwrite: false });
  const now = new Date().toISOString();
  const name = input.name.trim();
  await store.save(
    {
      schemaVersion: 1,
      id: caseId,
      title: fill(startText.caseTitle, { name }),
      revision: 0,
      updatedAt: now,
      subject: { personId: ownerId, name: snapshot.owner.name.slice(0, 1000), dateText: "", livingStatus: "unknown" },
      sources: [],
      known: [],
      question: startText.caseQuestion,
      notes: "",
      aiRuns: [],
      reviews: [],
    },
    null,
  );
  // The copy is read back through the normal reader so the space records the same digest the app will see.
  const stored = await readResearch(store.root, caseId);
  await new PrivateSpaceStore(store.root).save(initialSpace(caseId, sha256Hex(Buffer.from(JSON.stringify(stored))), now), 0);
  return { personId: ownerId, snapshot: stored };
}

/** The first searches of a prepared space: up to three people explicitly marked deceased, nearest generations first. */
export async function queueFirstSearches(root: string, caseId: string, snapshot: PrivateResearch): Promise<string[]> {
  const subjects = snapshot.people
    .filter((person) => person.livingStatus === "deceased" && person.id !== snapshot.owner.personId)
    .sort((a, b) => a.generation - b.generation)
    .slice(0, 3);
  const queued: string[] = [];
  for (const person of subjects) {
    try { queued.push((await queueResearch(root, caseId, person.id)).id); }
    catch { /* a person that cannot be searched is skipped, the others still start */ }
  }
  return queued;
}

/** POST /api/private/start — `check` a start link, or `create` the person's own space and sign them in. */
export async function startPOST(request: Request) {
  try {
    const { store, access } = privateRuntime();
    assertLocalRequest(request, access.origin);
    if (request.method !== "POST") throw new PrivateCaseError("METHOD_FORBIDDEN");
    const parsed = startRequestSchema.safeParse(await boundedJson(request, 4096));
    if (!parsed.success) throw new PrivateCaseError("INVALID_REQUEST");
    const links = new StartLinks(store.root);
    if (parsed.data.action === "check") return privateJson(await links.check(parsed.data.code));
    const caseId = `${START_CASE_PREFIX}${randomUUID()}`;
    const { linkId, seedCaseId } = await links.reserve(parsed.data.code, caseId);
    let created: Awaited<ReturnType<typeof createStartSpace>>;
    try {
      created = await createStartSpace(store, caseId, parsed.data, seedCaseId);
    } catch (error) {
      await links.release(linkId, caseId).catch(() => undefined);
      throw error;
    }
    const session = await access.openSession(caseId);
    // A prepared family space starts its researcher at once, where the subscription CLI is available.
    let searches = 0;
    if (created.snapshot && researchMode() !== "off") {
      const jobIds = await queueFirstSearches(store.root, caseId, created.snapshot);
      searches = jobIds.length;
      if (jobIds.length) await scheduleResearch(store.root, caseId, jobIds);
    }
    const response = privateJson({ caseId, searches }, 201);
    response.headers.append("Set-Cookie", sessionCookie(session.token, session.expiresAt, access.secure));
    // Starting a space of one's own replaces a member identity held in this browser.
    response.headers.append("Set-Cookie", clearMemberCookie(access.secure));
    return response;
  } catch (error) {
    return startFailure(error);
  }
}

const operatorSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("issue"),
      maxUses: z.number().int().min(1).max(START_LINK_MAX_USES),
      days: z.number().int().min(1).max(START_LINK_MAX_DAYS),
      label: z.string().max(200).default(""),
    })
    .strict(),
  z.object({ action: z.literal("revoke"), id: z.string().uuid() }).strict(),
]);

/** Only the owner of an operator-made case (not one created through a start link) manages start links. */
async function requireOperator(request: Request) {
  const { store, access } = privateRuntime();
  const session = await access.require(request);
  if (isStartCase(session.caseId)) throw new PrivateCaseError("START_OPERATOR_FORBIDDEN");
  if (!(await store.load(session.caseId))) throw new PrivateCaseError("CASE_NOT_FOUND");
  return new StartLinks(store.root);
}

/** GET /api/private/start/links — the operator's overview of issued links (never the secrets). */
export async function startLinksGET(request: Request) {
  try {
    const links = await requireOperator(request);
    return privateJson({ links: await links.list() });
  } catch (error) {
    return startFailure(error);
  }
}

/** POST /api/private/start/links — `issue` a link (secret returned once) or `revoke` one. */
export async function startLinksPOST(request: Request) {
  try {
    const links = await requireOperator(request);
    if (request.method !== "POST") throw new PrivateCaseError("METHOD_FORBIDDEN");
    const parsed = operatorSchema.safeParse(await boundedJson(request, 2048));
    if (!parsed.success) throw new PrivateCaseError("INVALID_REQUEST");
    if (parsed.data.action === "revoke") return privateJson({ link: await links.revoke(parsed.data.id) });
    const issued = await links.issue(parsed.data);
    return privateJson(issued, 201);
  } catch (error) {
    return startFailure(error);
  }
}
