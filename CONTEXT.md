# skrymer-ai

## Language

**Pack**:
A plugin for one technology stack (`kotlin-spring`, `react`, `web-e2e`, …) layered on `core`. It carries that stack's playbook skills, its mutation engine and formatter, and **default rule fragments** — the stack's conventional paths and test commands — so a project only states its roots.
_Avoid_: putting a project's paths or domain rules in a pack.

**Project config**:
`.claude/skrymer-ai.config.mjs` in a consuming repo — the single place project specifics live: stack roots, TDD-gated trees, project skill rules (prompt patterns and file globs, each with a one-line *why*), and sign-off gate choices. Merged over the packs' defaults; validated at session start.
_Avoid_: editing plugin files to fit a project; a second source of the same paths (Probity takes its gated trees from it too).

**Hook engine**:
A `core` hook whose logic is generic and whose data (paths, patterns, rules) comes entirely from the merged packs + project config.

**Leak**:
Project-specific content (a project's name, domain, paths or rationale) inside skrymer-ai. Caught by the leak check in CI.

**Sign-off**:
The ordered pass a functionally complete change goes through before it is committed and pushed. Core fixes the order of the gates. A project selects which **gates** run but cannot reorder them, and cannot turn off the parts that keep a run honest: the test weakening check, the adversary, the acceptance ledger, the resolutions pass and the conformance check.
_Avoid_: calling a single gate "the sign-off"; a project config that orders the gates.

**Epic**:
The document a settled plan becomes before it is split into vertical-slice issues: problem, solution, user stories, implementation and testing decisions, and what is out of scope. `/core:to-epic` writes it to the issue tracker, and `/core:to-issues` splits it. The language gate checks the terms it puts in bold.
_Avoid_: PRD.

**Gate**:
One selectable check in the sign-off (verify, simplify, mutation, code-review, design-review, check-adrs, security, language). An engine gate (mutation, verify) runs once per stack root whose pack provides that engine. Selecting it with no such pack is a config error.

**Survivors file**:
What a mutation sweep leaves for triage: of the mutants no test detected, one for each line the branch changed, `file:line<TAB>mutator → replacement<TAB>status`, with no header, so its line count is the count to judge. The sweep prints how many it held back. One per stack, in the repo's git dir under `skrymer-ai/mutation/`, beside the sweep's log. The sign-off's pack lint counts verdict rows against it.
_Avoid_: copying survivors into a log by hand; a score in place of a verdict per line.

**Known survivors**:
The verdicts on surviving mutants that outlive a sign-off, one committed file per stack root, `docs/known-survivors/<root>.md` in the project's own `docs/`. A row is keyed by its file, its mutation and its mutated text, never its line, so it stands while that text is in the file exactly once. The sign-off's close adds the verdicts that need no test, and the next sweep's triager is given the file as its **standing verdicts**, less the rows whose text changed. `known-survivors.mjs` is all that writes the rows. A person overturns a verdict by deleting its row ([ADR 0065](docs/adr/0065-a-surviving-mutants-verdict-is-kept-by-its-mutated-text-in-one-file-per-stack-root.md)).
_Avoid_: writing or rewording a row by hand; keying a verdict by its line; keeping a real gap there.

**List of parts**:
What the code could lose of each of an issue's criteria while the rest of the criterion still holds, one row a part, made from the issue alone before the build. Kept in the repo's git dir as `skrymer-ai/parts/<issue>.md`, in the form of the acceptance ledger's report, and written only by `save-parts.mjs`. The build answers each row, and the sign-off's preflight stops on one with no answer or no recorded red ([ADR 0049](docs/adr/0049-the-ledgers-met-test-rows-are-proved-by-a-recorded-red-not-by-reading-the-test.md)).
_Avoid_: taking a proved list as evidence that the criteria are met; telling the acceptance ledger of it.

**Level**:
What it costs the user when an acceptance criterion is wrong: `important`, `low`, or normal for one with no mark. Written as `[important]` or `[low]` right after the criterion's checkbox, recommended by the agent before the build and confirmed by the user. It counts for the sign-off's size and for how much each of its checks asks of the criterion, and is none of the criterion's words.
_Avoid_: priority, severity; how hard a criterion is to build; a low one the user never confirmed.

**Verify results file**:
What a verify walk-through (`/web-e2e:verify`) leaves for the AC coverage report: one row per acceptance criterion and target (a viewport on the web), `AC-<issue>.<n><TAB>target<TAB>status<TAB>screenshot<TAB>note<TAB>commit`, with no header. The commit is the one the result stands for: once code changed since, the row is stale until it is walked again, or carried with a note that says why no change reaches it, and for a charter's `fail` which decision or ruling settled it. The status is `pass`, `fail`, `blocked` or `not-visible`, and every status except `pass` carries a note. An exploration adds a row per **charter** and target, keyed `EX-<issue>.<n>`, never `not-visible` and always with a note. It lives in the repo's git dir under `skrymer-ai/verify/<issue>/`, beside the screenshots, the registered charters and the `head` the walk-through ran on.
_Avoid_: a prose verdict as the record; an AC with no row.

**Charter**:
One exploratory session's mission for the break-it tester, in the form *explore <area> with <attack> to discover <risk>*, derived from the diff rather than the acceptance criteria. Registered through the verify results script, and recorded as an `EX-` row whose note names the values driven.
_Avoid_: a charter that restates an AC; a result that names no driven value.

**Design principles**:
Core's ordered list of what a well-designed change does, in `plugins/core/reference/design-principles.md`: primary principles first, in the order AI-written code most often breaks them, then secondary lenses (SOLID, the Law of Demeter, command-query separation) that only name a problem a primary one points at. The TDD refactor step builds to them and the design-review gate judges against them. A project's ADRs and playbooks rank above them.
_Avoid_: a finding that rests on a secondary lens alone; restating the principles in a playbook.

**Architecture test**:
A test in a project's own suite that fails the build when code breaks the recorded architecture. Setup writes a pack's starter one, for its default **architecture variant**, into each root (`kotlin-spring`: a Konsist test; `react`: a dependency-cruiser config, run through a pinned dlx). The stack's `check` runs it, so the sign-off's build step and CI catch a violation before any agent judges the change. Each rule's failure names the remedy. A failure is fixed in the code, or the architecture ADR and the test or config are amended together. The design reviewer judges only what such a test can't express.
_Avoid_: weakening or deleting a rule to make a change pass; a rule with no remedy in its message.

**App profile**:
What the app does, as the architecture is chosen from it: its main workload (CRUD over forms and tables, heavy business rules and workflows, data pipelines and reporting, or real-time and event streams), how complex its domain is, its integrations, and its read/write ratio and data volume. Recorded in the architecture ADR's App profile section.
_Avoid_: a stack or framework name standing in for a profile.

**Quality attributes**:
The app's non-functional requirements, each with a concrete target or marked as not a concern: security and compliance, latency (p95, p99), throughput and growth, availability, consistency, observability, cost and team size. Recorded in the architecture ADR's Quality attributes section, where the design reviewer judges a change against them: a finding against one quotes it and its target. While the section says *Not recorded*, there is no target to judge against, and the reviewer infers none.
_Avoid_: NFRs as wishes ("fast", "secure") with no target.

**Architecture variant**:
One named architecture a pack declares for its stack (`kotlin-spring`: `layered`, `domain-modules`, `event-driven`; `react`: `feature-folders`). Each has a rules doc, the rules its architecture test enforces, and a statement of the app profiles and quality attributes it fits and doesn't. Exactly one is the pack's default. The architecture ADR names the variant chosen per stack and the ones rejected. While its App profile and Quality attributes say *Not recorded*, the default was written without a choice.
_Avoid_: calling the default "the" architecture; a variant whose rules no test could tell from another's.

**Dependency service**:
A service the app needs at run time, such as a database, Kafka or a cache, that compose runs beside it. A pack selects one from a marker in a root's build (the PostgreSQL driver selects Postgres, Spring Kafka selects Kafka), with a pinned image, a health check, a named volume where it keeps data, and the settings that connect the app to it. The base `compose.yaml` holds it, and the app waits until it is healthy.
_Avoid_: a dependency service the build doesn't name; calling the app's own service one.

**Production overlay**:
`compose.prod.yaml`, the compose file that runs the app on a single host when applied with `-f` over the base `compose.yaml`, without the local override. Each app runs the image CI built, named by its `<NAME>_IMAGE` variable. Every service restarts unless stopped and has resource limits. Every secret (database passwords, Grafana's admin password) comes from the environment or an env file, and compose stops while one is unset. Only the app's port is published: the frontend's, else each backend's. Setup writes it beside the compose files it writes, only when absent.
_Avoid_: a committed secret; publishing a dependency service, the management port or the monitoring stack in production.

**Design findings log**:
A branch's committed record of every finding its sign-offs' design reviewer returned, `docs/design-findings/<branch>.md`, one row each with its date, finding, remedy and resolution, fixed or justified. One file per branch, so two branches never conflict over it. The sign-off adds the pack's design findings through `design-findings.mjs` before its commit. The retro miner reads every branch's log: a finding another branch's log already records has recurred, and the miner proposes it as a lint or architecture-test rule. A finding seen once stays a row.
_Avoid_: editing rows by hand; proposing a rule from a single occurrence, or from the written rule a finding cites.

**Workflow instance**:
Everything the workflow did for one issue, across every session that worked on it: shaping, planning, red-green building, handoffs, compactions, resumes, then the sign-off. The issue is the number the branch's name starts with. `transcript.mjs run --instance` (or `run --issue <n>`) summarises it from the session ledger, the transcripts and the workflow event log, and the retro judges its cost.
_Avoid_: the sign-off's cost standing in for the issue's; guessing a session whose transcript is gone.

**Session ledger**:
The per-issue record of every session that worked on it, `skrymer-ai/sessions/<issue>.tsv` in the repo's common git dir: one row per session start (with its source: startup, resume, clear, compact or fork) and one for a session first seen at a turn's end, each with its session id, branch and transcript path. Core's SessionStart and Stop hook writes it, and only on a branch that names its issue: its last path segment starts with the number, after `issue-` or `gh-` or before a word, and the default branch names none.
_Avoid_: committing it; recording a session on the default branch.

**Workflow event log**:
The per-issue record of what core's hooks and scripts did, `skrymer-ai/events/<issue>.jsonl` in the repo's common git dir: one JSON line per event (a session start, a gate's decision with its reason and duration, the skills injected, the sign-off's plan, each check's exit, each brief, each judging agent's start and end, each verify command), each with its time, session, issue, branch, emitter and type. Written through `events.mjs`'s `logEvent`, which drops an event it can't write. The schema is ADR 0043's.
_Avoid_: a hook whose answer depends on the log being written; logging a prompt's text.

**Weakened test**:
A test that existed on the base and that the branch deleted, renamed with its body gone, skipped, gave fewer assertions, loosened a matcher in, or raised a tolerance in. `test-weakening.mjs` lists each with file:line, by the forms ADR 0048 documents, before the sign-off's judges read the change, and each is a pack row: restored, citing the check's re-run, or justified by the acceptance criterion that changed the behaviour the test pinned.
_Avoid_: "redundant", "flaky" or "covered elsewhere" as a justification; calling a new test or one moved without change weakened.

**Finding class**:
What a sign-off finding's fix changes, one word from a fixed list (`missing-behaviour`, `logic`, `edge-case`, `interface`, `concurrency`, `security`, `test-gap`, `test-weakened`, `design`, `naming-docs`, `build-config`), after Orthogonal Defect Classification's defect types. Each pack row carries one, with its **catching step**: the earliest step of the build that could have caught the finding (`settling`, `own-review`, `lint`, `skill-rule`, `test`, `tdd-red`, or `judge-only`). The conductor picks both as it rows the finding, and the pack lint logs them, so rework is counted across issues (ADR 0051).
_Avoid_: classing by the agent that found it or by severity; renaming a class, which breaks old counts.

**Escaped bug**:
A bug found after the sign-off of the feature that brought it in. A comment on the bug says which feature that was and which gate should have caught it, `none` when no gate could have, or that it is `unknown`. Triage writes it, the sign-off of the fix corrects it, and the rework report counts them (ADR 0061).
_Avoid_: "regression" for one, which is a bug fixed before; naming a feature the history doesn't show.

**Decisions issue**:
A feature's one issue of the decisions its sign-offs took themselves, for the user to review when the feature is done: each with the finding, the option taken and why, the others, its commit and how to undo it. Beside the user's answer stands its **outcome**: `overturned` when they asked for any change to what was decided, whether or not it is made yet, else `kept`. `decisions.mjs` publishes it from the feature's file in the repo's common git dir, and the PR links it.
_Avoid_: calling a decision approved before the user has answered; a decision that changes a criterion, eases an existing test, or weakens security.

**Standing answer**:
A dated line of the user's own words in `docs/standing-answers.md` that settles a kind of finding for every feature. A sign-off cites one only as the default branch holds it.
_Avoid_: an agent writing one the user didn't ask for; stretching one to a case its words don't cover.

**Conformance deviation**:
A step of a **workflow instance** that did not do what its own skill or agent text says: ran out of core's order or not at all, sent a judge a brief other than the one rendered for it, left a required artifact missing or invalid, wrote a gated file around the gates, or skipped a numbered step or a must of its text. `transcript.mjs conform` finds the mechanical ones, each with its evidence, and the conformance auditor judges the rest. Each is tagged *run-fault* (the run broke the rule: a lesson, with the project's home) or *rule-misfit* (the rule does not fit: an upstream workflow issue). It never blocks a push that passed its gates (ADR 0046).
_Avoid_: a second spec of the workflow beside the skills' text; a deviation without the transcript line or event that shows it.
