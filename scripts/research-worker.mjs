// The researcher for the hosted app, running on the founder's computer: it takes
// queued searches from the private store, runs each through the Codex CLI of the
// ChatGPT app with live web search on the founder's subscription, and writes the
// finds back. Nothing listens on the network; the worker only reads and writes the store.
//
//   set -a; source .env.vercel.local; set +a
//   FAMILYMIND_CODEX_BINARY=/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex \
//     npm run research:worker -- [--interval 30] [--concurrency 2] [--once]
//
// On a hosted store each poll reads one object, which counts toward the plan's operations.
import { researchClasses } from "./private-runtime.mjs";

const { processPendingResearch, DEFAULT_PRIVATE_ROOT, storageKind } = await researchClasses();
const root = process.env.FAMILYMIND_PRIVATE_ROOT || DEFAULT_PRIVATE_ROOT;
const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 && args[index + 1] ? args[index + 1] : fallback; };
const interval = Number(option("--interval", "30"));
const concurrency = Number(option("--concurrency", "2"));
if (!Number.isInteger(interval) || interval < 5 || interval > 3600) throw new Error("--interval: целое число секунд от 5 до 3600.");
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error("--concurrency: от 1 до 4.");
if (!process.env.FAMILYMIND_CODEX_BINARY) console.warn("FAMILYMIND_CODEX_BINARY не задан: будет использован `codex` из PATH.");
const stamp = () => new Date().toLocaleTimeString("ru-RU");
console.log(`${stamp()} Исследователь запущен: хранилище ${storageKind() === "blob" ? "Vercel Blob" : "диск"}, опрос раз в ${interval} с, одновременно до ${concurrency}.`);

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { if (stopping) process.exit(130); stopping = true; console.log(`${stamp()} Остановка после текущих поисков…`); });
const once = args.includes("--once");
while (!stopping) {
  let tick;
  try {
    tick = await processPendingResearch(root, { concurrency });
  } catch (error) {
    console.error(`${stamp()} Ошибка опроса очереди: ${error?.code || error?.message || "неизвестно"}`);
    tick = { claimed: 0, finished: [], dropped: 0 };
  }
  if (tick.claimed || tick.dropped) console.log(`${stamp()} Взято: ${tick.claimed}, итоги: ${tick.finished.map((item) => `${item.status}${item.finds ? ` (${item.finds})` : ""}`).join(", ") || "—"}${tick.dropped ? `, снято устаревших: ${tick.dropped}` : ""}`);
  if (once) break;
  // Busy queue: take the next jobs at once; empty queue: wait for the interval.
  if (!tick.claimed) await new Promise((resolve) => setTimeout(resolve, interval * 1000));
}
console.log(`${stamp()} Исследователь остановлен.`);
