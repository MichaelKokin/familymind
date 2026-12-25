# Third blind archive-coverage task · 2026-12-25

The pilot now includes the exact user-supplied `kyiv-register-coverage` question. It targets catalogue coverage, not a named person or proof of an absent birth. The input was frozen and hashed before reference checking; [input lock](benchmarks/public-historical-v1/kyiv-input-lock.json) records both arms as `not_run`, with no score or elapsed time and `evaluated=false`. Evaluator answers/links are outside both repositories and the public export. A future blind arm receives only its task object, never this conversation, the report or evaluator material. No controlled run has occurred. JSON, preservation of the first two inputs, hash and export are checked; application code/tests are unchanged.

# Public-source follow-up · 2026-12-25

[Two historical tasks and real source checks](benchmarks/PUBLIC_PILOT_2026-12-25.md) are recorded separately from an engine benchmark. Both engine arms are `not_run`: the current instruction prohibits new sessions and the actual application adapter starts `codex exec --ephemeral`. Upstream 1.83.0 is accessible and ChatGPT CLI login was verified. Manual web/browser/image checks, with source locators, uncertainties and timings, do not establish that either engine searches better. Passing software tests cannot establish that either.

The [proposed contract](RESEARCHER_CONTRACT.md) separates research methodology/engine, frontend, evidence/storage and job orchestration. Next improvements: verified fragments/source levels and a durable route log with blocked/partial/empty outcomes. These remain proposals, not implemented API features. This follow-up changes documentation and the reviewed export list only; JSON, local links and export are checked, application suites are not rerun. No new license, dependency upgrade, deployment or merge.

# Trial: one question, sourced candidate, own installation · 2026-12-25

This section supersedes the older public snapshot below. Same shared application code, synthetic fixtures and pinned dependencies are exported; private data, configuration, internal documents and Git history are excluded. The standalone skill remains an optional manual workflow, not an automatic researcher.

Working code in this trial: new private space from a start link, user-configured local Codex runner, inline question for a deceased person, exact observed-URL gate, candidate source/mismatch/next step, one-click save as hypothesis, persistence and same-case canvas export/import. Modes: filesystem app `local`; real research requires a compatible authenticated Codex CLI; browser regression uses an explicitly synthetic CLI. No new model session or real-family research was run for this review.

Known limits: URL observation is not proof of page contents; blocked/empty outcomes and durable continuation need work; document bytes are not sent to the researcher; no general agent adapter/GEDCOM/full cross-case transfer. See [functional gaps](FUNCTIONAL_GAPS.md), [first run](FIRST_RUN.md), [skill validation](FAMILY_MIND_SKILL_VALIDATION.md).

GitHub: Issues enabled, overall license absent and unchanged; EN/RU entry, CONTRIBUTING, feedback and bug forms added in the same trial PR. Both forms validate against the issue-form schema. GitHub's rendered preview was inspected for both: minimum use case, expected outcome and privacy acknowledgement are required. The live chooser cannot exercise draft-branch forms before default-branch merge; no dummy issue or automatic merge was created. See [GitHub's template availability rule](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/configuring-issue-templates-for-your-repository).

Source-checkout validation: `npm test -- --maxWorkers=1` **167/167**; lint, typecheck and build passed; skill tests **9/9**; the new 390 px browser journey **1/1**, 16.1 s. Initial runs exposed short test budgets and an orphaned cancellation check (fixed), a test selector, then a real menu overlay defect (fixed without force-clicks). Build retains a dynamic-file-tracing warning in the researcher; no deployment was performed.

Fresh public clone (starting commit `5319501`, Node 20.19.2, npm 9.2.0):

| Command | Result |
|---|---|
| `npm ci --no-audit --no-fund` | Passed, 451 packages from the lockfile |
| `npm run lint`, `npm run typecheck`, `npm run build` | Passed; build warning noted above |
| `npm test -- --maxWorkers=1` | **167/167**, 21 files |
| `npm run test:private -- --reporter=line` | **17/17**, including the new mobile first-run journey |
| `npm run test:e2e -- --reporter=line` | **6/6**, M0 |
| `python3 -m unittest discover -s skill-tests -v` | **9/9**, installed entry point and original preservation |

The first install hit ENOSPC in the temporary volume; only this task's redundant dependency/build copies were removed, then `npm ci` passed. The first complete private browser run passed 16/17: an older invitation test matched two counters after the new journey created another invitation. Its assertion now targets the invitation's unique label. Lint/typecheck and all 17 browser tests passed again; application code was unchanged by that test fix. All 228 manifest files and 26 relative entry-document links were checked. This remains a draft, with synthetic search events and no live model/archive benchmark.

---

# Публичная версия · 8 ноября 2026

Код содержит две отдельные части: синтетический M0 с редактором и локальный частный режим с авторизацией, подготовленным графом, чатом Codex и кабинетами заметок. Частные данные не входят в репозиторий.

Работает: редактирование M0, сохранение IndexedDB, проверка доказательств, JSON round-trip; серверные ревизии частного дела, одноразовый вход, owner-only исследование/чат, личные и семейные заметки с отзывом доступа. В коде есть переход от владельца к предкам с явными родительскими связями и редактируемое личное пространство владельца (близкие, материалы с оригиналами, композиция, экспорт/импорт, зацепки и кандидаты находок в ручном операторском режиме, помощник с чатом) поверх неизменяемого подготовленного среза.

Ограничения: записи подготовленного среза не редактируются из приложения; автоматический внешний поиск недоступен; общего импорта всех частей пространства (заметки, чат) нет; локальный режим не является удалённым многопользовательским M1. Шифрование диска, внешние резервные копии и полноценное восстановление аккаунтов этим приложением не предоставляются.

8 ноября 2026 на отдельной подготовленной публичной копии выполнены `npm ci --ignore-scripts --no-audit --no-fund`, `npm run lint`, `npm test` — **128/128**, `npm run typecheck`, `npm run build`, `npm run test:private -- --reporter=line` — **13/13** и `npm run test:e2e -- --reporter=line` — **6/6**. Все проверки прошли. Подробности запуска находятся в README. Успех тестов с fake CLI не означает доступность реальной модели или внешнего поиска.

Модульные документы сохраняют историю отдельных этапов; приведённые в них меньшие числа тестов относятся к тому этапу, а не к размеру текущего suite.
