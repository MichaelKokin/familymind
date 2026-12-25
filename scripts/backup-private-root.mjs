// Creates a verified archive of the private root: cases, research snapshots, the
// personal space with originals and its revision history, member notes and chat.
// Session secrets (auth, member-auth) and transient job directories are left out.
//
//   npm run case:backup -- [--out <dir>] [--keep <n>]
//
// Default output: a "backups" directory next to the private root. The archive is
// a tar.gz with a manifest (size and SHA-256 of every file) that case:restore checks.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createGzip } from "node:zlib";
import { privateClasses } from "./private-runtime.mjs";

export const BACKUP_FORMAT = "family-mind-backup";
export const BACKUP_DIRECTORIES = ["cases", "backups", "research", "space", "space-media", "space-backups", "member-notes", "chat", "chat-backups", "reports"];
export const MANIFEST_NAME = "familymind-backup-manifest.json";
export const BACKUP_ARCHIVE_PATTERN = /^familymind-backup-\d{8}-\d{6}\.tar\.gz$/;
const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = promisify(execFile);
const sha256 = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");

export async function assertOutsideCheckout(directory) {
  const [actual, code] = await Promise.all([fs.realpath(directory), fs.realpath(checkout)]);
  if (actual === code || actual.startsWith(`${code}${path.sep}`)) throw new Error("Приватные данные внутри checkout недопустимы.");
}

export async function appVersion() {
  return JSON.parse(await fs.readFile(path.join(checkout, "package.json"), "utf8")).version ?? "0.0.0";
}

export const archiveStamp = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");

/** Packs `files` (paths relative to dataDirectory) plus the manifest into a gzip tar created exclusively at `archive` (0600);
 * returns the archive's SHA-256. Explicit file list, no shell, no globbing. Both bsdtar (macOS) and GNU tar read `-T`
 * relative to the working directory, so the data and the manifest are added in two passes; Node compresses the result. */
export async function packArchive(dataDirectory, files, manifest, archive) {
  const staging = await fs.mkdtemp(path.join(tmpdir(), "familymind-backup-"));
  const plain = `${archive}.partial.tar`;
  try {
    await fs.writeFile(path.join(staging, MANIFEST_NAME), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
    await fs.writeFile(path.join(staging, "files.txt"), files.map((file) => file.path).join("\n") + "\n", { mode: 0o600 });
    await (await fs.open(plain, "wx", 0o600)).close();
    await run("tar", ["-cf", plain, "-T", path.join(staging, "files.txt")], { cwd: dataDirectory, maxBuffer: 1024 * 1024 });
    await run("tar", ["-rf", plain, MANIFEST_NAME], { cwd: staging, maxBuffer: 1024 * 1024 });
    await (await fs.open(archive, "wx", 0o600)).close();
    await pipeline(createReadStream(plain), createGzip({ level: 6 }), createWriteStream(archive, { mode: 0o600 }));
    await fs.chmod(archive, 0o600);
  } catch (error) {
    await fs.unlink(archive).catch(() => undefined);
    throw error;
  } finally {
    await fs.unlink(plain).catch(() => undefined);
    await fs.rm(staging, { recursive: true, force: true });
  }
  return sha256(archive);
}

/** Keeps the newest `keep` archives matching `pattern`; returns the names removed (none when keep is null). */
export async function rotateArchives(outDirectory, pattern, keep) {
  if (keep === null) return [];
  const archives = (await fs.readdir(outDirectory)).filter((name) => pattern.test(name)).sort();
  const removed = archives.slice(0, Math.max(0, archives.length - keep));
  for (const name of removed) await fs.unlink(path.join(outDirectory, name));
  return removed;
}

/** Regular files under the backed-up directories, relative to root; temp and lock files are skipped, symlinks refused.
 * With `appDataOnly` the research directory contributes only its top-level snapshots, not the pipeline's working files. */
export async function collectBackupFiles(root, { appDataOnly = false } = {}) {
  const files = [];
  async function walk(relative) {
    const entries = await fs.readdir(path.join(root, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const child = path.join(relative, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`Символическая ссылка в приватном корне не копируется: ${child}`);
      if (entry.isDirectory()) { if (!(appDataOnly && relative === "research")) await walk(child); continue; }
      if (!entry.isFile() || /^\.write-.*\.tmp$/.test(entry.name) || /^\..*\.lock$/.test(entry.name)) continue;
      const stat = await fs.stat(path.join(root, child));
      files.push({ path: child.split(path.sep).join("/"), size: stat.size, sha256: await sha256(path.join(root, child)) });
    }
  }
  for (const directory of BACKUP_DIRECTORIES) {
    const stat = await fs.lstat(path.join(root, directory)).catch(() => null);
    if (!stat) continue;
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Ожидался каталог: ${directory}`);
    await walk(directory);
  }
  return files;
}

export async function createBackup(root, outDirectory, keep) {
  const stat = await fs.lstat(root).catch(() => null);
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Приватный корень не найден.");
  await assertOutsideCheckout(root);
  await fs.mkdir(outDirectory, { recursive: true, mode: 0o700 });
  await fs.chmod(outDirectory, 0o700);
  await assertOutsideCheckout(outDirectory);
  const files = await collectBackupFiles(root);
  if (!files.length) throw new Error("В приватном корне нет данных для копии.");
  const createdAt = new Date();
  const manifest = { format: BACKUP_FORMAT, version: 1, createdAt: createdAt.toISOString(), app: await appVersion(), rootName: path.basename(root), directories: BACKUP_DIRECTORIES, files };
  const archive = path.join(outDirectory, `familymind-backup-${archiveStamp(createdAt)}.tar.gz`);
  const digest = await packArchive(root, files, manifest, archive);
  const removed = await rotateArchives(outDirectory, BACKUP_ARCHIVE_PATTERN, keep);
  return { archive, digest, files: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0), removed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { DEFAULT_PRIVATE_ROOT } = await privateClasses();
  const root = process.env.FAMILYMIND_PRIVATE_ROOT || DEFAULT_PRIVATE_ROOT;
  const args = process.argv.slice(2);
  const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const outDirectory = path.resolve(option("--out") || path.join(path.dirname(root), "backups"));
  const keepValue = option("--keep");
  const keep = keepValue === undefined ? null : Number(keepValue);
  if (keep !== null && (!Number.isInteger(keep) || keep < 1)) throw new Error("--keep принимает целое число не меньше 1.");
  const result = await createBackup(root, outDirectory, keep);
  console.log(`Резервная копия создана: ${result.archive}`);
  console.log(`Файлов: ${result.files}, объём данных: ${(result.bytes / 1024 / 1024).toFixed(1)} МБ, SHA-256 архива: ${result.digest}`);
  if (result.removed.length) console.log(`Удалены старые копии: ${result.removed.join(", ")}`);
  console.log("Сеансы доступа и временные каталоги заданий в копию не входят. Храните архив вне сервера: он не зашифрован.");
}
