// Prints a one-use sign-in link for the owner's own case, for example to open the
// hosted space from a phone. Run it where the private root lives (over SSH on the
// server). The link is a capability: it is shown once, expires in minutes and is
// exchanged for a 30-day session on that device the first time a browser opens it.
//
//   npm run case:link -- [<caseId>] [--explore] [--qr] [--minutes 5] [--stdout]
import path from "node:path";
import { renderUnicodeCompact } from "uqr";
import { privateClasses } from "./private-runtime.mjs";

const { PrivateCaseStore, LocalCaseAccess, DEFAULT_PRIVATE_ROOT, privateStorage, storageKind } = await privateClasses();
const root = process.env.FAMILYMIND_PRIVATE_ROOT || DEFAULT_PRIVATE_ROOT;
const origin = process.env.FAMILYMIND_ORIGIN || "http://127.0.0.1:3000";
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 && args[index + 1] ? args[index + 1] : fallback; };
const minutes = Number(option("--minutes", "5"));
if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10) throw new Error("--minutes принимает целое число от 1 до 10.");
if (!process.stdout.isTTY && !flag("--stdout")) throw new Error("Ссылка — секрет. Вывод не в терминал запрещён без явного флага --stdout (не направляйте его в файлы и логи).");

// Works against the disk root or, with FAMILYMIND_STORAGE=blob, against the hosted store.
const candidates = (await privateStorage().listFiles(path.join(root, "cases"))).filter((name) => /^[a-zA-Z0-9_-]+\.json$/.test(name) && !name.startsWith("family-"));
const caseId = args.find((value, index) => !value.startsWith("--") && args[index - 1] !== "--minutes") || (candidates.length === 1 ? candidates[0].slice(0, -5) : null);
if (!caseId) throw new Error("Укажите ID дела: npm run case:link -- <ID>. Дела создаются владельцем вне checkout.");
if (!(await new PrivateCaseStore(root).load(caseId))) throw new Error("Дело не найдено.");

const access = new LocalCaseAccess(root, origin);
const { token, expiresAt } = await access.createBootstrap(caseId, minutes * 60 * 1000);
const url = `${origin}/case#token=${token}${flag("--explore") ? "&view=explore" : ""}`;
const mode = `${access.secure ? "HTTPS" : "локальный адрес"}, хранилище ${storageKind() === "blob" ? "Vercel Blob" : "диск"}`;
console.log(`Family Mind · одноразовая ссылка входа (${mode}), действует до ${new Date(expiresAt).toLocaleTimeString("ru-RU")}.`);
console.log("Откройте её один раз в своём браузере или на телефоне; сеанс на этом устройстве продлится 30 дней. Предыдущая неиспользованная ссылка этого дела отозвана.\n");
console.log(url);
if (flag("--qr")) console.log(`\n${renderUnicodeCompact(url)}`);
console.log("\nСсылка не записана на диск: сервер хранит только её хэш.");
