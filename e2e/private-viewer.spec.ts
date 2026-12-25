import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { LocalCaseAccess } from "../src/private-case/access";
import { PrivateCaseStore } from "../src/private-case/server-store";
import type { PrivateCase } from "../src/private-case/model";
import type { SpaceStateResponse } from "../src/private-case/space-api";
import type { MemberAccount } from "../src/private-case/member-model";
import { syntheticResearch } from "./fixtures/private-research";
import { exploreText as explore } from "../src/i18n/explore";
import { notesText as n } from "../src/i18n/notes";
import { spaceText as s } from "../src/i18n/space";

const origin = "http://127.0.0.1:3001";
const root = process.env.FAMILYMIND_PRIVATE_E2E_ROOT!;
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZQAAAABJRU5ErkJggg==";
// Playwright's request context sends no Origin header on its own; the server requires it for every mutation.
const post = (target: Page, route: string, data: unknown) => target.request.post(`${origin}/api/private/${route}`, { data, headers: { origin, "content-type": "application/json" } });

test("an invited viewer sees the owner's space read-only until the owner narrows or revokes the grant", async ({ page, browser }) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(15_000);
  expect(await readFile(path.join(root, ".synthetic-e2e-owned"), "utf8")).toBe("family-mind-synthetic-e2e\n");
  const caseId = `viewer-synthetic-${randomUUID()}`;
  const now = new Date().toISOString();
  const value: PrivateCase = { schemaVersion: 1, id: caseId, title: "СИНТЕТИЧЕСКОЕ пространство зрителя", revision: 0, updatedAt: now, subject: { personId: "synthetic-a", name: "Анна Учебная", dateText: "около 1900", livingStatus: "deceased" }, sources: [], known: [], question: "Учебный вопрос", notes: "Только вымышленное дело.", aiRuns: [], reviews: [] };
  await new PrivateCaseStore(root).save(value, null);
  await mkdir(path.join(root, "research"), { recursive: true, mode: 0o700 });
  await writeFile(path.join(root, "research", `${caseId}.json`), JSON.stringify(syntheticResearch()), { mode: 0o600 });
  const { token } = await new LocalCaseAccess(root, origin).createBootstrap(caseId);

  // Owner: open the space, add one photo material through the API of the signed-in browser.
  await page.goto(`/case#token=${encodeURIComponent(token)}&view=explore`);
  await expect(page.getByTestId("private-explore")).toBeVisible();
  await expect(page.getByTestId("research-map").getByRole("button", { name: /^Иван Учебный, Вы,/ })).toBeVisible();
  const added = await post(page, "space/material", { expectedRevision: 0, material: { kind: "photo", title: "Учебное фото зрителя", text: "", url: "", provenance: "СИНТЕТИЧЕСКИЙ альбом", dateText: "", personIds: ["synthetic-b"] }, file: { name: "synthetic.png", mime: "image/png", dataUrl: `data:image/png;base64,${PNG_BASE64}` } });
  expect(added.status()).toBe(201);
  const materialId = ((await added.json()) as SpaceStateResponse).created!.materialId!;

  // Owner: invite a viewer from the cabinet; the invitation link points at the space.
  await page.goto("/case/members");
  await expect(page.getByTestId("member-notes")).toBeVisible();
  await page.getByLabel(n.inviteName).fill("Synthetic viewer");
  await page.getByLabel(n.inviteAccess).selectOption("space");
  await page.getByRole("button", { name: n.invite, exact: true }).click();
  const link = page.getByLabel(n.inviteLink, { exact: true });
  await expect(link).toBeVisible();
  const invitation = await link.inputValue();
  expect(invitation.startsWith(`${origin}/case/explore#memberToken=`)).toBe(true);
  const account = (await (await page.request.get(`${origin}/api/private/members`)).json()) as MemberAccount;
  const member = account.members.find((item) => item.displayName === "Synthetic viewer")!;
  expect(member.access).toBe("space");
  const memberRow = page.getByTestId(`member-${member.id}`);
  await expect(memberRow).toContainText(n.accessLabel.space);

  const viewerContext = await browser.newContext();
  const viewer = await viewerContext.newPage();
  viewer.setDefaultTimeout(15_000);
  const expectLocked = async (target: Page) => {
    await target.goto("/case/explore");
    await expect(target.getByRole("heading", { name: explore.locked, exact: true })).toBeVisible();
    await expect(target.getByTestId("viewer-banner")).toHaveCount(0);
  };
  try {
    await viewer.goto(invitation);
    await expect(viewer).toHaveURL(`${origin}/case/explore`);
    await expect(viewer.getByTestId("private-explore")).toBeVisible();
    await expect(viewer.getByTestId("viewer-banner")).toContainText("Synthetic viewer");
    await expect(viewer.getByTestId("viewer-banner")).toContainText("Учебный владелец");
    const map = viewer.getByTestId("research-map");
    await expect(map.getByRole("button", { name: /^Иван Учебный, Центр,/ })).toBeVisible();
    await expect(map.getByRole("button", { name: /^Анна Учебная, Мать,/ })).toBeVisible();
    await expect(map.getByRole("button", { name: `${s.materialKinds.photo}: Учебное фото зрителя` })).toBeVisible();
    await expect(viewer.getByTestId("research-inspector").getByText(s.asCentre, { exact: true })).toBeVisible();
    await expect(viewer.getByTestId("viewer-state")).toContainText(s.viewOnly);
    await expect(viewer.getByTestId("add-menu")).toHaveCount(0);
    await expect(viewer.getByTestId("space-guide")).toHaveCount(0);
    await expect(viewer.getByTestId("first-callout")).toHaveCount(0);
    await expect(viewer.getByRole("button", { name: `＋ ${s.add.parent}` })).toHaveCount(0);
    await expect(viewer.locator("summary", { hasText: s.more })).toHaveCount(0);
    // Server side: reads allowed, every write and every owner-only route refused.
    expect((await viewer.request.get(`${origin}/api/private/space/media?id=${encodeURIComponent(materialId)}`)).status()).toBe(200);
    expect((await viewer.request.get(`${origin}/api/private/case`)).status()).toBe(401);
    expect((await viewer.request.get(`${origin}/api/private/research`)).status()).toBe(401);
    expect((await viewer.request.get(`${origin}/api/private/chat`)).status()).toBe(401);
    const mutation = await post(viewer, "space/mutate", { expectedRevision: 1, action: { action: "layout", positions: { "person:synthetic-b": { x: 5, y: 5 } } } });
    expect(mutation.status()).toBe(403);
    expect(await mutation.json()).toEqual({ error: "CASE_ACCESS_FORBIDDEN" });
    expect((await post(viewer, "space/export", {})).status()).toBe(403);
    expect((await post(viewer, "members", { action: "invite", displayName: "Nested", access: "space" })).status()).toBe(401);
    // Without the Origin header even a viewer's write is stopped earlier, by the same-origin check.
    expect((await viewer.request.post(`${origin}/api/private/space/export`, { data: {} })).status()).toBe(403);
    // Dragging is disabled: the owner's layout revision never changes from the viewer's window.
    expect(((await (await viewer.request.get(`${origin}/api/private/space`)).json()) as SpaceStateResponse).space.revision).toBe(1);

    // Owner narrows the grant to notes: the viewer's next load is refused, the cabinet still works.
    await memberRow.getByRole("button", { name: n.limitToNotes, exact: true }).click();
    await expect(page.getByText(n.accessChanged, { exact: true })).toBeVisible();
    await expect(memberRow).toContainText(n.accessLabel.notes);
    await expectLocked(viewer);
    await viewer.goto("/case/members");
    await expect(viewer.getByTestId("member-notes")).toBeVisible();
    await expect(viewer.getByText(n.openSpace)).toHaveCount(0);

    // Owner widens the grant again: the space is back, with the cabinet link to it.
    await memberRow.getByRole("button", { name: n.grantSpace, exact: true }).click();
    await expect(memberRow).toContainText(n.accessLabel.space);
    await viewer.goto("/case/members");
    await expect(viewer.getByRole("link", { name: `${n.openSpace} →` })).toBeVisible();
    await viewer.goto("/case/explore");
    await expect(viewer.getByTestId("viewer-banner")).toBeVisible();

    // The viewer signs out; the owner then revokes the member, so even a fresh exchange is impossible.
    await viewer.getByRole("button", { name: explore.viewerSignOut, exact: true }).click();
    await expect(viewer.getByRole("heading", { name: explore.locked, exact: true })).toBeVisible();
    await memberRow.getByRole("button", { name: n.revoke, exact: true }).click();
    await expect(page.getByText(n.revokeDone, { exact: true })).toBeVisible();
    await viewer.goto(invitation);
    await expect(viewer.getByRole("heading", { name: explore.locked, exact: true })).toBeVisible();
    expect((await viewer.request.get(`${origin}/api/private/space`)).status()).toBe(401);
  } finally {
    await viewerContext.close();
  }
  // The owner keeps full control throughout.
  await page.goto("/case/explore");
  await expect(page.getByTestId("add-menu")).toBeVisible();
  await expect(page.getByTestId("space-save-state")).toHaveAttribute("data-revision", "1");
});
