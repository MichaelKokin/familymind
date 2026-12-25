// Downloads a verified copy of the hosted private root (Vercel Blob) as a case:backup
// archive on the founder's computer. Only the application's data directories are taken;
// session secrets (auth, member-auth), lock objects and temporary files stay in the store.
// Every file is hashed after download and the manifest is the one case:restore checks,
// so the archive restores into an empty local directory exactly like a local backup.
//
//   FAMILYMIND_STORAGE=blob FAMILYMIND_PRIVATE_ROOT=/familymind BLOB_READ_WRITE_TOKEN=… \
//     npm run case:pull -- [--out <dir>] [--keep <n>]
//
// Default output: a "hosted-backups" directory next to the local private root.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appVersion, archiveStamp, assertOutsideCheckout, BACKUP_DIRECTORIES, BACKUP_FORMAT, packArchive, rotateArchives } from "./backup-private-root.mjs";
import { privateClasses } from "./private-runtime.mjs";

export const HOSTED_ARCHIVE_PATTERN = /^familymind-hosted-backup-\d{8}-\d{6}\.tar\.gz$/;
/** Upper bound for one downloaded file: far above any document or original the application writes. */
export const MAX_PULL_FILE_BYTES = 256 * 1024 * 1024;

/** Every application file in the hosted root, directory by directory, like collectBackupFiles on a disk. */
export async function collectHostedFiles(storage, root) {
  const files = [];
  for (const directory of BACKUP_DIRECTORIES) {
    for (const entry of await storage.listTree(path.posix.join(root, directory))) files.push({ path: `${directory}/${entry.path}`, size: entry.size });
  }
  return files;
}

/** Reads one file from origin. A document saved between listing and download is read once more:
 * a stable second read is the newer version and is kept; a still-changing one stops the copy. */
async function download(storage, root, file, limit) {
  const read = async () => {
    const bytes = await storage.readBytes(path.posix.join(root, file.path), limit, { fresh: true });
    if (!bytes) throw new Error(`Файл исчез из хранилища во время копирования: ${file.path}`);
    return bytes;
  };
  const bytes = await read();
  if (bytes.length === file.size) return { bytes, changed: false };
  const again = await read();
  if (!again.equals(bytes)) throw new Error(`Файл меняется во время копирования, повторите позже: ${file.path}`);
  return { bytes, changed: true };
}

export async function pullHostedBackup(storage, root, outDirectory, { keep = null, app = "0.0.0", limit = MAX_PULL_FILE_BYTES, log = () => undefined } = {}) {
  if (storage.kind !== "blob") throw new Error("Копия с хостинга читает хранилище Vercel Blob: нужен FAMILYMIND_STORAGE=blob.");
  if (!path.posix.isAbsolute(root)) throw new Error("FAMILYMIND_PRIVATE_ROOT должен быть абсолютным виртуальным путём, например /familymind.");
  await fs.mkdir(outDirectory, { recursive: true, mode: 0o700 });
  await fs.chmod(outDirectory, 0o700);
  await assertOutsideCheckout(outDirectory);
  const listed = await collectHostedFiles(storage, root);
  if (!listed.length) throw new Error("В хранилище нет данных для копии: проверьте FAMILYMIND_PRIVATE_ROOT и токен.");
  const staging = await fs.mkdtemp(path.join(tmpdir(), "familymind-pull-"));
  const data = path.join(staging, "data");
  const createdAt = new Date();
  const archive = path.join(outDirectory, `familymind-hosted-backup-${archiveStamp(createdAt)}.tar.gz`);
  try {
    const files = [];
    const changed = [];
    for (const [index, file] of listed.entries()) {
      const result = await download(storage, root, file, limit);
      const target = path.join(data, ...file.path.split("/"));
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await fs.writeFile(target, result.bytes, { mode: 0o600, flag: "wx" });
      files.push({ path: file.path, size: result.bytes.length, sha256: createHash("sha256").update(result.bytes).digest("hex") });
      if (result.changed) changed.push(file.path);
      if ((index + 1) % 25 === 0) log(`  … ${index + 1} из ${listed.length} скачано`);
    }
    const manifest = { format: BACKUP_FORMAT, version: 1, createdAt: createdAt.toISOString(), app, rootName: path.posix.basename(root), source: { kind: storage.kind, root }, directories: BACKUP_DIRECTORIES, files };
    const digest = await packArchive(data, files, manifest, archive);
    const removed = await rotateArchives(outDirectory, HOSTED_ARCHIVE_PATTERN, keep);
    return { archive, digest, files: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0), changed, removed };
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { DEFAULT_PRIVATE_ROOT, privateStorage, storageKind } = await privateClasses();
  if (storageKind() !== "blob") throw new Error("Копия с хостинга читает Vercel Blob: задайте FAMILYMIND_STORAGE=blob, FAMILYMIND_PRIVATE_ROOT=/familymind и BLOB_READ_WRITE_TOKEN (например, `set -a; source .env.vercel.local; set +a`).");
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error("Нет BLOB_READ_WRITE_TOKEN хранилища.");
  const args = process.argv.slice(2);
  const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const outDirectory = path.resolve(option("--out") || path.join(path.dirname(DEFAULT_PRIVATE_ROOT), "hosted-backups"));
  const keepValue = option("--keep");
  const keep = keepValue === undefined ? null : Number(keepValue);
  if (keep !== null && (!Number.isInteger(keep) || keep < 1)) throw new Error("--keep принимает целое число не меньше 1.");
  const result = await pullHostedBackup(privateStorage(), process.env.FAMILYMIND_PRIVATE_ROOT, outDirectory, { keep, app: await appVersion(), log: console.log });
  console.log(`Копия с хостинга создана: ${result.archive}`);
  console.log(`Файлов: ${result.files}, объём данных: ${(result.bytes / 1024 / 1024).toFixed(1)} МБ, SHA-256 архива: ${result.digest}`);
  if (result.changed.length) console.log(`Обновлены во время копирования и взяты в новой версии: ${result.changed.join(", ")}`);
  if (result.removed.length) console.log(`Удалены старые копии: ${result.removed.join(", ")}`);
  console.log(`Сеансы и замки хранилища в копию не входят; архив не зашифрован. Проверка: npm run case:restore -- "${result.archive}" --to <пустой каталог>, затем FAMILYMIND_STORAGE=fs FAMILYMIND_PRIVATE_ROOT=<каталог> npm run case:audit.`);
}
