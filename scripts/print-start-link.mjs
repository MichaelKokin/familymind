// Issues a start link: everyone who opens it names themself and gets a separate
// family space of their own, with no operator step. The link is a capability for
// a bounded number of people and days; only its hash is stored. Run it where the
// private root lives, or with the hosted store's environment loaded.
//
//   npm run case:start-link -- [--uses 10] [--days 14] [--label "Друзья"] [--seed <caseId>] [--qr] [--stdout]
//   npm run case:start-link -- --list
import { renderUnicodeCompact } from "uqr";
import { privateClasses } from "./private-runtime.mjs";

const { StartLinks, DEFAULT_PRIVATE_ROOT, storageKind } = await privateClasses();
const root = process.env.FAMILYMIND_PRIVATE_ROOT || DEFAULT_PRIVATE_ROOT;
const origin = (process.env.FAMILYMIND_ORIGIN || "http://127.0.0.1:3000").replace(/\/$/, "");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 && args[index + 1] ? args[index + 1] : fallback; };
const links = new StartLinks(root);
const where = storageKind() === "blob" ? "Vercel Blob" : "диск";

if (flag("--list")) {
  const all = await links.list();
  console.log(`Стартовые ссылки (${where}): ${all.length}`);
  for (const link of all) console.log(`- ${link.label || "без подписи"}: пришло ${link.used} из ${link.maxUses}, ${link.revoked ? "отозвана" : `до ${new Date(link.expiresAt).toLocaleDateString("ru-RU")}`}, id ${link.id}`);
  process.exit(0);
}
const maxUses = Number(option("--uses", "10"));
const days = Number(option("--days", "14"));
if (!process.stdout.isTTY && !flag("--stdout")) throw new Error("Ссылка — секрет. Вывод не в терминал запрещён без явного флага --stdout.");
const seed = option("--seed", "");
// --seed <caseId>: every space from this link starts from a copy of that case's research snapshot (a family prepared in advance).
const { token, link } = await links.issue({ maxUses, days, label: option("--label", ""), seedCaseId: seed || null });
const url = `${origin}/start#code=${token}`;
console.log(`Family Mind · стартовая ссылка (${where}) на ${link.maxUses} чел., действует до ${new Date(link.expiresAt).toLocaleDateString("ru-RU")}.`);
console.log(link.seeded ? "Подготовленная ссылка: пространство начнётся с копии исследования выбранного дела, исследователь запустится сам. Ссылка показывается один раз." : "Каждый, кто её откроет, введёт имя и получит своё отдельное пространство. Ссылка показывается один раз.");
console.log(url);
if (flag("--qr")) console.log(`\n${renderUnicodeCompact(url)}`);
console.log("\nСервер хранит только хэш ссылки. Отозвать: в личном кабинете, раздел «Пригласить нового человека».");
