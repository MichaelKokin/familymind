import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { LocalCaseAccess } from "../src/private-case/access";
import { PrivateCaseStore } from "../src/private-case/server-store";
import { StartLinks } from "../src/private-case/start-links";
import { startLinkText as links, startText as t } from "../src/i18n/start";
import { exploreText as explore } from "../src/i18n/explore";
import { familyPageText as familyPage } from "../src/i18n/family-page";
import { spaceText as s } from "../src/i18n/space";
import { researcherText as r } from "../src/i18n/researcher";
import type { SpaceStateResponse, SpaceBundle } from "../src/private-case/space-api";

const origin = "http://127.0.0.1:3001";
const root = process.env.FAMILYMIND_PRIVATE_E2E_ROOT!;

test("clean install: one ancestor question reaches the configured agent, a sourced hypothesis survives export and import", async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(15_000);
  await page.setViewportSize({ width: 390, height: 844 });
  // Use the shipped CLI entry point, with no prepared dossier or founder configuration.
  const issued = await promisify(execFile)(process.execPath, ["scripts/print-start-link.mjs", "--uses", "1", "--days", "1", "--stdout"], {
    env: { ...process.env, FAMILYMIND_STORAGE: "fs", FAMILYMIND_PRIVATE_ROOT: root, FAMILYMIND_ORIGIN: origin },
  });
  const url = issued.stdout.match(/http:\/\/127\.0\.0\.1:3001\/start#code=[A-Za-z0-9_-]+/)?.[0];
  expect(Boolean(url)).toBe(true); // Do not print a capability into test output.
  await page.goto(url!);
  await page.getByLabel(t.name).fill("Анна Синтетическая");
  await page.getByRole("button", { name: t.submit }).click();
  await expect(page).toHaveURL(/\/case\/explore$/);
  await page.getByRole("button", { name: new RegExp(familyPage.family.openMap) }).click();
  const inspector = page.getByTestId("research-inspector");
  await expect(inspector.getByRole("heading", { name: "Анна Синтетическая", exact: true })).toBeVisible();
  await expect(page.getByTestId("research-start")).toHaveCount(0); // Owner is living.
  await inspector.getByRole("button", { name: `＋ ${s.add.parent}`, exact: true }).click();
  const form = page.getByTestId("person-form");
  await form.getByLabel(s.personName, { exact: true }).fill("Пётр Учебный");
  await form.getByLabel(s.personDate, { exact: true }).fill("1900 — 1960");
  await form.getByRole("combobox", { name: new RegExp(s.personStatus) }).selectOption("deceased");
  await form.getByLabel(s.parentRole).selectOption("father");
  await form.getByRole("button", { name: s.save, exact: true }).click();
  await expect(form).toHaveCount(0);
  const question = "Какой документ подтверждает место рождения?";
  await inspector.getByLabel(r.question).fill(question);
  // A refused start must be shown as a failure, not silently treated as success.
  await page.route("**/api/private/space/research", async (route) => route.request().method() === "POST"
    ? route.fulfill({ status: 409, contentType: "application/json", body: '{"error":"RESEARCH_UNAVAILABLE"}' }) : route.continue());
  await inspector.getByRole("button", { name: r.findAnswer, exact: true }).click();
  await expect(inspector.getByRole("alert")).toHaveText(r.startFailed);
  await page.unroute("**/api/private/space/research");
  await inspector.getByRole("button", { name: r.findAnswer, exact: true }).click();
  await expect.poll(async () => {
    const state = await (await page.request.get("/api/private/space/research")).json();
    return state.jobs.map((job: { status: string; error: string; searches: number }) => ({ status: job.status, error: job.error, searches: job.searches }));
  }, { timeout: 60_000 }).toEqual([expect.objectContaining({ status: "found", searches: 1 })]);
  await expect(page.getByTestId("research-strip")).toContainText("Найдено кандидатов: 1");
  const jobs = await (await page.request.get("/api/private/space/research")).json();
  expect(jobs.jobs).toEqual([expect.objectContaining({ question, status: "found", dropped: 1, searches: 1 })]);
  await page.getByTestId("research-strip").getByRole("button", { name: r.open }).click();
  await expect(inspector.getByTestId("find-status")).toHaveText(s.findStatus.candidate);
  await expect(inspector.getByRole("link", { name: new RegExp(s.findOpenSource) })).toHaveAttribute("href", "https://archive.example.test/record/42");
  await expect(inspector).toContainText("Место не указано");
  await expect(inspector).toContainText("Открыть карточку и сверить место");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: ".local/research-journey-synthetic.png", fullPage: true });
  await inspector.getByRole("button", { name: s.findKeep, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(inspector.getByTestId("find-status")).toHaveText(s.findStatus.accepted);
  const state = async () => await (await page.request.get("/api/private/space")).json() as SpaceStateResponse;
  const saved = await state();
  expect(saved.snapshot).toBeNull();
  expect(saved.space.finds).toEqual([expect.objectContaining({ status: "accepted", decisionReason: s.findKeepReason })]);
  expect(saved.space.relationships[0].evidenceStatus).toBe("hypothesis");
  expect(saved.space.materials[0].origin).toBe("external_find");
  expect(saved.space.people.find((person) => person.id === saved.space.ownerPersonId)?.name).toBe("Анна Синтетическая");
  const downloadEvent = page.waitForEvent("download");
  await page.locator("summary", { hasText: s.more }).first().click();
  await page.getByRole("button", { name: s.exportSpace }).click();
  const download = await downloadEvent;
  const bundlePath = (await download.path())!;
  const bundle = JSON.parse(await readFile(bundlePath, "utf8")) as SpaceBundle;
  expect(bundle.space.finds).toEqual(saved.space.finds);
  await page.reload();
  await expect(page.getByTestId("private-explore")).toBeVisible();
  // New spaces start on the family view after reload; open the same canvas.
  if (await page.getByTestId("family-page").isVisible()) await page.getByRole("button", { name: new RegExp(familyPage.family.openMap) }).click();
  await page.locator("summary", { hasText: s.more }).first().click();
  await page.getByRole("button", { name: s.importSpace }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(s.importFile, { exact: true }).setInputFiles(bundlePath);
  await dialog.getByRole("button", { name: s.checkImport, exact: true }).click();
  await expect(dialog.getByTestId("import-preview")).toBeVisible();
  await dialog.getByRole("button", { name: s.importConfirm, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const restored = await state();
  expect(restored.space.finds).toEqual(saved.space.finds);
  expect(restored.space.materials).toEqual(saved.space.materials);
  expect(restored.space.relationships[0].evidenceStatus).toBe("hypothesis");
});

test("a start link lets two people each open their own family space, then stops at its limit", async ({ browser }) => {
  test.setTimeout(90_000);
  expect(await readFile(path.join(root, ".synthetic-e2e-owned"), "utf8")).toBe("family-mind-synthetic-e2e\n");
  const { token } = await new StartLinks(root).issue({ maxUses: 2, days: 1, label: "СИНТЕТИЧЕСКИЕ тестеры" });

  async function open(name: string) {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(`/start#code=${encodeURIComponent(token)}`);
    await expect(page.getByRole("heading", { name: t.title })).toBeVisible();
    // The secret leaves the address bar once the page has read it.
    await expect.poll(() => page.url()).not.toContain("code=");
    await page.getByLabel(t.name).fill(name);
    await page.getByLabel(new RegExp(`^${t.birthYear}`)).fill("1985");
    await page.getByRole("button", { name: t.submit }).click();
    await expect(page).toHaveURL(/\/case\/explore$/);
    await expect(page.getByTestId("private-explore")).toBeVisible();
    // A space opened by a start link begins on the family page; the map is one tap away.
    await expect(page.getByTestId("family-page")).toContainText(name);
    await page.getByRole("button", { name: new RegExp(familyPage.family.openMap) }).click();
    await expect(page.getByTestId("research-map").getByRole("button", { name: new RegExp(`^${name}, ${explore.owner},`) })).toBeVisible();
    // An empty new space gets the first-visit hint.
    await expect(page.getByTestId("first-callout")).toBeVisible();
    return { context, page };
  }

  const anna = await open("Анна Синтетическая");
  const boris = await open("Борис Синтетический");
  // Each person sees only their own family.
  await expect(anna.page.getByTestId("research-map").getByText("Борис Синтетический")).toHaveCount(0);
  await expect(boris.page.getByTestId("research-map").getByText("Анна Синтетическая")).toHaveCount(0);
  // The new space has no operator dossier or report links.
  await expect(anna.page.getByRole("link", { name: explore.back })).toHaveCount(0);

  // Both places are taken: a third person is told so, and nothing is created.
  const third = await browser.newContext();
  const page = await third.newPage();
  await page.goto(`/start#code=${encodeURIComponent(token)}`);
  await expect(page.getByRole("heading", { name: t.usedUp })).toBeVisible();
  for (const item of [anna, boris]) await item.context.close();
  await third.close();
});

test("the operator issues a start link from the members page and a newcomer cannot", async ({ page, browser }) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(15_000);
  expect(await readFile(path.join(root, ".synthetic-e2e-owned"), "utf8")).toBe("family-mind-synthetic-e2e\n");
  const caseId = `operator-synthetic-${randomUUID()}`;
  await new PrivateCaseStore(root).save({ schemaVersion: 1, id: caseId, title: "СИНТЕТИЧЕСКОЕ дело оператора", revision: 0, updatedAt: new Date().toISOString(), subject: { personId: "synthetic-a", name: "Анна Учебная", dateText: "около 1900", livingStatus: "deceased" }, sources: [], known: [], question: "Синтетический вопрос", notes: "", aiRuns: [], reviews: [] }, null);
  const { token } = await new LocalCaseAccess(root, origin).createBootstrap(caseId);
  await page.goto(`/case#token=${encodeURIComponent(token)}`);
  await expect(page.getByTestId("private-case")).toBeVisible();
  await page.goto("/case/members");
  await expect(page.getByRole("heading", { name: links.title })).toBeVisible();
  const label = `Synthetic operator invitation ${randomUUID()}`;
  await page.getByLabel(links.label, { exact: true }).fill(label);
  await page.getByLabel(links.uses).fill("1");
  await page.getByRole("button", { name: links.issue }).click();
  const url = (await page.getByTestId("start-link-url").textContent()) ?? "";
  expect(url).toMatch(/\/start#code=[A-Za-z0-9_-]{43}$/);

  // The person who comes by that link gets a space, but no start-link panel of their own.
  const context = await browser.newContext();
  const newcomer = await context.newPage();
  newcomer.setDefaultTimeout(15_000);
  await newcomer.goto(url);
  await newcomer.getByLabel(t.name).fill("Вера Синтетическая");
  await newcomer.getByRole("button", { name: t.submit }).click();
  await expect(newcomer).toHaveURL(/\/case\/explore$/);
  await newcomer.goto("/case/members");
  await expect(newcomer.getByTestId("member-notes")).toBeVisible();
  await expect(newcomer.getByRole("heading", { name: links.title })).toHaveCount(0);
  await context.close();
  await page.reload();
  await expect(page.getByRole("listitem").filter({ hasText: label }).getByText("пришло 1 из 1", { exact: true })).toBeVisible();
});
