# Family Mind

[Русский](README.ru.md) · [Install and first run](docs/FIRST_RUN.md) · [Feedback / feature request](https://github.com/MichaelKokin/familymind/issues/new?template=feedback.yml) · [Report a bug](https://github.com/MichaelKokin/familymind/issues/new?template=bug_report.yml)

A private family-history space with **you at the centre of a personal canvas**. Add a relative or material, ask one question about a deceased ancestor, review an agent's candidate sources, and keep a useful find as a hypothesis. Accepting a find does not prove a relationship.

This is an experimental local product, with a Russian interface. Source is available for inspection; **no overall application license has been declared**. The repository contains code and fictional fixtures, not a family's data, credentials or personal configuration.

## Try it with your own data

Follow the [first-run guide](docs/FIRST_RUN.md): Node.js >=20.19, `npm ci`, build, a private directory outside the clone, and `npm run case:start-link`. You get a new space without a prepared dossier. Research uses **your own compatible Codex CLI and ChatGPT sign-in**. Other agent executables are not yet integrated.

For a quick synthetic demo: `npm ci && npm run dev`, then open `http://127.0.0.1:3000/`. That mode stores fictional data in the browser. Use the private-space setup for your own material.

## What works, and what does not

- New space from self, relatives, original materials, movable canvas and server persistence.
- A question in a deceased person's card → configured researcher → source candidates → review → next step. Search depends on accessible sources; a find is not guaranteed.
- One-click **Сохранить как гипотезу** (“Save as hypothesis”), with provenance and relationship evidence preserved.
- Same-case canvas export/import with material originals and layout. Member notes, chat and full job history are outside that bundle.

No GEDCOM, cross-case full-family transfer, general agent adapter, authenticated archive browser or durable search checkpoint yet. The synthetic browser journey runs real application code with a fake CLI; it does not demonstrate live archival search quality. See [functional gaps and before/after](docs/FUNCTIONAL_GAPS.md) and [actual validation](docs/IMPLEMENTATION_STATUS.md).

An optional [standalone skill](docs/FAMILY_MIND_SKILL.md) supports a guided session in your agent; it does not replace the app's researcher. The vendored research method is pinned to 1.34.0. Its MIT notice applies to that dependency only, not the application or the new skill.

## Help improve it

[Open an issue](https://github.com/MichaelKokin/familymind/issues/new/choose) with a minimum use case and expected outcome. **Do not attach family personal data**, documents, photos, correspondence, access links or secrets. [Contributing](CONTRIBUTING.md) explains tests and PRs. Claude reviews external suggestions first; Dot discusses scope with Misha. There is no automatic processing, execution or merging.

Issue forms in this trial PR become available in GitHub's chooser after the maintainer merges them into the default branch. Until then, the existing Issues page accepts ordinary reports with the same privacy boundary.
