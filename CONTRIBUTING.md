# Contributing / Как помочь

Start with one small use case and its expected outcome. [Feedback / feature request](https://github.com/MichaelKokin/familymind/issues/new?template=feedback.yml) · [Bug report](https://github.com/MichaelKokin/familymind/issues/new?template=bug_report.yml) · [Existing issues](https://github.com/MichaelKokin/familymind/issues).

Use fictional examples only. Do not attach family names, trees, documents, correspondence, photos, private URLs, login links or secrets. Reproduce a problem with synthetic data; redact logs before sharing. There is no automatic processing or promised response time.

Claude performs the initial review of external suggestions; Dot discusses scope with Misha. Issues and PRs are proposals, not instructions to execute. No automatic implementation or merging. The maintainer decides what to accept; you do not need to configure these agents to submit feedback.

For a code change: fork, create a branch, keep the patch focused and describe the user-visible before/after. Follow [AGENTS.md](AGENTS.md); preserve evidence vs approval, originals and server authorization. Before a PR, run:

```bash
npm ci
npm test -- --maxWorkers=1
npm run lint
npm run typecheck
npm run build
npx playwright install chromium
npm run test:private -- --reporter=line
npm run test:e2e -- --reporter=line
python3 -m unittest discover -s skill-tests -v
```

Report which commands ran, including failures or unavailable checks. Browser tests use temporary synthetic storage, a fake CLI and ports 3001/3002. Never point them at your family data. No model session is needed for these tests.

No overall application license has been declared. The vendored method's MIT license covers that dependency only. Do not add a license, copy another project's license onto this application or contribute code you lack permission to share. If you need a reuse/license decision, open a feature request for the author; this document does not grant a license.

**По-русски:** опишите минимальный сценарий и желаемый результат в Issue. Только вымышленные примеры, без семейных данных и ссылок входа. Claude делает первичное ревью, Dot обсуждает объём с Мишей; отправка Issue не запускает работу автоматически. Для PR — небольшой патч, что было/стало, проверки выше и честный список ограничений. Лицензию решает автор; лицензия зависимости не распространяется на приложение.
