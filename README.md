# skrymer-ai

skrymer's own AI-assisted development workflow, as a Claude Code plugin marketplace. It encodes one developer's way of building software: test-first with an enforced TDD gate, decisions recorded as ADRs and a domain glossary, work planned as epics and vertical-slice issues, and a sign-off gate before anything is pushed. Every project that adopts it shares it.

It is opinionated on purpose. Where a practice is one of the principles below, the workflow enforces it rather than offering it as an option. A project configures where things live and which extra checks it wants, never whether a principle applies.

## Principles

- **Test-first, always.** No production code lands without a failing test that drove it. The TDD gate judges every write to a gated file, and a shell write can't go around it.
- **A test run's output is evidence.** It is read whole, never filtered, so a failing assertion is never mistaken for a compile error.
- **Decisions and language are written down.** A decision goes in an ADR and a term in the domain glossary, and the code uses the glossary's words.
- **Plans are talked through, then sliced.** A plan is settled in conversation, written as an epic, and split into thin vertical slices that each work end to end.
- **Nothing is pushed unsigned.** Every change passes the sign-off. Its judges are fresh read-only agents, and the parts that keep it honest (the adversary, the acceptance ledger, the resolutions pass and the retro) can't be turned off.
- **A web app has end-to-end tests.** E2e testing is part of every web app, not an option, and an acceptance criterion is done only once it has been walked in a browser. The react pack brings `web-e2e`, setup counts a web app without Playwright as drift, and the sign-off always runs verify ([ADR 0016](docs/adr/0016-a-web-app-has-end-to-end-tests-so-react-brings-web-e2e-and-verify-is-fixed.md)).
- **The workflow holds itself to the same bar.** Its hooks are tested at the process boundary, and every skill has evals, which `npm test` enforces.

## Plugins

| Plugin | What it gives a project |
|---|---|
| `core` | Process skills (tdd, grill-me, grill-with-docs, architecture, to-epic, to-issues, triage, handoff, diagnose, prototype, improve-codebase-architecture, check-adrs, feature-sign-off, mutation-test, write-a-skill, setup) and the hook engines (skill injection, skill gate, duplication gate, migration gate, gated-write guard, test-output guard, formatter, Probity TDD gate) |
| `kotlin-spring` | Kotlin / Spring Boot backend playbook, pitest, Detekt, Gradle conventions |
| `react` | React playbook, Testing Library component-testing conventions, Vitest paths, Stryker, Prettier + ESLint formatter, and shadcn's own `shadcn` skill, installed from upstream in a root on shadcn/ui ([ADR 0015](docs/adr/0015-the-react-pack-installs-shadcns-skill-from-upstream-at-its-latest.md)). It brings `web-e2e` with it, since a web app has end-to-end tests ([ADR 0016](docs/adr/0016-a-web-app-has-end-to-end-tests-so-react-brings-web-e2e-and-verify-is-fixed.md)) |
| `web-e2e` | Playwright best practices, MSW as the one way tests fake the API (with an ESLint preset refusing the alternatives), `/web-e2e:verify`, which walks an issue's acceptance criteria in a headless browser at each configured viewport and records a result per AC (with `--explore`, a break-it tester then drives charters beyond the ACs), and the default rules for e2e specs, tests and mock handlers |

## Adopting it

Once per machine:

```
/plugin marketplace add skrymer/skrymer-ai
/plugin install core@skrymer-ai
```

Then in a project, run `/core:setup`. It detects the stacks from each pack's marker files (a Gradle build applying Spring Boot, a `package.json` depending on `react`, `playwright.config.*`) and shows a diff of every change before writing any. It creates `.claude/skrymer-ai.config.mjs` (the only project-specific config), an empty `CONTEXT.md`, and `docs/adr/` with an architecture ADR built from each detected stack's default **architecture variant**. Each pack declares a few variants, each with its rules and the app profiles and quality attributes it fits (`kotlin-spring`: layered per domain, domain modules with a pure core (the default), and event-driven with separate read and write models; `react`: feature folders, each behind a public index). The default ADR names the chosen variant and the ones not weighed, and its App profile and Quality attributes sections say *Not recorded*: until they are, `--check` reports the ADR, so the gap stays visible. `/core:architecture` fills them: it grills the app profile, then the quality attributes, each with a target, one question at a time with a recommended answer that it checks against current guidance on the web and cites. It then picks a variant per stack, names the input that forced it, and amends the ADR in place. Setup offers the grill, and recommends it, whenever the architecture isn't chosen: before it writes the default ADR, and on a re-run while the ADR still records no profile or quality attributes. A skip writes the default. The ADR is the project's to change: setup writes one only while no ADR in `docs/adr/` has a name or title starting with *architecture*, covers every stack the project config lists, and `--check` reports a project without one. In each `kotlin-spring` root, it writes the starter Konsist test of the variant the ADR's *Chosen variants* names (the default's when it names none), `src/test/kotlin/ArchitectureTest.kt`, which `./gradlew build` runs, unless a test source set under the root already uses Konsist. Each rule fails with what to do instead. Setup never edits a build file, and a test that can't compile would break every other, so until one of the project's Gradle files names Konsist, it prints the dependency to add as a step by hand instead, and `--check` reports it. In each `react` root, it writes a starter dependency-cruiser config encoding the React architecture, `.dependency-cruiser.mjs`, unless the root already has a config the tool discovers. The react pack's `check` runs it through a pinned `pnpm dlx` (or the root's package manager's equivalent), so the project installs nothing, and each rule fails with what to do instead. It merges the marketplace, the packs and their code-intelligence plugins into `.claude/settings.json` (one write you approve, since Claude Code protects that file, and then you run the plugin installs it lists), keeps a workflow section in `CLAUDE.md` between markers, and removes a project's own Probity setup, since `core` runs Probity itself. It also renders a pre-commit hook and a CI workflow (see [Pre-commit hook and CI](#pre-commit-hook-and-ci)). Each `kotlin-spring` root gets a `Dockerfile` built to Spring Boot's Dockerfile reference (a Gradle stage with a cache mount, layered extraction, a JRE of the build's toolchain version, an AOT cache trained at build time on Java 25 or later, a non-root user and a heap at 75% of the container's memory) and a `.dockerignore`, and the repo's top gets a `compose.yaml` building each root's image beside the **dependency services** its build names (named in any of the root's Gradle files or version catalogs: the PostgreSQL, MySQL or MariaDB JDBC driver selects that database, the first named when there are several, Spring Data MongoDB selects MongoDB, Spring Kafka a single KRaft node, Spring Data Redis Redis), each with a pinned image, a health check and a named volume, the app given each one's connection settings and started once each is healthy, and a `compose.override.yaml` publishing each port on the loopback with the dev credentials, so `docker compose up` runs the whole app. On Java 25 the AOT training run is kept off the dependency services, as Spring's lifecycle smoke tests advise: migrations and schema init off, Hibernate told its dialect ([ADR 0020](docs/adr/0020-the-app-runs-as-jvm-images-under-compose-monitored-by-prometheus-and-grafana.md)). Each `react` root gets a `Dockerfile` that builds the app with the root's package manager (pnpm or Yarn through Corepack, npm or bun, frozen to its lockfile, on the Node major its `.nvmrc` names, else the current LTS) and serves the output from unprivileged nginx (`nginxinc/nginx-unprivileged`, uid 101), a `.dockerignore`, and an `nginx.conf` that falls back to `index.html` for client-side routes and proxies `/api/` to the backend's compose service, so the browser talks to one origin and needs no CORS setup. Compose runs the frontend after the backend is healthy. Setup writes each only while the project lacks it, no compose file while the project has one of its own, and `--check` reports a missing one, and a dependency the build selects that the project's compose file doesn't run. The backend is observable from its first run: setup writes `src/main/resources/skrymer-ai-defaults.properties` in each root, exposing only health, info and Prometheus, with liveness and readiness probes, an `application` tag on every meter, percentile histograms on HTTP server requests, graceful shutdown, build info, and the commit the image was built from (`git.commit`, from the `GIT_COMMIT` build argument that compose fills from the environment and CI from `$GITHUB_SHA`). In compose the actuator answers on management port 8081, which compose sets beside the app's health check on its readiness probe and never publishes; tests and the IDE run keep it on the app's port. Compose gives the app 30 seconds to finish in-flight requests before it is killed. The application class loads it with `@PropertySource`, which Spring Boot ranks below the app's own `application.properties`, so a key set there wins; setup names that annotation as a step by hand until a main source names the file. With dependency services, it also writes `src/main/resources/config/application.properties`, which points Spring Boot's Docker Compose support at the repo's compose files and starts only the dependency services, so `bootRun` or the IDE runs the app against the same Postgres or Kafka as `docker compose up`. Kafka's host listener is `localhost:9092`, the client default, since Spring Boot has no Compose connection for Kafka. Compose runs the monitoring stack beside it: Prometheus (`prom/prometheus`) scraping each backend's management port at `/actuator/prometheus`, from `monitoring/prometheus.yml`, and Grafana (`grafana/grafana`) provisioned with Prometheus as its default data source and the kotlin-spring pack's JVM and HTTP dashboard (request rate, server errors, p95 and p99 latency, heap, GC pauses, threads and CPU, each panel querying a metric name Micrometer emits), from `monitoring/grafana/`. Only the local override publishes them, on `127.0.0.1:9090` and `127.0.0.1:3000`, with Grafana's dev login (`admin`/`admin`) and anonymous viewing. Setup writes each monitoring file only when absent, and `--check` reports one missing beside a compose file that mounts it. Beside them it writes the **production overlay**, `compose.prod.yaml`, which runs the same services on a single host with `docker compose -f compose.yaml -f compose.prod.yaml up -d --no-build`: each app runs the image its `<NAME>_IMAGE` variable names, every service restarts unless stopped and has resource limits, every secret (database passwords, Grafana's admin password) comes from the environment or an `--env-file` and compose stops while one is unset, and only the app's port is published (the frontend's, else each backend's, at the host port its `<NAME>_PORT` variable names). This repo's CI renders the files for a fixture with every dependency service and checks both the local and the production configuration with `docker compose config`. While the build lacks the actuator, the Micrometer Prometheus registry, Spring Boot's Docker Compose support (with dependency services) or `springBoot { buildInfo() }`, setup names them in one step by hand, and `--check` reports it. In a React root on shadcn/ui, it installs shadcn's own skill from upstream through the skills CLI. A react root brings `web-e2e`: setup enables it, and until the project has a `playwright.config.*`, in the root or in an e2e package beside it, setup names the step by hand and `--check` reports it as drift. An existing project config is never rewritten: setup prints the `stacks` entry to add instead. Re-running it plans nothing on a set-up repo and migrates an older one, and `/core:setup --check` reports drift without writing. Until a project has a config, each session starts with a one-line nudge to run it.

## Project config

```js
// .claude/skrymer-ai.config.mjs
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: { 'kotlin-spring': { roots: ['api'] } },
  tdd: { files: ['tools/**/*.kts'] },
  skills: {
    files: [{ id: 'billing', path: /api\/src\/.*\/billing\//, skills: ['billing-rules'], why: 'Money rounds one way.' }],
    prompts: [{ id: 'billing', pattern: /\binvoic\w*|\bbilling\b/i, skills: ['billing-rules'], why: 'Money rounds one way.' }],
  },
  tracker: { kind: 'github', labels: { 'needs-triage': 'triage' } },
  domain: { contexts: ['.'] },
  report: { redact: ['Globex'] },
})
```

`'skrymer-ai'` resolves to the plugin when a hook loads the file, so the project installs nothing. Each pack adds its stack's rules under every root it is given. Rule paths are matched against the file's path relative to the project root, and a file needs every skill whose rule it matches. If the config is invalid, the gates let writes through and tell you why.

`/core:report` files a problem with skrymer-ai itself, such as a gate that refused a harmless change, as an issue on skrymer-ai: it drafts the issue from the session, scrubs it, shows it to you, and files it only on your yes. Every gate's refusal ends with a line naming the gate and `/core:report`. `report.redact` lists extra terms to take out of such a report, such as a client's brand. The report script already takes out the project's directory, remote, package and Gradle names, stack roots and paths ([ADR 0017](docs/adr/0017-problems-found-in-a-project-go-upstream-as-scrubbed-approved-issues.md)).

### Skill reminders and session context

On each prompt, `core` reminds the session of the skills whose `skills.prompts` rules match it: the packs' rules first, then the project's, then `core`'s own process rules (tdd, grill-with-docs, write-a-skill, handoff). A skill named by several matching rules is one reminder carrying every reason, a skill the prompt already invokes is left out, and a prompt gets at most three. A project rule's `pattern` is a regex, used as written, or a string, matched case-insensitively; it can set `worktreeScoped: true` for a skill a worktree serves its own copy of.

At session start, `core` tells the session the issue tracker (`github` or `local`), the project's label for each triage role (`bug`, `enhancement`, `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`; each defaults to its own name) and the domain contexts, each a directory holding a `CONTEXT.md` and a `docs/adr/`. A config without `tracker` or `domain` gets GitHub and one context at the root; a project with no config gets only the nudge to run `/core:setup`. A bad `tracker` block withholds only the tracker and labels, and a bad `domain` block only the contexts, with the error named; any other context error, such as a missing diagrams doc, is named and withholds no context. The block says which part it withheld. A bad `report` block stops the report script instead, so nothing is filed unscrubbed. The gates and reminders stay on.

### Formatter

After each Write or Edit, `core` formats the file with the formatter of the stack whose root holds it, running in that root so the root's own Prettier and ESLint configs apply. A pack gives its formatter as `format` groups (`react`: Prettier then `eslint --fix` on script files, `.jsx` and `.tsx` included, Prettier alone on JSON, CSS, Markdown and YAML, both through `pnpm exec`). A Node pack's commands are written for pnpm and run through the root's own package manager, the one its `package.json` pins or its lockfile is for, else the workspace's. A stack replaces its pack's groups with its own:

```js
stacks: { react: { roots: ['web'], format: [{ files: ['**/*.{ts,tsx}'], run: [['npx', 'biome', 'format', '--write']] }] } }
```

Each group whose `files` globs match the file's path relative to the root runs its `run` commands in turn, with the file's path appended. A command is a list of words and runs without a shell. Formatting is best-effort: a formatter that fails or isn't installed is skipped, and the write stands. A file outside every root is left alone.

In a group with `report: true`, the last command is a fixing linter (`react`: `eslint --fix`), and the errors it couldn't fix reach Claude as context, naming each rule and line, so they are seen at once rather than at the commit. They never block, since a red step's stub breaks lint rules on purpose. When a test's import doesn't resolve, which the group's `unresolved` regex matches in that output (`react`: `import/no-unresolved` and its kin), Claude is told to write the stub the test imports first. A linter that isn't installed, or can't run, gets a system message and no block.

### TDD gate

A write to a TDD-gated file is judged by [Probity](https://github.com/nizos/probity), which `core` runs through `npx` at a pinned version, so the project needs no Probity config or install. The gated trees are each pack's source globs under its roots (`kotlin-spring`: `<root>/src/**/*.kt`; `react`: `<root>/{src,app,pages,components,hooks,lib,utils}/**/*.{ts,tsx,js,jsx}`, so a Next.js, Remix or Expo layout too) plus the project's `tdd.files`. The list is positive, so build output stays ungated. A file in a git worktree of the project, under `.claude/worktrees/` or anywhere else, is gated, formatted and checked in that worktree, with the worktree's own config or else the project's, its roots taken in the worktree. A root the worktree lacks is left out there. A file in a repo of its own, such as a submodule, is judged against the project as before. A pack's `tdd.ignore` globs, and the project's, take files back out (`react`: stories, `*.gen.*` and `*.generated.*` files, type declarations, test setup and helpers, `__mocks__`), and they leave the mutation scope and the duplication scan too: list a generated client there, such as `tdd: { ignore: ['web/src/api/schema.ts'] }`. Two Bash guards keep the gate whole: a shell command can't write a gated file, and a test run can't be piped through `grep`, `head` or `tail`. The first refuses the common write idioms before they run. A check around every Bash call catches the rest (`dd of=`, `git apply`, `patch`, a script file): it snapshots the gated files that differ from HEAD before the command, compares after it, even when the command failed, and puts back each gated file the command changed, in the work tree and the index, keeping the command's version as a blob it names. A change the command committed is named with the `git reset --soft` that undoes it. A command may still put files back as HEAD has them, leave a stopped merge's files, remove gated source (but not a test), and run nothing but a pack's formatter, and an Edit that lands while the command runs stands. A command left running in the background writes after the check and isn't seen. The first gated write downloads Probity, which takes about 20 seconds. To use a local install instead, set `SKRYMER_AI_PROBITY` to the command that runs it, for example `node_modules/.bin/probity`. If Probity can't run, or runs past the hook's timeout, a gated write is denied with the reason.

### Duplication gate

A new test is refused while the branch holds duplicated source code it added, so the refactor step happens before the next red rather than at sign-off. A write counts as a new test when it lands on a file the pack's `duplication.tests` globs match (`kotlin-spring`: `<root>/src/*Test*/**/*.kt`, so integration tests and fixtures too; `react`: `<root>/**/*.{test,spec}.{js,ts,jsx,tsx,…}`) and adds a test declaration. jscpd then scans that pack's TDD-gated trees under all of its roots, minus every pack's tests and whatever `.gitignore` leaves out, so Kotlin duplication never blocks a React test. A clone counts as the branch's when either copy overlaps a line the branch added or changed since it left origin's default branch (`origin/HEAD`, else `origin/main`), committed or not. A clone the branch only moved or didn't touch never blocks, and neither does one made only of directives such as `'use client'`, imports, annotations and comments. The deny names each pair of copies and the refactorings out of it in the pack's terms. To keep a copy on purpose, wrap one side in `jscpd:ignore-start` / `jscpd:ignore-end` with a one-line reason.

`core` runs [jscpd](https://github.com/kucherenko/jscpd) through `npx` at a pinned version, with a config of its own, so a project's `.jscpd.json` doesn't change what the gate sees. Set `SKRYMER_AI_JSCPD` to use another command; it must be jscpd 5, since the gate passes options jscpd 4 lacks, such as `--cross-formats`. The gate fails open: a scan that can't run lets the write through with "duplication-gate skipped: …" and the cause. On the first run the gate starts jscpd's download in the background and skips that one scan.

A write to a database migration that is already on origin's default branch (`origin/HEAD`, else `origin/main`) is refused, since some database may have applied it: editing it changes its checksum and the next start refuses it. Being on the default branch stands in for applied, so a migration still only on the branch can be edited freely. A new file that takes the version of an applied migration under the same root is refused too, so an applied migration can't be renamed or have its version reused. The default branch is read as the clone last fetched it. Core knows no migration tool: each pack declares its migration globs under its roots, how a file name gives its version, and the remedy the refusal prints (`kotlin-spring`: `<root>/src/main/resources/db/migration/**/V*`, versioned migrations only, since Flyway reruns a repeatable `R__` one whenever it changes; the remedy is a new migration with the next version that changes the schema forward). The gate fails open: when git can't name the default branch, the write goes through with "migration-gate skipped: …" and the cause. A shell command writing a migration isn't checked.

### Sign-off

`/core:feature-sign-off` runs once a change is functionally complete, before it is pushed. `signOff.gates` selects which gates run, and core runs them in its own order whatever order they are listed in: `simplify`, `mutation`, `code-review`, `design-review`, `security`, `check-adrs`, `language`, `verify`. `mutation` and `verify` need an engine: each runs once per stack root whose pack provides one (`kotlin-spring` and `react` bring a mutation engine, `web-e2e` brings verify), and selecting one with no such pack is a config error. Without `signOff.gates`, every gate whose engine is available runs, apart from `security` and `language`, which run only when listed. `verify` is fixed once a `web-e2e` stack provides its engine: it runs whether it is listed or not. `design-review` sends the diff to a read-only design reviewer that judges it against core's [design principles](plugins/core/reference/design-principles.md) (reuse over duplication, no speculative generality, deep modules, one-way dependencies, types that carry the meaning, among others), the project's ADRs and glossaries, the quality attributes the architecture ADR records, and the playbooks the changed files follow; every finding quotes the rule it rests on (a finding against a quality attribute quotes it and its target), and goes through fix-or-justify. An architecture ADR whose quality attributes are not recorded gives the reviewer no target to judge against, and it infers none. Each design finding is logged in the branch's committed log under `docs/design-findings/`, and one that recurs across sign-offs, the retro proposes as a rule in the stack's lint config or architecture test, so no review has to catch it again. `security` sends the diff to a read-only security reviewer that runs Claude Code's security review, and its findings are advisory. `language` runs `language.mjs`, which sets each type the branch declares, and each term the epic puts in bold, against the glossary of the context it lands in, and a read-only language judge rules each mismatch a missing term or a misnamed concept. The adversary, the acceptance ledger, the resolutions pass and the retro run in every sign-off and can't be deselected. `signOff.docs` lists globs of the project's other living docs, which the check-adrs gate greps for drift beside `CLAUDE.md`, `README.md`, `docs/` and the glossaries in scope:

```js
signOff: { gates: ['simplify', 'code-review', 'check-adrs'], docs: ['handbook/**/*.md'], diagrams: ['docs/ARCHITECTURE.md'] }
```

`signOff.diagrams` names the docs whose Mermaid diagrams should still draw the code. Each must exist. When it names any, the **diagram auditor** joins the judging message and returns one row per diagram, CURRENT or STALE, and a MISSING tail for what the change added that no diagram draws. STALE and MISSING rows go through fix-or-justify, and a fixed diagram must pass the render check (`mermaid-check.mjs`), which renders each block through mermaid-cli and names any that doesn't render by its heading.

Before any agent is spawned, each stack the branch touched runs its pack's `check` commands in its root (a change outside every root, such as the lockfile or a shared package, touches them all, and so does one to a build file at the repo's top for a project in a folder of it; docs and `.claude/` touch none): the full build and tests (`kotlin-spring`: `./gradlew build`; `react`: `pnpm lint`, `pnpm build`, `pnpm test`; `web-e2e`: the whole Playwright suite, `pnpm exec playwright test`, so a change that breaks an existing flow is caught, not only the issue's criteria). A failure stops the sign-off. A stack replaces its pack's commands with its own:

```js
stacks: { react: { roots: ['web'], check: [['npm', 'run', 'lint'], ['npm', 'test']] } }
```

Every judgement in the run (the mutant triager's verdict on each survivor, the code review, the design review, check-adrs, the adversary, the ledger, the resolutions pass, a blind arbiter on a split, the verdict auditor, the retro miner) comes from a fresh read-only agent defined in `plugins/core/agents/`, never from a fork of the conversation. So does the break-it tester, which runs after the verify walk-through: it tries to break the change beyond its acceptance criteria through charters (*explore <area> with <attack> to discover <risk>*) it derives from the diff, without seeing the walk-through's results, and records each charter's result as an `EX-` row in the verify results file. It is the one agent on a model of its own, Opus ([ADR 0013](docs/adr/0013-core-orders-the-sign-off-and-fresh-read-only-agents-judge-it.md)). Scripts do the bookkeeping around them ([ADR 0014](docs/adr/0014-scripts-do-the-sign-offs-bookkeeping-and-agents-its-judging.md)): `brief.mjs` renders each agent's brief from its template in `plugins/core/skills/feature-sign-off/briefs/`, and before the resolutions pass reads the pack, `transcript.mjs check` rejects a judging agent with no transcript, one launched as a fork or as general-purpose rather than as its definition, one that never handed back, and a brief that differs from the rendered one. Before that, `pack-lint.mjs` checks the resolutions pack against its sources: every finding an agent returned has a row, a mutant triager's rows match its survivors file's line count, each row has one remedy, and each FIXED cell cites a red that `red-proof.mjs` recorded by running the test against the fix undone, on a throwaway copy. A design finding fixed by a refactor, which keeps behaviour and so has no red, reads REFACTORED instead, citing its commit and the passing check; only the design reviewer's rows may. The red counts only when the runner's JUnit report shows the named test ran and failed, so a compile error, a test file that didn't load or a killed run is never taken for one (`react` reports through Vitest's JUnit reporter, `kotlin-spring` from Gradle's `build/test-results/test` in every module). A stack that names its own `test` command writes its report to `{report}`, or names its runner's report folder as `testReports`.

### Pre-commit hook and CI

The committed hook and workflow can't call into the plugin, since its path differs on every machine and CI doesn't have it, so `/core:setup` bakes each stack root's commands into them. Each pack has two commands, and a stack can replace either with its own `lint` or `check`:

- **`lint`** is fast and runs in `.githooks/pre-commit` on what is staged: before a root's lint, the hook saves the unstaged changes to tracked files as a patch in the git dir and checks those files out as staged, then applies the patch back however the hook ends, leaving the index, untracked and intent-to-add files and a stopped merge alone (a lint-staged root does this itself). If the lint staged a change to a file with unstaged edits, the patch can't go back: the commit stops and names it. It runs only for roots with staged files (`kotlin-spring`: `./gradlew detekt`; `react`: `pnpm exec eslint` on the root's staged files, or `pnpm exec lint-staged` when the root configures lint-staged, and its own `pnpm lint` on a legacy `.eslintrc`). A command whose last word is `{staged}` gets the root's staged files, relative to the root:

  ```js
  stacks: { react: { roots: ['web'], lint: [['npx', 'biome', 'check', '{staged}']] } }
  ```

- **`check`** is the full build and test. It runs in the sign-off and in `.github/workflows/skrymer-ai.yml`, which has one job per stack root: the pack's setup steps (`kotlin-spring`: the JDK the Gradle toolchain names, else 21, and Gradle with its cache; `react`: the root's package manager as its own or its workspace's `package.json` pins it or its lockfile names it, Node from `.nvmrc`, and the install; `web-e2e`: the same, then the Playwright browsers), then `check`. A `web-e2e` job keeps the Playwright HTML report as an artifact when it fails. A root with an image (each `kotlin-spring` and `react` root) then builds it with `docker build`, pushing nothing, so a broken Dockerfile fails CI before a deploy finds it; pushing and deploying stay the project's own. A root the image can't run gets a step by hand instead of a Dockerfile: a Gradle build that names Spring Boot without applying its plugin, a Next.js app, a React package with scripts but no `build`, or a workspace package whose lockfile is above it. The workflow is GitHub Actions only, so setup skips it when `tracker.kind` isn't `github`. It is hardened as OpenSSF Scorecard and zizmor ask: the token reads only, the checkout keeps no credentials, each job times out after 30 minutes, a superseded pull request run is cancelled, and every action is pinned to a commit with its version beside it. The pins live in `plugins/core/actions/pins/action.yml`, which Dependabot bumps here, so a new skrymer-ai release moves every project's pins and `--check` reports an older workflow as drift. Node comes from an `.nvmrc`, `.node-version` or `.tool-versions` in the root or above it, then a `package.json`'s volta pin, else the newest LTS; an `engines` range isn't a pin. This repo's CI lints its own workflow and one rendered from a fixture with actionlint and zizmor.

A project in a folder of its repo gets them at the repo's top, where git and GitHub read them: a block of its own in the one `.githooks/pre-commit`, marked with the project's folder, and its own `.github/workflows/skrymer-ai-<folder>.yml`, each naming the roots from the top. Each file holds a generated block between `# skrymer-ai:start` and `# skrymer-ai:end`. Setup rewrites the block, keeps your edits outside it, and `--check` reports a block that has drifted from the config or a pack. Setup sets `core.hooksPath` to `.githooks` in the clone's local git config, and `--check` reports it when it isn't set. A project on husky or a hooks path of its own keeps it, and setup prints the line to add to that pre-commit hook: `sh .githooks/pre-commit`.

## How the workflow runs

### Across the development lifecycle

Where each skill, hook and gate sits in the lifecycle, from adopting the workflow to maintaining what it built. Each phase hands its output to the next. Retro lessons and upstream reports feed back into the plugins and the project's docs. Dashed phases are outside the workflow: it stops at a pushed, signed-off change with green CI, and leaves releases, deployment and operations to the project.

```mermaid
---
config:
  flowchart:
    wrappingWidth: 520
---
flowchart TB
  adopt["<b>Adopt</b><br/>/core:setup: project config, CLAUDE.md, settings, hook, CI<br/>/core:setup --check: drift report"]
  plan["<b>Plan</b><br/>/core:grill-me, /core:grill-with-docs: talk the plan through<br/>/core:architecture: choose the architecture from the app profile and NFRs<br/>/core:to-epic → /core:to-issues: the epic, then vertical slices<br/>/core:triage: incoming reports"]
  design["<b>Design</b><br/>CONTEXT.md and docs/adr/: language and decisions<br/>/core:prototype: throwaway spikes<br/>/core:improve-codebase-architecture: deepening opportunities<br/>design principles: core's reference"]
  build["<b>Build</b><br/>/core:tdd, enforced by the TDD gate on every write<br/>skill reminders and skill gate: the stack playbooks<br/>duplication gate, migration gate, formatter, test-output guard"]
  test["<b>Test</b><br/>unit, component and API tests, per the playbooks<br/>Playwright e2e with MSW: web-e2e<br/>/core:mutation-test: do the tests catch bugs?"]
  review["<b>Review</b>: /core:feature-sign-off<br/>simplify, mutation, code-review, design-review, security, check-adrs, language<br/>adversary, acceptance ledger, resolutions pass<br/>/web-e2e:verify: ACs walked in a browser, then the break-it tester"]
  integrate["<b>Integrate</b><br/>pre-commit hook: each root's lint<br/>CI workflow: each root's check<br/>commit, push, PR"]
  ship["<b>Release, deploy, run</b><br/>the project's own"]:::gap
  maintain["<b>Maintain</b><br/>/core:diagnose: bug hunts<br/>sign-off retro: lessons into skills, memory, lint and architecture-test rules<br/>/core:report: problems upstream to skrymer-ai<br/>/core:handoff: resume in a fresh session"]
  adopt --> plan --> design --> build --> test --> review --> integrate --> ship --> maintain
  maintain -. "new issues" .-> plan
  classDef gap stroke-dasharray: 5 5
```

### The sign-off

The selected gates (dashed) in core's order, the fixed core (bold) that every sign-off runs, the agent that judges each step, and the loops back: a fix after the resolutions pass re-runs it, and a fix on lines the mutation gate swept re-runs the sweep. `signOff.gates` and each pack's engines and `check` drive it.

```mermaid
flowchart TD
  plan["sign-off.mjs<br/>the selected gates in core's order"] --> check["sign-off.mjs check<br/>each touched stack's check command"]
  check -- fails --> stop(["STOP before any agent"])
  check --> simplify["simplify<br/>/simplify"]:::gate
  simplify --> mutation["mutation<br/>/core:mutation-test, per stack with an engine"]:::gate
  mutation --> triager["mutant triager<br/>core:mutant-triager, a verdict per survivor"]
  triager --> judging
  subgraph judging ["the judging message, on one commit"]
    review["code-review<br/>core:code-reviewer"]:::gate
    design["design-review<br/>core:design-reviewer"]:::gate
    security["security<br/>core:security-reviewer"]:::gate
    adrs["check-adrs<br/>core:check-adrs"]:::gate
    language["language<br/>language.mjs, then core:language-judge"]:::gate
    adversary["adversary<br/>core:adversary"]:::fixed
    ledger["acceptance ledger<br/>core:acceptance-ledger"]:::fixed
    diagrams["diagram auditor<br/>core:diagram-auditor, when signOff.diagrams names a doc"]
  end
  judging -- "UNSOUND row, unanswerable attack, FAIL" --> user(["the user decides"])
  judging -- "two agents split" --> arbiter["blind arbiter<br/>core:blind-arbiter"]
  judging --> fixes["fix or justify"]
  arbiter --> fixes
  fixes -- "a fix on swept lines" --> mutation
  fixes --> resolutions["resolutions pass<br/>core:resolutions"]:::fixed
  resolutions -- "a row rejected" --> fixes
  resolutions --> verify["verify<br/>the stack's verify skill, per stack with an engine"]:::gate
  verify --> tester["break-it tester<br/>core:break-it-tester, on Opus"]
  tester -- "a failure no AC defines" --> user
  tester --> auditor["verdict auditor<br/>core:verdict-auditor"]
  auditor -- "a fix after the resolutions pass" --> resolutions
  auditor --> push["check again, commit, push"]
  push --> retro["retro<br/>core:retro-miner"]:::fixed
  classDef gate stroke-dasharray: 5 3
  classDef fixed stroke-width: 3px
```

## Developing

`npm run check` runs the leak check and every hook test (`node --test`, no dependencies). The tests run with `TMPDIR` pointed at a dir of their own, and the run fails if a test leaves anything in it: make test dirs with `tempDir()` from `plugins/core/scripts/temp-dir.mjs`, which removes them when the test file ends. A test that leaves a process running fails the run too. To read a failed test's logs, run with `SKRYMER_AI_KEEP_TEST_DIRS=1`, which keeps the dirs and prints where. The leak check fails the build when a term from `leak-denylist.txt` — a consuming project's name or domain — appears anywhere: everything here must be generic, and project specifics belong in the project's config.

`npm run evals` runs `core`'s skill evals (`plugins/core/evals/`) with `claude plugin eval`: an agent works each case in a throwaway workspace and graders score what it did. Run it before merging a change to a skill; `npm run evals -- --tag tdd` runs one skill's cases, `npm run evals -- --case <name>` one case, and `npm run evals -- web-e2e --tag msw` a pack's (`plugins/<pack>/evals/`). A second `--` is dropped, since `claude plugin eval` would otherwise ignore the filter after it and run the whole suite. Up to three runs go at once (`--concurrency` overrides it). It runs on your own Claude login, in a Docker container, and is not part of CI ([ADR 0007](docs/adr/0007-skill-evals-run-locally-before-a-skill-change-merges.md)). On Ubuntu 24.04 and later, the container needs an AppArmor profile that lets Claude Code's Bash sandbox create user namespaces. Load it once per boot:

```sh
sudo apparmor_parser -r scripts/evals/apparmor-profile
```

`npm test` checks that every skill has its cases: one tagged `[behaviour, <skill>]` in its plugin's `evals/`, and one tagged `[trigger, <skill>]` when the model can invoke it. The few skills still without them are listed in `scripts/eval-coverage.test.mjs`, and that list can only shrink.

A diagram is checked by rendering it, not by GitHub parsing it. `npm run check` renders every Mermaid block in this README through `plugins/core/scripts/mermaid-check.mjs`, which runs mermaid-cli at a pinned version through `npx`, and so needs a Chromium for Puppeteer. If Puppeteer can't start its own, set `SKRYMER_AI_PUPPETEER_CONFIG` to a Puppeteer config file that points at a local one, such as `{"executablePath": "<path to chrome>"}`. CI writes one that turns Chromium's sandbox off, since Ubuntu's runners restrict the user namespaces it needs.
