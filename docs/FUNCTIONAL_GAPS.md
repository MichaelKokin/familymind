# Functional parity and first journey · 2026-12-25

Target: another person installs the same product, uses their own data and agent, asks a question about a deceased ancestor, reviews sourced candidates and keeps their work. Data, credentials, personal configuration and internal materials stay separate. Matching the old UI is not the goal.

Follow-up after the 25 December request: [four component boundaries and proposed frontend contract](RESEARCHER_CONTRACT.md); [real public-source checks and the blocked comparative benchmark](benchmarks/PUBLIC_PILOT_2026-12-25.md). Neither passing software tests nor that manual source check establishes search superiority. Both engine runs remain `not_run` because the current instruction prohibits new sessions; the actual app runner creates one.

The comparison is code inspection, not a usability study or live search benchmark. Public main at review start: `404eada`; the trial branch also brings existing application modules that had not reached public main. No private Git history or family case is included.

| Capability | Public main before this PR | Existing product / remaining gap | Trial step |
|---|---|---|---|
| Start from self, no prepared dossier | Missing `/start` | Working start links and isolated new spaces | Ship existing entry point and exercise it from an empty directory |
| One ancestor question | Manual lead form; no automatic researcher | Person button sent a generic question, while API already accepted specific questions | One inline question in the selected person's card; failed start is visible |
| Agent runs research | Missing automatic runner | Local Codex adapter + hosted worker queue; tied to CLI flags/events | Ship same modules, configure your own binary; fake-CLI E2E is explicit |
| Evidence for candidates | Manual sources | Host-only observation could admit an invented record URL | Require exact normalized URL in tool events; regression before/after |
| Simple decision | Acceptance opened another form | Source/mismatch and reasoned decisions already exist | One-click **Save as hypothesis**, retains provenance and unchanged relationship evidence; advanced review remains |
| Next step | Separate lead panel | Model next step persisted but indirect to reach | Show it in candidate details |
| Continue after blocker | Manual | Bounded job (6 minutes), no durable source/filter/cursor checkpoint; blocked searches can end as `nothing` | Still open; do not call this exhaustive autonomous research |
| Document as starting point | Link material to person | Researcher reads metadata/notes, not original file bytes; no question directly on a document | Use the linked person's card; document-specific evidence intake remains open |
| Save and restore canvas | Works | Same-case import, original byte validation, revisions/CAS; research strip intercepted mobile import-menu clicks | Fix toolbar stacking; new start→question→review→reload→export/import browser journey |
| Full portability | Partial | Canvas bundle omits notes/chat/jobs; full root backup is separate; no GEDCOM or cross-case remap | Document exact limits; do not claim portable full-family import |
| Agent of choice | Codex for analysis | Integrated researcher supports Codex only; Claude/other agents need an adapter contract | Standalone skill supports manual agent-led sessions; it does not replace the app worker |
| Relatives and privacy | Notes, scoped access | Viewer spaces/notes exist; private case contents not available in this review | Carry server authorization and tenant tests unchanged; no real-data pilot claim |
| Installation and contributions | Old demo-oriented README; no templates | Scripts depended on unpublished files; no overall app license | EN/RU first run, required scripts, contribution/forms in same PR; license unchanged |

## Before → after, one journey

Before: select person → generic “find them”, or create a separate manual lead to state a question → open result → open acceptance dialog → mandatory reason → save → open lead to see next step. Manual lead did not launch the researcher.

After: select deceased person (or open them from a linked document) → type one question → **Искать ответ** → candidate with URL/locator, mismatch and next step → **Сохранить как гипотезу**. There is no acceptance modal on this path. Evidence and advanced review are still visible. No new navigation section or global redesign was introduced. New-space onboarding still opens the family view before the canvas; simplifying that is a separate usability decision.

## Search-method comparison

The embedded method is `1.34.0`; [canonical upstream 1.83.0](https://github.com/DenisSergeevitch/ex-ussr-kinship-research/blob/6f410af4ee17f5623cc982aa4d89ff1ea40f9314/SKILL.md) was read at commit `6f410af`. A version gap does not establish a cause of search quality. The app does not load the full vendored SKILL: it sends seven evidence rules and selected source-strategy sections, requests disabling browser/files/apps/MCP and accepts web-search events only. Effective tool isolation still needs the controlled compatibility check described in [first run](FIRST_RUN.md). Upstream describes a broader workflow, including locale/jurisdiction planning, source-specific fallbacks, coverage logs and resumption. It is not proof that any provider can access every archive.

The direct resource references in the vendored entry point include missing files (26 of 29 paths); the inspected upstream entry point's 36 direct resource paths exist. Four shared CSV register headers match, but that does not establish behavioural compatibility. Vendor files, MIT notice and application licensing are unchanged. Updating the dependency needs a separate compatibility diff and behavioural tests, not a version-number substitution.

## Next priorities

1. A consented, accessible deceased-ancestor case: compare the same question, available tools and checked sources; measure genuinely new verifiable finds. Current synthetic success cannot answer that.
2. Persist checked routes, filters, blockers and next action; separate blocked/invalid-candidate/no-search outcomes from verified empty coverage; verify source contents beyond URL observation.
3. Repeat this journey with a fresh user and their own compatible agent, then implement full transfer/adapter gaps according to the observed obstacle.
