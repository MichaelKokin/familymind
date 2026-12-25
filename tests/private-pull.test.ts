import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

vi.mock("@vercel/blob", async () => (await import("./helpers/blob-stand")).createBlobStand());

import * as blobModule from "@vercel/blob";
import type { BlobStand } from "./helpers/blob-stand";
import { blobStorage } from "../src/private-case/storage-blob";
import { fsStorage } from "../src/private-case/storage-fs";
// @ts-expect-error The operator script is intentionally plain Node.js.
import { BACKUP_DIRECTORIES, collectBackupFiles, MANIFEST_NAME } from "../scripts/backup-private-root.mjs";
// @ts-expect-error The operator script is intentionally plain Node.js.
import { restoreBackup } from "../scripts/restore-private-root.mjs";
// @ts-expect-error The operator script is intentionally plain Node.js.
import { collectHostedFiles, HOSTED_ARCHIVE_PATTERN, pullHostedBackup } from "../scripts/pull-private-root.mjs";

const stand = blobModule as unknown as BlobStand;
const root = "/familymind";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZQAAAABJRU5ErkJggg==", "base64");
const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
/** Synthetic hosted root: the application's data plus everything a copy must leave behind. */
const APP_FILES: Record<string, Buffer> = {
  "cases/case_synthetic.json": json({ id: "case_synthetic", title: "SYNTHETIC", revision: 2 }),
  "backups/case_synthetic/1.json": json({ revision: 1 }),
  "backups/case_synthetic/2.json": json({ revision: 2 }),
  "research/case_synthetic.json": json({ people: [] }),
  "research/case_synthetic/work/notes.txt": Buffer.from("synthetic working notes\n"),
  "space/case_synthetic.json": json({ caseId: "case_synthetic", revision: 1 }),
  "space-media/case_synthetic/material_1.bin": PNG,
  "space-backups/case_synthetic/0.json": json({ revision: 0 }),
  "member-notes/case_synthetic.json": json({ notes: [] }),
  "chat/case_synthetic.json": json({ turns: [] }),
  "chat-backups/case_synthetic/1.json": json({ turns: [] }),
  "reports/case_synthetic.html": Buffer.from("<!doctype html><title>SYNTHETIC</title>\n"),
};
const SKIPPED_KEYS: Record<string, Buffer> = {
  "auth/sessions.json": json({ sessions: [] }),
  "member-auth/sessions.json": json({ sessions: [] }),
  "cases/.case_synthetic.lock": Buffer.from("2026-11-08T00:00:00.000Z"),
  "space/.write-1.tmp": Buffer.from("partial"),
  "jobs/run_1/log.txt": Buffer.from("transient"),
};
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const byPath = <T extends { path: string }>(files: T[]) => [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
const cleanup: string[] = [];
const temp = async (name: string) => { const directory = await fs.mkdtemp(path.join(tmpdir(), `familymind-${name}-`)); cleanup.push(directory); return directory; };
const seed = (files: Record<string, Buffer>) => { for (const [key, bytes] of Object.entries(files)) stand.__store.set(key, { bytes, etag: `"${sha256(bytes)}"`, uploadedAt: new Date(), contentType: "application/octet-stream", cacheControlMaxAge: 60, allowOverwrite: true }); };
async function writeTree(directory: string, files: Record<string, Buffer>) {
  for (const [relative, bytes] of Object.entries(files)) {
    const target = path.join(directory, ...relative.split("/"));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
  }
}

beforeEach(() => { stand.__store.clear(); stand.__calls.length = 0; stand.__failures.clear(); stand.__settings.pageSize = null; stand.__settings.beforeGet = null; vi.stubEnv("FAMILYMIND_STORAGE", "blob"); vi.stubEnv("FAMILYMIND_PRIVATE_ROOT", root); });
afterEach(async () => { vi.unstubAllEnvs(); for (const directory of cleanup.splice(0)) await fs.rm(directory, { recursive: true, force: true }); });

describe("listing a storage tree", () => {
  it("walks the hosted store page by page and skips lock objects and temporaries", async () => {
    seed({ ...APP_FILES, ...SKIPPED_KEYS });
    stand.__settings.pageSize = 2;
    expect(await blobStorage.listTree(path.posix.join(root, "backups"))).toEqual([
      { path: "case_synthetic/1.json", size: APP_FILES["backups/case_synthetic/1.json"].length },
      { path: "case_synthetic/2.json", size: APP_FILES["backups/case_synthetic/2.json"].length },
    ]);
    expect((await blobStorage.listTree(path.posix.join(root, "cases"))).map((file) => file.path)).toEqual(["case_synthetic.json"]);
    expect((await blobStorage.listTree(path.posix.join(root, "space"))).map((file) => file.path)).toEqual(["case_synthetic.json"]);
    expect(await blobStorage.listTree(path.posix.join(root, "missing"))).toEqual([]);
    expect((await blobStorage.listTree(root)).map((file) => file.path)).toEqual([...Object.keys(APP_FILES), "auth/sessions.json", "jobs/run_1/log.txt", "member-auth/sessions.json"].sort());
    expect(stand.__calls.filter((call) => call.startsWith("list <all>") && call.includes("cursor=")).length).toBeGreaterThan(0);
    await expect(blobStorage.listTree("/elsewhere")).rejects.toThrow("UNSAFE_STORAGE_PATH");
    // The copy takes the application's directories in backup order and nothing else.
    const expected = BACKUP_DIRECTORIES.flatMap((directory: string) => Object.keys(APP_FILES).filter((key) => key.startsWith(`${directory}/`)).sort());
    expect((await collectHostedFiles(blobStorage, root)).map((file: { path: string }) => file.path)).toEqual(expected);
  });

  it("walks a disk tree the same way and refuses symbolic links", async () => {
    const directory = await temp("tree");
    await writeTree(directory, { ...APP_FILES, ...SKIPPED_KEYS });
    expect(await fsStorage.listTree(path.join(directory, "backups"))).toEqual(await blobStorage.listTree(path.posix.join(root, "backups")).then(() => [
      { path: "case_synthetic/1.json", size: APP_FILES["backups/case_synthetic/1.json"].length },
      { path: "case_synthetic/2.json", size: APP_FILES["backups/case_synthetic/2.json"].length },
    ]));
    expect((await fsStorage.listTree(path.join(directory, "space"))).map((file) => file.path)).toEqual(["case_synthetic.json"]);
    expect((await fsStorage.listTree(path.join(directory, "research"))).map((file) => file.path)).toEqual(["case_synthetic.json", "case_synthetic/work/notes.txt"]);
    expect(await fsStorage.listTree(path.join(directory, "missing"))).toEqual([]);
    await expect(fsStorage.listTree(path.join(directory, "cases", "case_synthetic.json"))).rejects.toThrow("UNSAFE_STORAGE_PATH");
    await fs.symlink(path.join(directory, "cases", "case_synthetic.json"), path.join(directory, "research", "alias.json"));
    await expect(fsStorage.listTree(path.join(directory, "research"))).rejects.toThrow("UNSAFE_STORAGE_PATH");
  });
});

describe("case:pull — a verified copy of the hosted root", () => {
  it("downloads only the application's directories into an archive that restores and matches a local backup", async () => {
    seed({ ...APP_FILES, ...SKIPPED_KEYS });
    stand.__settings.pageSize = 3;
    const out = await temp("pull-out");
    const result = await pullHostedBackup(blobStorage, root, out, { app: "test" });
    expect(result.files).toBe(Object.keys(APP_FILES).length);
    expect(result.changed).toEqual([]);
    expect(path.basename(result.archive)).toMatch(HOSTED_ARCHIVE_PATTERN);
    expect((await fs.stat(result.archive)).mode & 0o777).toBe(0o600);
    expect(result.digest).toBe(sha256(await fs.readFile(result.archive)));
    // Every read went to origin, never through the CDN cache; secrets and locks were never requested.
    const reads = stand.__calls.filter((call) => call.startsWith("get "));
    expect(reads.length).toBe(Object.keys(APP_FILES).length);
    expect(reads.every((call) => call.endsWith("fresh"))).toBe(true);
    expect(reads.some((call) => call.includes("auth/") || call.includes(".lock") || call.includes(".tmp") || call.includes("jobs/"))).toBe(false);
    const restored = await temp("pull-restore");
    const outcome = await restoreBackup(result.archive, restored);
    expect(outcome.problems).toEqual([]);
    expect(outcome.files).toBe(Object.keys(APP_FILES).length);
    for (const [relative, bytes] of Object.entries(APP_FILES)) expect((await fs.readFile(path.join(restored, ...relative.split("/")))).equals(bytes), relative).toBe(true);
    expect(await fs.stat(path.join(restored, "auth")).catch(() => null)).toBeNull();
    // The manifest lists exactly what case:backup would write for the same files on a disk.
    const local = await temp("pull-local");
    await writeTree(local, APP_FILES);
    const manifest = JSON.parse(await fs.readFile(path.join(restored, MANIFEST_NAME), "utf8"));
    expect(byPath(manifest.files)).toEqual(byPath(await collectBackupFiles(local)));
    expect(manifest).toMatchObject({ format: "family-mind-backup", version: 1, app: "test", rootName: "familymind", directories: BACKUP_DIRECTORIES, source: { kind: "blob", root } });
  });

  it("keeps a document saved during the copy and stops when it keeps changing", async () => {
    seed(APP_FILES);
    const out = await temp("pull-out");
    const key = "cases/case_synthetic.json";
    const newer = json({ id: "case_synthetic", title: "SYNTHETIC", revision: 3, notes: "saved while the copy ran" });
    stand.__settings.beforeGet = (pathname) => { if (pathname === key && !stand.__store.get(key)!.bytes.equals(newer)) stand.__store.set(key, { ...stand.__store.get(key)!, bytes: newer }); };
    const result = await pullHostedBackup(blobStorage, root, out, { app: "test" });
    expect(result.changed).toEqual([key]);
    const restored = await temp("pull-restore");
    expect((await restoreBackup(result.archive, restored)).problems).toEqual([]);
    expect((await fs.readFile(path.join(restored, "cases", "case_synthetic.json"))).equals(newer)).toBe(true);
    // A key that changes on every read cannot be copied consistently; nothing half-made is left behind.
    let counter = 0;
    stand.__settings.beforeGet = (pathname) => { if (pathname === key) stand.__store.set(key, { ...stand.__store.get(key)!, bytes: Buffer.concat([newer, Buffer.from(String(counter++))]) }); };
    await expect(pullHostedBackup(blobStorage, root, out, { app: "test" })).rejects.toThrow("меняется во время копирования");
    expect((await fs.readdir(out)).filter((name) => HOSTED_ARCHIVE_PATTERN.test(name))).toEqual([path.basename(result.archive)]);
  });

  it("fails closed on a broken download or an empty store, and keeps only the newest archives", async () => {
    const out = await temp("pull-out");
    await expect(pullHostedBackup(blobStorage, root, out, { app: "test" })).rejects.toThrow("нет данных");
    seed(APP_FILES);
    stand.__failures.set("space-media/case_synthetic/material_1.bin", 1);
    await expect(pullHostedBackup(blobStorage, root, out, { app: "test" })).rejects.toThrow();
    expect((await fs.readdir(out)).filter((name) => name.endsWith(".tar.gz") || name.endsWith(".partial.tar"))).toEqual([]);
    for (const name of ["familymind-hosted-backup-20260101-000000.tar.gz", "familymind-hosted-backup-20260102-000000.tar.gz", "familymind-backup-20260101-000000.tar.gz"]) await fs.writeFile(path.join(out, name), "old");
    const result = await pullHostedBackup(blobStorage, root, out, { keep: 2, app: "test" });
    expect(result.removed).toEqual(["familymind-hosted-backup-20260101-000000.tar.gz"]);
    expect((await fs.readdir(out)).sort()).toEqual(["familymind-backup-20260101-000000.tar.gz", "familymind-hosted-backup-20260102-000000.tar.gz", path.basename(result.archive)].sort());
    await expect(pullHostedBackup(fsStorage, root, out, { app: "test" })).rejects.toThrow("FAMILYMIND_STORAGE=blob");
  });
});
