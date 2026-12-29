---
name: backend-dev
description: The build playbook for a Kotlin / Spring Boot backend's main code. Use when building or changing ANY backend functionality (a domain type, service, repository, controller, its config), running the app, or upgrading Spring. Sets the architecture rules, the OpenAPI and jOOQ rules, how to run the app and read its health, what Spring Tools is used for, the Detekt refactor moves and the known gotchas. Its tests follow `kotlin-spring:backend-testing` and its migrations `kotlin-spring:backend-migrations`; it routes to `core:tdd` and the mutation-test and feature-sign-off skills.
---

# Backend dev (Kotlin / Spring Boot)

The playbook for any change under a `kotlin-spring` stack root. Read it first, build
test-first, and hand off to `feature-sign-off` at the end. It **links** the project's
canonical docs (`CONTEXT.md`, `docs/adr/`) and does not restate them. A project's own
domain rules live in its project skills, which the project config can require alongside
this one. Tests follow **`kotlin-spring:backend-testing`** and Flyway migrations
**`kotlin-spring:backend-migrations`**; the skill gate asks for each before the first write.

## Architecture rules

The project's architecture ADR names the variant it chose for this stack under *Chosen variants*.
Read it first, then build to that variant's rules: each one's layout and dependency rules are in
its doc, and setup writes its starter test.

| Variant | Rules | Starter test |
| --- | --- | --- |
| `layered` | [layered.md](references/architectures/layered.md) | [layered.ArchitectureTest.kt](references/architectures/layered.ArchitectureTest.kt) |
| `domain-modules` (the default) | [domain-modules.md](references/architectures/domain-modules.md) | [domain-modules.ArchitectureTest.kt](references/architectures/domain-modules.ArchitectureTest.kt) |
| `event-driven` | [event-driven.md](references/architectures/event-driven.md) | [event-driven.ArchitectureTest.kt](references/architectures/event-driven.ArchitectureTest.kt) |

The ADR is the project's to change, and it wins where it and the variant's doc differ. With no
ADR, or one naming no variant, the default holds. The rules below hold within any variant.

- **The architecture test enforces the layout.** Setup writes the chosen variant's starter
  Konsist test into the test tree as `src/test/kotlin/ArchitectureTest.kt`, and `./gradlew build`
  runs it. Each failure says what is forbidden and what to do instead. Fix it in the code, or
  amend the architecture ADR and the test together. Never weaken a rule, narrow its scope or
  delete it to make a change pass. `CodeRulesTest.kt` beside it holds the coding rules the same way:
  its `older` lists name files that broke a rule the day it was added, and only shrink.

- **Rules live where the variant puts them.** In `domain-modules` and `event-driven`, the domain
  model is rich: invariants live in the domain type, in an `init` block or a factory, behaviour
  lives with the data it acts on, services and command handlers orchestrate and are never the
  home of a rule, and the domain stays free of persistence and Spring types. In `layered`, the
  entities are the persistence model and the rules live in the service, never in a controller or
  a repository.
- **Every derived value is computed in the backend.** Domain verdicts and derived state
  ship as plain API fields. A client presents them and re-derives nothing, so a new rule is
  a backend change first.
- **Speak `CONTEXT.md`.** It is the ubiquitous language. Domain code uses exactly its
  terms, and a change to the model updates it in the same commit.
- **A guard or a label reads a projection; a write reads the aggregate.** A read that only
  checks or names something selects those columns. A read that feeds a write loads the whole
  aggregate, so its invariants run. A guard built on aggregates fails on any malformed one,
  and turns a clean refusal into a 500. Two readers of one join share one private select, so
  the predicate and the ordering live once.
- **Figures over many rows are computed in the query.** A sum, a count or a report filters, joins
  and groups in jOOQ, so the database returns the answer and not the rows behind it. A small domain
  rule on which rows count goes into the query too, built from the domain's own constants, and the
  same cases test both. When that rule is too large for a query, the figure's rows are read with just
  the columns it uses, in a select no other reader shares
  ([jooq.md](references/jooq.md), *A figure over many rows*).
- **Scoping is implicit.** When rows belong to a user or tenant, no repository signature
  carries the owner's id. An injected current-owner bean reads it from the security context,
  so there is no id to pass wrongly. A foreign id answers **exactly** as an absent one, so
  the status code never becomes an existence oracle.
- **Time is a parameter.** Domain services take the date they act on as a required
  parameter, never defaulted to `LocalDate.now()`, so a missing one is a compile error.
  Where the server does need "now", it reads an injected `Clock`.
- **Absence on the wire is an explicit `null`.** A nullable DTO field is serialized as
  `null` and described as nullable in the OpenAPI document, derived from the Kotlin type. Never
  hand-annotate it, and never suppress it with `@JsonInclude(NON_NULL)`.
- **Config that must be right has no default.** A value nobody can guess is better as a
  boot failure than as a wrong fallback. State it in every boot path you add.
- **Doc comments are brief, present-tense and non-obvious**, and never a changelog. A KDoc
  earns its place by saying what the signature doesn't.

## Running it and reading its health

Setup wrote the root's `Dockerfile` and the repo's compose files, `compose.yaml`,
`compose.override.yaml` and `compose.prod.yaml`, and the monitoring files under `monitoring/`. Run the app with them;
never write a second compose file or Dockerfile. They are the project's to edit.

- **Locally**, `docker compose up --build` at the repo's top runs the app and every dependency
  service its build names, merging the local override (ports on `127.0.0.1`, dev credentials).
  For a fast loop, `just <root>` (`./gradlew bootRun` under the dev profile) or the IDE run, which
  DevTools restarts on a rebuild. Spring Boot's Docker Compose support,
  pointed at those files by `src/main/resources/config/application.properties`, starts just the
  dependency services and connects the app to them (all those of a compose file of the project's own,
  unless `spring.docker.compose.start.arguments` names them). A new dependency
  goes in the build first;
  `/core:setup --check` then names the service compose lacks.
- **In production**, `docker compose -f compose.yaml -f compose.prod.yaml up -d` on the host,
  with each `<NAME>_IMAGE` and secret in the environment or an `--env-file`. The pipeline that
  builds that image passes `--build-arg GIT_COMMIT=$(git rev-parse HEAD)`, so `/actuator/info`
  shows the running commit at `git.commit.id`. Compose stops while a
  secret is unset. Only the app's port is published: beside a frontend, the backend answers
  only through the frontend's `/api/` proxy.
- **To see its health**, `docker compose ps` shows each service's and
  `docker compose logs <service>` why it is unhealthy. The app's health check reads
  `/actuator/health/readiness` inside its container, on the management port, which no
  compose file publishes (`/core:setup --check` names one that does); under `bootRun` it is on the
  app's own port. Prometheus answers on `127.0.0.1:9090` locally, where `/targets` says whether it
  reaches the app, and Grafana on `127.0.0.1:3000`, whose *JVM and HTTP* dashboard shows each app's
  requests, errors, latency (p95, p99), heap, GC, threads and CPU. Judge latency against the targets the architecture ADR's *Quality attributes* record.
  The rest of the actuator, and Prometheus in production, are reached through `docker compose exec`.

## Spring Tools: config and versions only

Setup enables the Spring team's Spring Tools plugin for its config validation and Spring release
data (skrymer-ai ADR 0024). Its language server indexes Java only. On Kotlin, its beans,
endpoints, structure, quick-fix and review tools, and its own skills built on them, come back
empty, which never means there are none. Answer questions about the code from the code and
kotlin-lsp. Empty find-references may mean the build is still importing, or wasn't found: run
`/core:setup --check`.

- **Validate the config you change.** After editing any `application*.properties` or
  `application*.yml`, run Spring Tools' `getProjectDiagnostics` and fix every `PROP_` or `YAML_`
  diagnostic in the files you changed: an unknown key (it suggests the right one), a value of the
  wrong type, a duplicate key.
- **Check the release before a Spring upgrade.** Read the current version
  (`getSpringBootVersion`), the latest release (`getLatestReleaseInformation`) and the support
  dates of each generation (`getGenerations`), and name the target's end of OSS support.
- **When its tools aren't in the session,** because the plugin isn't installed or its language
  server hasn't started, say so in the hand-back, never count the config as validated, and name
  the install: `claude plugin install spring-tools@spring-tools-marketplace --scope project`.
  Then carry on to the sign-off: the gap is reported, not a blocker.

## REST API: its OpenAPI document, generated from the controllers

A REST API is described by `openapi.json` in the root, which springdoc-openapi generates from the
controllers and their types (skrymer-ai ADR 0040). It is committed, and the frontend generates its
client, query options and mocks from it. Every Gradle test run rewrites it, so the build, the test
writing it and how to shape it are in [references/openapi.md](references/openapi.md).

- **An API change is not done until the document is regenerated and committed with it.** After the
  last edit to the code, run the whole `./gradlew test` (a `--tests` run skips the document's test)
  and commit `openapi.json` with the controller. Run it even when Java or Docker looks missing, since
  the wrapper or a toolchain may supply them; only when the run itself fails, say the document still
  has to be regenerated.
- **The code shapes the document.** Never edit `openapi.json` by hand or keep a second spec.
  Change the controller or its types; nullability comes from the Kotlin type, the operation id
  from the method name.
- **A build without it gets it first.** A REST backend lacking springdoc or the test writing
  the document adds the block from the reference before the endpoint; `/core:setup --check`
  names it too.

## Database code: jOOQ, generated from the migrations

Database code is written with jOOQ's DSL over the Kotlin classes it generates from the Flyway
migrations (skrymer-ai ADR 0030). The build's `generateJooqClasses` runs the migrations on a
throwaway container of the root's database, a throwaway file on SQLite, or a throwaway cluster of
the bundled binaries on a desktop app's embedded PostgreSQL, and generates `<app package>.jooq` into
`src/generated/jooq`, which is committed, so compiling never needs Docker. The build, the
exclusions and an example adapter are in [references/jooq.md](references/jooq.md).

- **Query through the generated classes.** `PRODUCT` from `<app package>.jooq.tables.references`,
  its fields (`PRODUCT.SKU`) and its `ProductRecord`, so a wrong column or type is a compile error
  at the TDD gate. `CodeRulesTest` refuses JPA, Hibernate, Spring Data, `JdbcClient`,
  `JdbcTemplate` and SQL in a string, `DSL.table("product")` included. An older adapter written with SQL strings is no
  precedent: new code uses the DSL.
- **A build without codegen gets it first.** Add the block from the reference, for the root's
  database, before writing the query; `/core:setup --check` names it too.
- **A schema change is a migration, then regeneration, committed together.** Add the `V<next>__`
  migration, run `./gradlew generateJooqClasses`, and commit what changes in `src/generated/jooq`
  with the migration. `just check` fails when the classes aren't what the migrations generate, and
  warns about generated classes not yet committed; the sign-off and CI fail on those too. Never
  write or edit a file under `src/generated/jooq` by hand. Where Docker can't run, write against
  the field jOOQ will generate, `PRODUCT.DISCONTINUED` for a `discontinued` column, never a
  string, and say the classes still have to be regenerated and committed.
- **jOOQ stays in the persistence adapter.** It injects the `DSLContext`, implements the
  repository interface the service or domain declares, and maps each record to a domain type
  there. `domain` imports no jOOQ type, `org.jooq` or the generated package.

## Gotchas

- **A green `./gradlew build` can be a cached one.** After a config or Spring-context
  change, re-run with `--rerun-tasks` before trusting it, because CI won't have the cache.
- **`src/test/resources/application.yml` shadows main entirely** in `@SpringBootTest`. It
  does not merge, so a new main-only key must be restated there or every context fails to
  load.
- **A desktop app's backend guards every request** (a `localapi` package, skrymer-ai ADR 0034).
  Its MockMvc tests send each request `.with(localCaller())`, which gives the loopback Host and the
  tests' token; a test answered `421` or `401` lacks it. Never make one pass by loosening the guards
  (`permitAll`, a profile that drops them, `@WithMockUser`, a mocked filter). Its `backup` package
  backs up every table with no code (ADR 0035): never copy the SQLite file while the app runs, and
  clear a cache of the database's data on `DataRestored`. Its database is SQLite or an embedded
  PostgreSQL (ADR 0037): a `postgresqlBinaries` task in `build.gradle.kts` and a `database` package
  mean the latter, which the app starts itself as a child process from the binaries it ships; never
  start it with `pg_ctl` or point it at a server of the machine's, and never give its tests
  Testcontainers, Docker or H2: they and jOOQ's codegen run on the shipped binaries, which the Gradle
  test task downloads and names in `APP_POSTGRES_BINARIES`, each context on a cluster under
  `build/test-data`. A cluster an older major made is upgraded on start by dump and restore
  (`ClusterUpgrade`, ADR 0038): bumping the major is the pins alone, the old one moved to
  `previousPostgresqlBinaries`, and nothing touches `postgres/runtime` or `data` by hand. Its SQL is
  PostgreSQL's (jOOQ's `POSTGRES` dialect). Backup and restore go through the bundled `pg_dump` and `pg_restore` (`PostgresBackups`, ADR 0039): never run them, or psql, by hand. When it serves MCP (ADR 0036, chosen in
  the wizard: `spring-ai-starter-mcp-server-webmvc` in the build), its tools are inbound adapters
  beside the controllers, `@McpTool` methods calling the controller's service, tested through
  `localMcpClient`; never over stdio, and its endpoint takes the API key alone.
  `desktop:desktop-data` has the rest of the database's rules, and `desktop:desktop-local-api` the local API's and MCP's.
- **Detekt's `ReturnCount` allows 2.** A guard plus a match flattens to one elvis
  `?: return null` and a `return when (val x = …)`, not a nested `?.let`.

## Refactor step: Detekt names the smell

The project's `detekt.yml` fails `./gradlew build`. Run the type-resolving `detektMain` /
`detektTest`, because plain `detekt` misses the type-resolution rules. Each hit is a smell.
Fix it with the catalog move that `core:tdd`'s refactoring guide names for that smell,
chosen to make the code read better. Never fix it by shaving lines, with `@Suppress`, or
with a baseline. The commit names the move. The Smell column uses that guide's smell
names; where no smell fits, it names the move itself.

| Rule | Smell |
| --- | --- |
| `LongMethod` (tests exempt) | Long Function |
| `CognitiveComplexMethod`, `NestedBlockDepth`, `ComplexCondition`, `NestedScopeFunctions`, `ReturnCount` (guard clauses exempt) | Nested conditionals |
| `LongParameterList` | Long Parameter List; on a constructor, a class with more than one job (Large Class) |
| `LargeClass` (tests exempt), `TooManyFunctions` | Large Class |
| `StringLiteralDuplication` | Duplicated Code |
| `DataClassShouldBeImmutable`, `VarCouldBeVal` | Mutable Data |
| `UnusedImports`, `UnusedPrivate*` | Dead Code |
| `UnnecessaryAbstractClass` | Shallow module: Replace Superclass with Delegate |
| `UnsafeCallOnNullableType` (`!!`), `UseRequireNotNull` | Make null impossible in the type, else Introduce Assertion. Detekt cannot see the same smell in a list index, `first()` or `last { }` that only a comment keeps safe, so build the value so it exists by construction |
| `UnnecessaryLet`, `UseOrEmpty` | Inline Function / Substitute Algorithm (the idiom) |

How the moves land:

- **A bean's collaborators → Extract Class.** Move the assembly into a service, so a
  controller reads HTTP → domain → HTTP. Keep each endpoint on its controller, because the
  spec's tags and operation ids come from it. **A controller's `@Transactional` must still
  cover every read left in the controller.** Pin it by recording the transaction each
  statement runs in and asserting there is one, keyed on the resources bound to it, never
  on its name.
- **Move a private class out to a public domain type, and it owes its own test in the same
  change.** The service tests that drove it while it was private are not its spec.
- **Introduce Parameter Object onto the domain value the group already is.** A fixture
  parameter no caller varies is Change Function Declaration, not an object.
- **A flat wire DTO** that no split can shorten is built by its own secondary constructor
  from the value it presents. Don't nest it, because nesting moves the wire.
- **Pin a refusal's wording in its API test before moving the code that renders it.**
- **A signature change under the TDD gate: callers first.** Update the test call sites, let
  the build go red on the compile, then change the declaration.

## Exit

When the change works and is tested, and the config it touched validates (or you've said Spring Tools wasn't there to validate it), run **`feature-sign-off`** before committing. Its
mutation gate is **`core:mutation-test`**, which scopes pitest to the classes the change touched,
and every survivor gets a verdict. pitest's build contract and blind spots are in
[references/pitest.md](references/pitest.md).
