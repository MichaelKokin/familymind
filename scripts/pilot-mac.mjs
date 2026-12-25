// Runs Family Mind from this Mac, for free: the app and the live researcher run
// here on the ChatGPT subscription, and a Cloudflare quick tunnel gives the app a
// public https address that opens on any phone. No Vercel quotas.
//
//   npm run build            # once after each code change
//   npm run pilot:mac -- [--root <dir>] [--port 3020] [--local] [--open]
//
// --open opens the owner's space in the default browser. The owner's space is the
// case named in <root>/.owner-space when that file exists, else the operator's case.
//
// With `cloudflared` (brew install cloudflared) the address is public and changes
// every time the tunnel starts. Without it, or with --local, the app opens on this
// Mac only. A missing data folder is created empty. Stop with Ctrl+C.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, unlinkSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderUnicodeCompact } from "uqr";

const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 && args[index + 1] ? args[index + 1] : fallback; };
const root = path.resolve(option("--root", path.join(os.homedir(), "Library", "Application Support", "FamilyMind", "pilot-root")));
const port = Number(option("--port", "3020"));
const codex = process.env.FAMILYMIND_CODEX_BINARY || "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex";
const which = (name) => { try { return execFileSync("/usr/bin/which", [name], { encoding: "utf8" }).trim(); } catch { return ""; } };
const cloudflared = ["/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared"].find((file) => existsSync(file)) || which("cloudflared");

const fail = (message) => { console.error(`\n${message}\n`); process.exit(1); };
const local = args.includes("--local") || !cloudflared;
if (!existsSync(path.join(checkout, ".next", "BUILD_ID"))) fail("Нет сборки приложения. Сначала: npm run build");
if (!Number.isInteger(port) || port < 1024 || port > 65535) fail("--port: число от 1024 до 65535.");
if (local && !args.includes("--local")) console.warn("Нет cloudflared: запускаю только на этом Маке. Для ссылки на телефон: brew install cloudflared");
if (!existsSync(codex)) console.warn(`Исследователь не найдёт Codex по пути ${codex}: поиск будет недоступен.`);
// A fresh clone has no family data: start with an empty private folder outside the checkout.
await fs.mkdir(path.join(root, "cases"), { recursive: true, mode: 0o700 });
await fs.chmod(root, 0o700);
const urlFile = path.join(root, ".pilot-url");

// Already running (a second double click): do not start a second copy, just hand out fresh links.
if (await fetch(`http://127.0.0.1:${port}/start`, { signal: AbortSignal.timeout(1500) }).then((response) => response.ok).catch(() => false)) {
  const saved = (await fs.readFile(urlFile, "utf8").catch(() => "")).trim();
  if (!saved) fail(`Порт ${port} занят другим приложением. Освободите его или задайте --port.`);
  const reachable = await fetch(`${saved}/start`, { signal: AbortSignal.timeout(8000) }).then((response) => response.ok).catch(() => false);
  if (!reachable) fail("Family Mind запущен, но его адрес не отвечает. Закройте старое окно Family Mind и запустите снова.");
  console.log("Family Mind уже запущен. Вот свежие ссылки.");
  await printLinks(saved, saved.startsWith("http://127.0.0.1"));
  process.exit(0);
}

const children = [];
const stopAll = (code = 0) => { try { unlinkSync(urlFile); } catch { /* not written yet */ } for (const child of children.reverse()) { try { child.kill("SIGTERM"); } catch { /* gone */ } } process.exit(code); };
process.on("SIGINT", () => { console.log("\nОстанавливаю пилот…"); stopAll(0); });
process.on("SIGTERM", () => stopAll(0));

// 1. The tunnel first: its address becomes the app's trusted origin. Local mode uses the loopback address.
let tunnel = null;
if (!local) {
  console.log("Открываю туннель Cloudflare…");
  tunnel = spawn(cloudflared, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "pipe", "pipe"] });
  children.push(tunnel);
}
const origin = local ? `http://127.0.0.1:${port}` : await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("Туннель не дал адрес за 60 секунд.")), 60_000);
  const scan = (chunk) => {
    const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(chunk.toString("utf8"));
    if (match) { clearTimeout(timer); resolve(match[0]); }
  };
  tunnel.stdout.on("data", scan);
  tunnel.stderr.on("data", scan);
  tunnel.on("exit", (code) => { clearTimeout(timer); reject(new Error(`cloudflared завершился с кодом ${code}.`)); });
}).catch((error) => { stopAll(1); throw error; });

// 2. The app on loopback, trusting only the tunnel's https address.
const env = { ...process.env, FAMILYMIND_PRIVATE_ROOT: root, FAMILYMIND_ORIGIN: origin, FAMILYMIND_STORAGE: "fs", FAMILYMIND_HOME: "case", FAMILYMIND_CODEX_BINARY: codex, NEXT_TELEMETRY_DISABLED: "1" };
delete env.FAMILYMIND_RESEARCH; // local mode: the researcher runs inside this app
// SIGHUP restarts only the app (after `npm run build`), keeping the tunnel and its address.
let app = null;
let restarting = false;
const startApp = async () => {
  const child = spawn(process.execPath, [path.join(checkout, "node_modules", "next", "dist", "bin", "next"), "start", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: checkout, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  child.on("exit", (code) => { if (restarting) return; console.error(`Приложение остановилось (код ${code}).`); stopAll(code ?? 1); });
  for (let attempt = 0; attempt < 60; attempt++) {
    const ok = await fetch(`http://127.0.0.1:${port}/start`).then((response) => response.ok).catch(() => false);
    if (ok) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return child;
};
app = await startApp();
children.push({ kill: (signal) => app?.kill(signal) });
process.on("SIGHUP", async () => {
  console.log("Перезапускаю приложение на новой сборке, туннель и адрес остаются…");
  restarting = true;
  const old = app;
  await new Promise((resolve) => { old.once("exit", resolve); old.kill("SIGTERM"); });
  restarting = false;
  app = await startApp();
  console.log("Приложение перезапущено.");
});
await fs.writeFile(urlFile, `${origin}\n`, { mode: 0o600 }).catch(() => undefined);

// 3. Keep the Mac awake while the pilot runs (tied to this launcher, which outlives app restarts).
const awake = spawn("/usr/bin/caffeinate", ["-dims", "-w", String(process.pid)], { stdio: "ignore" });
children.push(awake);

// 4. Links: the founder's own entry and a prepared start link from his family, or a plain start link on a fresh copy.
await printLinks(origin, local);
console.log("\nПока это окно открыто и Мак включён, Family Mind работает. Ctrl+C — остановить.");

/** Prints fresh entry links with QR codes for the given address. */
async function printLinks(address, localOnly) {
  Object.assign(process.env, { FAMILYMIND_PRIVATE_ROOT: root, FAMILYMIND_ORIGIN: address, FAMILYMIND_STORAGE: "fs" });
  const { privateClasses } = await import("./private-runtime.mjs");
  const { LocalCaseAccess, PrivateCaseStore, StartLinks } = await privateClasses();
  const cases = (await fs.readdir(path.join(root, "cases"))).filter((name) => /^[a-zA-Z0-9_-]+\.json$/.test(name) && !name.startsWith("family-")).map((name) => name.slice(0, -5));
  const operatorCase = cases.length === 1 ? cases[0] : null;
  console.log(`\nFamily Mind запущен ${localOnly ? "только на этом Маке" : "и открыт для телефонов"}\nАдрес: ${address}\nДанные: ${root.replace(os.homedir(), "~")}\n`);
  if (operatorCase && await new PrivateCaseStore(root).load(operatorCase)) {
    // The founder's own space: the one named in .owner-space (his family page with finds), else the operator's case.
    const named = (await fs.readFile(path.join(root, ".owner-space"), "utf8").catch(() => "")).trim();
    const ownerCase = /^[a-zA-Z0-9_-]{1,120}$/.test(named) && await new PrivateCaseStore(root).load(named).catch(() => null) ? named : operatorCase;
    const { token } = await new LocalCaseAccess(root, address).createBootstrap(ownerCase, 10 * 60 * 1000);
    const ownerLink = `${address}/case#token=${token}&view=explore`;
    console.log("Ваше пространство (ссылка на один вход, 10 минут):");
    console.log(ownerLink);
    console.log(renderUnicodeCompact(ownerLink));
    if (args.includes("--open")) spawn("/usr/bin/open", [ownerLink], { stdio: "ignore", detached: true }).unref();
    const seeded = await new StartLinks(root).issue({ maxUses: 3, days: 3, label: "Демо основателя", seedCaseId: operatorCase });
    const demoLink = `${address}/start#code=${seeded.token}`;
    console.log("\nДемо «вошёл и ввёл имя» на вашей семье (3 раза, 3 дня):");
    console.log(demoLink);
    console.log(renderUnicodeCompact(demoLink));
  } else {
    // No prepared family here (a fresh clone): anyone with this link names themself and gets their own space.
    const plain = await new StartLinks(root).issue({ maxUses: 10, days: 14, label: "Первый запуск" });
    const startLink = `${address}/start#code=${plain.token}`;
    console.log("Ссылка «вошёл и ввёл имя» (10 человек, 14 дней):");
    console.log(startLink);
    console.log(renderUnicodeCompact(startLink));
  }
}
