# First run / Первый запуск

This trial uses the same application modules as the working product, with your own empty storage and agent. It does not need a prepared family dossier. UI: Russian. Overall application license: not yet declared.

## Install and start locally

Node.js >=20.19 and npm are required. Install dependencies from the lockfile:

```bash
git clone https://github.com/MichaelKokin/familymind.git
cd familymind
# Trial PR #1 (until merged):
git switch --track origin/codex/standalone-skill-first-run
npm ci
npm run build
```

Use a new private directory outside the clone. In the first terminal:

```bash
export FAMILYMIND_PRIVATE_ROOT="$HOME/FamilyMind-data"
export FAMILYMIND_ORIGIN="http://127.0.0.1:3000"
export FAMILYMIND_STORAGE="fs"
export FAMILYMIND_CODEX_BINARY="$(command -v codex)"
npm start
```

In a second terminal in the same clone, choose the **same** directory and issue a one-use start link:

```bash
export FAMILYMIND_PRIVATE_ROOT="$HOME/FamilyMind-data"
export FAMILYMIND_ORIGIN="http://127.0.0.1:3000"
export FAMILYMIND_STORAGE="fs"
npm run case:start-link -- --uses 1 --days 1
```

Open the printed `/start#code=…` link, enter your name and open **Канвас**. Keep the link private. The bare `/start` address does not create an account. Restart with the same storage directory to retain data. For a fresh owner login after session expiry, use `npm run case:link -- <case-id> --explore` (see that script's help/comment); never publish its output.

## Your agent

The built-in adapter currently supports **Codex CLI with your own ChatGPT sign-in**, not arbitrary agent executables. Follow [Codex setup](https://learn.chatgpt.com/docs/codex/cli) to install/sign in; no API key is required by this adapter. Before enabling research, check:

```bash
codex --version
codex --no-daemon login status
codex exec --help
```

The adapter needs `--ignore-user-config`, `--ignore-rules`, `--ephemeral`, `--output-schema`, `--output-last-message`, JSON tool events and `--search`. CLI 0.179.0 help and feature flags were inspected; `unified_exec` still reported enabled with its disable flag, while `shell_tool` reported disabled. Effective tool isolation and event compatibility need a controlled live check; an actual model run on that version was **not** performed in this review. A CLI that rejects these flags is incompatible: do not remove isolation flags to make it run. ChatGPT account limits apply; this repository does not promise free or unlimited research.

The server sends the selected deceased person's question, dates, places, notes and source links to your configured agent. Review those fields before searching; free text can mention other people. Original file bytes are not sent by the researcher. Authentication on archive websites, browser forms and scan-image reading are not available in this adapter. To use the storage/editor without an agent, set `FAMILYMIND_ASSISTANT=off` and `FAMILYMIND_RESEARCH=off` before starting.

## One useful journey

1. In the canvas, add a relative and explicitly mark them **Умер/умерла**. For a document, attach it to the relevant person and open that person's card. Living/unknown people cannot be researched.
2. In that card, answer **Что хотите узнать об этом человеке?**, then **Искать ответ**. No separate lead form is needed.
3. Keep working while the job runs. Open a candidate: inspect its source URL, locator, excerpt, matching/missing details and next step. These are candidate findings, not certified facts.
4. Choose **Сохранить как гипотезу** to keep it beside the person. The source and decision are retained; relationship evidence remains unchanged. Use the other review controls for a reasoned acceptance, dispute or rejection.
5. Reload, then use **Ещё → Экспорт пространства**. Import through **Ещё → Импорт пространства** into the **same case**. The bundle includes materials/originals, finds and layout, but not member notes, chat or the full job history. Cross-case transfer/GEDCOM are not supported. Use filesystem backup/restore for moving the whole private root; that is separate from the canvas bundle.

No result means only the recorded coverage. A timeout, inaccessible archive or missing agent does not prove that no record exists. Current blocked/empty reporting still needs improvement; see [gaps](FUNCTIONAL_GAPS.md).

## Reproduce without a real family or model

```bash
npm test -- --maxWorkers=1
npm run lint
npm run typecheck
npm run build
npx playwright install chromium
npm run test:private -- --grep 'clean install' --reporter=line
```

This browser test issues a real start link from the shipped script, creates an empty space, adds a fictional deceased person, submits a question through the real HTTP route, runs a **test CLI process**, checks candidate filtering, saves the hypothesis, reloads and exports/imports. The adapter/storage/UI are real; the search event and archive record are synthetic. It neither contacts an archive nor proves live search quality. All data is temporary, outside the clone; test ports are 3001/3002.

## По-русски

Команды выше создают собственную установку с пустым хранилищем. Нужны Node.js 20.19+; для исследования — свой Codex со входом ChatGPT и совместимыми флагами. Скопируйте переменные в оба терминала, откройте выданную стартовую ссылку, введите имя и перейдите на канвас. Добавьте умершего близкого, задайте один вопрос в его карточке и проверьте источник найденного кандидата. **Сохранить как гипотезу** сохраняет находку без повышения доказанности родства. Данные остаются между перезапусками при том же `FAMILYMIND_PRIVATE_ROOT`.

Экспорт/импорт канваса работает в пределах одного дела; полный перенос, GEDCOM, универсальное подключение любого агента и надёжное продолжение после блокера пока не готовы. Синтетический тест проверяет работающий путь, а не качество архивного поиска. Не прикладывайте к GitHub семейные материалы, ссылки входа, логи с именами или секреты.
