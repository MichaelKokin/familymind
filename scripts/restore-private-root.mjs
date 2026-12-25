// Restores a case:backup archive into an EMPTY directory and verifies every file
// against the manifest. Nothing is ever written into an existing private root.
//
//   npm run case:restore -- <archive.tar.gz> --to <empty-dir>
//   FAMILYMIND_PRIVATE_ROOT=<empty-dir> npm run case:audit
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { BACKUP_DIRECTORIES, BACKUP_FORMAT, MANIFEST_NAME } from "./backup-private-root.mjs";

const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = promisify(execFile);
const sha256 = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");

async function listFiles(directory, relative = "") {
  const result = [];
  for (const entry of await fs.readdir(path.join(directory, relative), { withFileTypes: true })) {
    const child = path.join(relative, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`В восстановленных данных найдена символическая ссылка: ${child}`);
    if (entry.isDirectory()) result.push(...await listFiles(directory, child));
    else if (entry.isFile()) result.push(child.split(path.sep).join("/"));
    else throw new Error(`Необычный файл в архиве: ${child}`);
  }
  return result;
}

export async function restoreBackup(archive, target) {
  const archiveStat = await fs.stat(archive).catch(() => null);
  if (!archiveStat?.isFile()) throw new Error("Архив не найден.");
  const [actualCheckout, actualTarget] = [await fs.realpath(checkout), path.resolve(target)];
  if (actualTarget === actualCheckout || actualTarget.startsWith(`${actualCheckout}${path.sep}`)) throw new Error("Восстанавливать внутрь checkout нельзя.");
  const existing = await fs.lstat(target).catch(() => null);
  if (existing) {
    if (!existing.isDirectory() || existing.isSymbolicLink()) throw new Error("Цель должна быть пустым каталогом.");
    if ((await fs.readdir(target)).length) throw new Error("Цель не пуста. Восстановление никогда не пишет поверх существующих данных.");
  } else await fs.mkdir(target, { recursive: true, mode: 0o700 });
  await fs.chmod(target, 0o700);
  // Inspect member names before extracting anything.
  const { stdout } = await run("tar", ["-tzf", archive], { maxBuffer: 16 * 1024 * 1024 });
  const members = stdout.split("\n").filter(Boolean);
  for (const member of members) {
    const parts = member.split("/");
    if (path.isAbsolute(member) || parts.includes("..") || parts.includes("") && !member.endsWith("/")) throw new Error(`Недопустимый путь в архиве: ${member}`);
    if (member !== MANIFEST_NAME && !BACKUP_DIRECTORIES.includes(parts[0])) throw new Error(`Неожиданный каталог в архиве: ${member}`);
  }
  if (!members.includes(MANIFEST_NAME)) throw new Error("В архиве нет манифеста Family Mind.");
  await run("tar", ["-xzf", archive, "-C", target], { maxBuffer: 1024 * 1024 });
  const manifest = JSON.parse(await fs.readFile(path.join(target, MANIFEST_NAME), "utf8"));
  if (manifest.format !== BACKUP_FORMAT || manifest.version !== 1 || !Array.isArray(manifest.files)) throw new Error("Манифест повреждён или другого формата.");
  const restored = (await listFiles(target)).filter((file) => file !== MANIFEST_NAME).sort();
  const expected = manifest.files.map((file) => file.path).sort();
  const problems = [];
  if (JSON.stringify(restored) !== JSON.stringify(expected)) problems.push(`набор файлов отличается от манифеста (${restored.length} против ${expected.length})`);
  for (const file of manifest.files) {
    const full = path.join(target, ...file.path.split("/"));
    const stat = await fs.stat(full).catch(() => null);
    if (!stat) { problems.push(`отсутствует ${file.path}`); continue; }
    if (stat.size !== file.size || await sha256(full) !== file.sha256) problems.push(`не совпадает ${file.path}`);
  }
  for (const file of restored) await fs.chmod(path.join(target, ...file.split("/")), 0o600);
  for (const directory of BACKUP_DIRECTORIES) {
    const full = path.join(target, directory);
    if (await fs.stat(full).catch(() => null)) for (const entry of [full, ...(await fs.readdir(full, { withFileTypes: true, recursive: true })).filter((item) => item.isDirectory()).map((item) => path.join(item.parentPath ?? item.path, item.name))]) await fs.chmod(entry, 0o700);
  }
  await fs.chmod(path.join(target, MANIFEST_NAME), 0o600);
  return { files: restored.length, createdAt: manifest.createdAt, app: manifest.app, problems };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const toIndex = args.indexOf("--to");
  const archive = args.find((value, index) => !value.startsWith("--") && index !== toIndex + 1);
  const target = toIndex >= 0 ? args[toIndex + 1] : undefined;
  if (!archive || !target) throw new Error("Использование: npm run case:restore -- <архив.tar.gz> --to <пустой каталог>");
  const result = await restoreBackup(path.resolve(archive), path.resolve(target));
  console.log(`Восстановлено файлов: ${result.files}; копия от ${result.createdAt} (приложение ${result.app}).`);
  if (result.problems.length) {
    console.error(`Проверка не пройдена:\n- ${result.problems.join("\n- ")}\nКаталог оставлен для осмотра; не используйте его как приватный корень.`);
    process.exitCode = 1;
  } else console.log(`Все файлы совпали с манифестом. Проверка приложения: FAMILYMIND_PRIVATE_ROOT="${path.resolve(target)}" npm run case:audit`);
}
