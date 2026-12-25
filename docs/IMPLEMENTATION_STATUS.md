# Trial: one question, sourced candidate, own installation · 2026-12-25

This section supersedes the older public snapshot below. Same shared application code, synthetic fixtures and pinned dependencies are exported; private data, configuration, internal documents and Git history are excluded. The standalone skill remains an optional manual workflow, not an automatic researcher.

Working code in this trial: new private space from a start link, user-configured local Codex runner, inline question for a deceased person, exact observed-URL gate, candidate source/mismatch/next step, one-click save as hypothesis, persistence and same-case canvas export/import. Modes: filesystem app `local`; real research requires a compatible authenticated Codex CLI; browser regression uses an explicitly synthetic CLI. No new model session or real-family research was run for this review.

Known limits: URL observation is not proof of page contents; blocked/empty outcomes and durable continuation need work; document bytes are not sent to the researcher; no general agent adapter/GEDCOM/full cross-case transfer. See [functional gaps](FUNCTIONAL_GAPS.md), [first run](FIRST_RUN.md), [skill validation](FAMILY_MIND_SKILL_VALIDATION.md).

GitHub: Issues enabled, overall license absent and unchanged; EN/RU entry, CONTRIBUTING, feedback and bug forms added in the same trial PR. Both forms validate against the issue-form schema and require a minimum use case, expected outcome and privacy acknowledgement. GitHub's live chooser cannot exercise draft-branch forms before default-branch merge; no dummy issue or automatic merge was created. See [GitHub's template availability rule](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/configuring-issue-templates-for-your-repository).

Source-checkout validation: `npm test -- --maxWorkers=1` **167/167**; lint, typecheck and build passed; skill tests **9/9**; the new 390 px browser journey **1/1**, 16.1 s. Initial runs exposed short test budgets and an orphaned cancellation check (fixed), a test selector, then a real menu overlay defect (fixed without force-clicks). Build retains a dynamic-file-tracing warning in the researcher; no deployment was performed. Full suites from a clean public clone are still pending; this remains a draft.

---

# Публичная версия · 8 ноября 2026

Код содержит две отдельные части: синтетический M0 с редактором и локальный частный режим с авторизацией, подготовленным графом, чатом Codex и кабинетами заметок. Частные данные не входят в репозиторий.

Работает: редактирование M0, сохранение IndexedDB, проверка доказательств, JSON round-trip; серверные ревизии частного дела, одноразовый вход, owner-only исследование/чат, личные и семейные заметки с отзывом доступа. В коде есть переход от владельца к предкам с явными родительскими связями и редактируемое личное пространство владельца (близкие, материалы с оригиналами, композиция, экспорт/импорт, зацепки и кандидаты находок в ручном операторском режиме, помощник с чатом) поверх неизменяемого подготовленного среза.

Ограничения: записи подготовленного среза не редактируются из приложения; автоматический внешний поиск недоступен; общего импорта всех частей пространства (заметки, чат) нет; локальный режим не является удалённым многопользовательским M1. Шифрование диска, внешние резервные копии и полноценное восстановление аккаунтов этим приложением не предоставляются.

8 ноября 2026 на отдельной подготовленной публичной копии выполнены `npm ci --ignore-scripts --no-audit --no-fund`, `npm run lint`, `npm test` — **128/128**, `npm run typecheck`, `npm run build`, `npm run test:private -- --reporter=line` — **13/13** и `npm run test:e2e -- --reporter=line` — **6/6**. Все проверки прошли. Подробности запуска находятся в README. Успех тестов с fake CLI не означает доступность реальной модели или внешнего поиска.

Модульные документы сохраняют историю отдельных этапов; приведённые в них меньшие числа тестов относятся к тому этапу, а не к размеру текущего suite.
