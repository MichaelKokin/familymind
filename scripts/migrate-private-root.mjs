// Copies a local private root into the hosted store (Vercel Blob) key for key.
// Session secrets and transient job directories are never copied; existing
// keys are kept unless --force is given, so a re-run only adds what is missing.
//
//   FAMILYMIND_STORAGE=blob FAMILYMIND_PRIVATE_ROOT=/familymind BLOB_READ_WRITE_TOKEN=… \
//     npm run case:migrate -- [--from <local root>] [--dry-run] [--force] [--verify]
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { collectBackupFiles } from "./backup-private-root.mjs";
import { privateClasses } from "./private-runtime.mjs";

const { DEFAULT_PRIVATE_ROOT, privateStorage, storageKind } = await privateClasses();
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
if (storageKind() !== "blob") throw new Error("Цель переноса — хостинг: задайте FAMILYMIND_STORAGE=blob, FAMILYMIND_PRIVATE_ROOT=/familymind (виртуальный корень) и BLOB_READ_WRITE_TOKEN.");
if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error("Нет BLOB_READ_WRITE_TOKEN хранилища.");
const from = path.resolve(option("--from") || DEFAULT_PRIVATE_ROOT);
const target = process.env.FAMILYMIND_PRIVATE_ROOT;
const storage = privateStorage();
// Only what the application reads: the research pipeline's working files stay on the founder's computer.
const files = await collectBackupFiles(from, { appDataOnly: true });
if (!files.length) throw new Error(`В ${from} нет данных для переноса.`);
const bytesTotal = files.reduce((sum, file) => sum + file.size, 0);
console.log(`Источник: ${from} · файлов ${files.length} · ${(bytesTotal / 1024 / 1024).toFixed(1)} МБ · цель: Vercel Blob, корень ${target}`);
if (flag("--dry-run")) { for (const file of files) console.log(`  ${file.path} (${file.size} байт)`); process.exit(0); }
let copied = 0, skipped = 0, verified = 0;
for (const file of files) {
  const destination = path.posix.join(target, file.path);
  if (!flag("--force") && await storage.exists(destination)) { skipped += 1; continue; }
  const bytes = await fs.readFile(path.join(from, ...file.path.split("/")));
  if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) throw new Error(`Файл изменился во время переноса: ${file.path}`);
  await storage.writeBytes(destination, bytes, { overwrite: flag("--force"), immutable: file.path.startsWith("space-media/") });
  copied += 1;
  if (copied % 25 === 0) console.log(`  … ${copied} скопировано`);
}
if (flag("--verify")) {
  for (const file of files) {
    const bytes = await storage.readBytes(path.posix.join(target, file.path), file.size + 1, { fresh: true });
    if (!bytes || bytes.length !== file.size || createHash("sha256").update(bytes).digest("hex") !== file.sha256) throw new Error(`Проверка не пройдена: ${file.path}`);
    verified += 1;
  }
}
console.log(`Перенос завершён: скопировано ${copied}, пропущено существующих ${skipped}${flag("--verify") ? `, проверено по хэшам ${verified}` : ""}.`);
console.log("Сеансы и ссылки доступа не переносятся: на хостинге выпустите новую ссылку владельца командой case:link с теми же переменными.");
