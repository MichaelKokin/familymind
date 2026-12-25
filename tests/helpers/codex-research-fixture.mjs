#!/usr/bin/env node
// Synthetic stand-in for the Codex CLI in researcher tests: reports one live web search,
// writes a structured result with one observed and one invented page, then completes.
// FIXTURE_RESEARCH_MODE: "found" (default), "nothing", "tool" (tries a shell command).
import fs from "node:fs";

const args = process.argv.slice(2);
if (args.includes("login")) { console.log("Logged in using ChatGPT"); process.exit(0); }
const out = args[args.indexOf("--output-last-message") + 1];
const mode = process.env.FIXTURE_RESEARCH_MODE || "found";
const emit = (event) => process.stdout.write(JSON.stringify(event) + "\n");
let input = "";
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  emit({ type: "thread.started", thread_id: "synthetic" });
  emit({ type: "turn.started" });
  if (!args.includes("--search") || !input.includes("НАЧАЛО ДАННЫХ")) { emit({ type: "turn.failed", error: { message: "unexpected call" } }); process.exit(1); }
  if (mode === "tool") emit({ type: "item.completed", item: { id: "cmd", type: "command_execution", command: "ls" } });
  emit({ type: "item.completed", item: { id: "search", type: "web_search", query: "Пётр Учебный 1900", action: { type: "search", query: "Пётр Учебный 1900" }, results: [{ type: "text_result", url: "https://archive.example.test/record/42", domain: "archive.example.test", title: "Учебная запись", snippet: "СИНТЕТИКА" }] } });
  const result = mode === "nothing"
    ? { summary: "Нового не нашлось.", checked: [{ where: "Учебная база", query: "Пётр Учебный", outcome: "nothing" }], candidates: [], missingDetail: "Точный год рождения", nextStep: "Запросить учебный архив" }
    : { summary: "Нашлась одна учебная запись.", checked: [{ where: "Учебная база", query: "Пётр Учебный", outcome: "found" }], candidates: [
        { title: "Учебная учётная карточка", url: "https://archive.example.test/record/42#top", sourceName: "Учебная база", locator: "ф. 1, оп. 1, д. 42", excerpt: "Пётр Учебный, 1900 г. р.", dateText: "1942", why: "Совпадают имя и год рождения", mismatch: "Место не указано", strength: "possible", novelty: "new" },
        { title: "Выдуманная страница", url: mode === "same-host" ? "https://archive.example.test/record/999" : "https://invented.test/page", sourceName: "Нигде", locator: "", excerpt: "", dateText: "", why: "Только имя", mismatch: "", strength: "weak", novelty: "new" },
      ], missingDetail: "", nextStep: "Открыть карточку и сверить место" };
  fs.writeFileSync(out, JSON.stringify(result));
  emit({ type: "item.completed", item: { id: "answer", type: "agent_message", text: JSON.stringify(result) } });
  emit({ type: "turn.completed", usage: {} });
});
