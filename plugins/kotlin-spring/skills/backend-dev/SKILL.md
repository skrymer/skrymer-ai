---
name: backend-dev
description: The build-and-test playbook for a Kotlin / Spring Boot backend. Use when building or changing ANY backend functionality (a domain type, service, repository, controller, migration, its config, or its tests), or upgrading Spring. Sets the architecture rules, the five test layers, the Gradle commands, the Detekt refactor moves, the known gotchas and what Spring Tools is used for, and routes to `core:tdd` and the mutation-test and feature-sign-off skills for detail.
---

# Backend dev (Kotlin / Spring Boot)

The playbook for any change under a `kotlin-spring` stack root. Read it first, build
test-first, and hand off to `feature-sign-off` at the end. It **links** the project's
canonical docs (`CONTEXT.md`, `docs/adr/`) and does not restate them. A project's own
domain rules live in its project skills, which the project config can require alongside
this one.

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
  delete it to make a change pass.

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

## Test strategy: five layers, test-first

| Layer                    | Tool · env                                 | Package          |
| ------------------------ | ------------------------------------------ | ---------------- |
| Deep domain modules      | JUnit 5 + `kotlin.test`, no Spring         | `domain/`        |
| Domain services          | JUnit 5, real collaborators                | `service/`       |
| Persistence + migrations | `@SpringBootTest` + the real database      | `persistence/`   |
| API, security, wiring    | `@SpringBootTest` + MockMvc                | `api/`, `security/` |
| The deployable artifact  | Testcontainers against the root's image    | `e2e/`           |

- **The e2e layer runs the image the root's `Dockerfile` builds**, never the jar on the test
  JVM. `docker build --tag <app>:e2e .` builds it in the root, as CI does, in a Gradle task the
  e2e task depends on. Testcontainers' `ImageFromDockerfile` can't build it: the Dockerfile's
  cache mounts need BuildKit, which Testcontainers' builds don't use
  ([testcontainers-java#2857](https://github.com/testcontainers/testcontainers-java/issues/2857)).
  The test runs that tag in a `GenericContainer`, beside its dependency services from
  Testcontainers' modules. A broken image, a missing setting or wiring that only fails in the
  container shows up there, before a deploy.
- One test at a time, RED first (`core:tdd`). A **deep module**, meaning an interface
  worth specifying, gets its own test. **Thin glue is covered by the integrated test**: a
  delegating controller or scheduler wiring gets no standalone test, and mocking internal
  collaborators to give it one is the anti-pattern.
- **A rule no behaviour can break still gets a RED: make the rule executable.** Some rules
  hold whether or not a path can reach them (for example, "every scoped statement names the
  owner"). No test through a public interface fails on their absence, so the TDD gate
  rightly refuses the edit. Don't ask to have it waved through. Write a guard test that
  checks the rule itself, for example by recording the SQL the persistence layer executes
  and failing on a statement that breaks it. Extend an existing guard before writing a new
  one.
- Gradle commands, run in the stack root: `./gradlew build` (compile, Detekt and the fast
  suite), `detekt`, and the project's e2e and mutation tasks.

### Test data: factories, owned rows, real commits

A test on the real database creates the rows it needs and owns them (skrymer-ai ADR 0045). A whole
fixtures file, an API test and an adapter test are in [references/test-data.md](references/test-data.md).

- **Data comes from factory functions.** Each module's test sources hold a fixtures file
  (`OrderFixtures.kt`) of functions with named parameters and valid, fixed defaults, which return
  domain objects, so the domain's own `init` checks guard every row: `customer(email = nextEmail())`,
  `order(customer = ann, placedOn = LocalDate.of(2026, 3, 1))`. A test passes only the arguments its
  behaviour depends on, so its `// Given` reads as the precondition. Default arguments are Kotlin's
  Test Data Builder: no builder class.
- **Unique keys are a run's prefix and a counter; every other value is fixed.** The fixtures file
  takes a prefix once, as the JVM starts: Gradle's `org.gradle.test.worker` id and the start time
  in base 36, so neither a second run on the same database nor a fork beside this one repeats a key.
  An `AtomicInteger` numbers the keys within the run: `customer-w2lq3x9k-7@example.com`. The prefix
  only keeps keys apart; no assertion depends on its value, and no test orders by a key. Every
  other default is a fixed literal. No `UUID.randomUUID()` or `Random` per value, no clock in a
  value, no Instancio or kotlin-faker: values that change between runs kill a mutant on one run and
  miss it on the next, and the survivors file is a contract (skrymer-ai ADR 0010). A second
  module's fixtures that need keys move the prefix and counter to one `TestKeys.kt` in the test
  sources' root package. Property-based tests are a separate tool, with a fixed seed.
- **A named variant only once two tests need it.** An Object Mother is a domain-named function on
  the factory, `overdueInvoice() = invoice(dueOn = …)`, added when a second test needs that variant.
- **Service and API tests store rows through the repository port.** Inject the port and `save` the
  factory's objects. Never arrange through MockMvc or the service under test: a `POST` that sets up
  a `GET` test ties it to another endpoint's validation and status codes. A test of a
  create-then-read flow is the exception, since the flow is its behaviour.
- **A persistence adapter's own tests insert and read with jOOQ on the generated tables**:
  `dsl.insertInto(CUSTOMER_ORDER).set(CUSTOMER_ORDER.REFERENCE, …)` arranges a find's test, and
  `dsl.selectFrom(CUSTOMER_ORDER)` asserts a save's. Never through the adapter itself: a write and a
  read that share a bug, two columns swapped both ways, pass a round trip, and the mutant survives.
  The ban on SQL strings covers test helpers too. A table no class is generated for, such as a
  test's own or Flyway's history, is named once with `DSL.table(DSL.name("…"))` and typed fields.
- **No test is `@Transactional`: the work commits, as in production.** A test's transaction wraps
  the code in one outer transaction, so a missing `@Transactional` on a two-write method passes, and
  so do `REQUIRES_NEW` and after-commit listeners. It never reaches a server's thread
  (`RANDOM_PORT`), the e2e image or a second context. No `@Rollback`, `TestTransaction` or
  `@DirtiesContext` to reset data either. The test slices `@JooqTest`, `@JdbcTest` and
  `@DataJpaTest` are transactional and roll back by default, so a test on the database is a
  `@SpringBootTest`, or a slice with `@Transactional(propagation = Propagation.NOT_SUPPORTED)`.
  The one exception is the template's `MigrationTest`, a `@JdbcTest` that only applies and
  validates the migrations through Flyway and writes no rows of its own.
- **Isolation comes from keys, not cleanup.** Each test makes a fresh owner (a customer, user or
  tenant) or takes unique keys, and asserts on its own rows: "this customer's orders are exactly
  these", never "the table has 2 rows". Nothing deletes rows after a test. A Testcontainers
  database starts empty once per cached application context, but `build/test-data`, an IDE run and
  Gradle's parallel forks on one SQLite file share rows across runs and processes, which the keys'
  prefix keeps apart. A listing no owner scopes asserts its own rows are in it, not that it holds
  only them; a test whose behaviour is an empty table deletes those rows itself in its `// Given`,
  through jOOQ, and only on a database no other fork shares, such as a fork's own container.
- **Reference data the schema needs goes in a versioned migration**, which tests may rely on.
- **The dev seed and `@Sql` never back a test.** Tests run without the dev profile, and a shared SQL
  fixture is a Mystery Guest: the data a test depends on sits outside it.

## Running it and reading its health

Setup wrote the root's `Dockerfile` and the repo's compose files, `compose.yaml`,
`compose.override.yaml` and `compose.prod.yaml`, and the monitoring files under `monitoring/`. Run the app with them;
never write a second compose file or Dockerfile. They are the project's to edit.

- **Locally**, `docker compose up --build` at the repo's top runs the app and every dependency
  service its build names, merging the local override (ports on `127.0.0.1`, dev credentials).
  For a fast loop, `just <root>` (`./gradlew bootRun` under the dev profile) or the IDE run, which
  DevTools restarts whenever the classpath changes, so a rebuild shows the change: Spring Boot's Docker Compose support,
  pointed at those files by `src/main/resources/config/application.properties`, starts just the
  dependency services and connects the app to them (all the services of a compose file of the
  project's own, unless `spring.docker.compose.start.arguments` names them). A new dependency
  goes in the build first;
  `/core:setup --check` then names the service compose lacks.
- **In production**, `docker compose -f compose.yaml -f compose.prod.yaml up -d` on the host,
  with each `<NAME>_IMAGE` and secret in the environment or an `--env-file`. The pipeline that
  builds that image passes `--build-arg GIT_COMMIT=$(git rev-parse HEAD)`, so `/actuator/info`
  shows the running commit at `git.commit.id` (`unknown` otherwise). Compose stops while a
  secret is unset. Only the app's port is published: beside a frontend, the backend answers
  only through the frontend's `/api/` proxy.
- **When it is unhealthy**, `docker compose ps` shows each service's health, and
  `docker compose logs <service>` why. The app's health check reads its readiness probe,
  `/actuator/health/readiness`: on the management port, 8081, in compose, and on the app's own
  port under `bootRun`. Prometheus answers on `127.0.0.1:9090` locally, where *Status → Target
  health* (`/targets`) says whether it reaches the app. Grafana answers on `127.0.0.1:3000`, and its *JVM and HTTP*
  dashboard shows each app's request rate, server errors, p95 and p99 latency, heap, GC, threads
  and CPU. Judge latency against the targets the architecture ADR's *Quality attributes* record.
  In production nothing but the app's port is published: read health with
  `docker compose ps`, and reach the actuator or Prometheus through `docker compose exec` on the
  host.

## Spring Tools: config and versions only

Setup enables the Spring team's Spring Tools plugin for its config validation and Spring release
data (skrymer-ai ADR 0024). Its language server indexes Java sources only. On Kotlin, its beans,
endpoints, structure, quick-fix and review tools, and its own skills built on them, come back
empty, and empty never means there are none. Answer questions about the code from the code and
kotlin-lsp.

- **Validate the config you change.** After editing any `application*.properties` or
  `application*.yml`, run Spring Tools' `getProjectDiagnostics` and fix every `PROP_` or `YAML_`
  diagnostic in the files you changed: an unknown key (it suggests the right one), a value of the
  wrong type, a duplicate key. The build catches none of these.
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

- **An API change is not done until the document is regenerated and committed with it.** A new
  or changed endpoint, DTO or status: after the last edit to the code, run the whole `./gradlew
  test` (a `--tests` run skips the document's test), review what changed in `openapi.json`, and
  commit it with the controller. Run it even when Java or Docker looks missing, since the wrapper
  or a toolchain may supply them; only when the run itself fails, say the document still has to be
  regenerated. `just check` fails when the document isn't what the
  controllers describe, and warns while it is uncommitted; the sign-off and CI fail on both.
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
  at the TDD gate. Never JPA, Hibernate or Spring Data, and no SQL strings: not through `JdbcClient`
  or `JdbcTemplate`, and not through jOOQ's plain SQL (`DSL.table("product")`, `DSL.field("sku")`,
  `dsl.fetch("select …")`). An older adapter written with SQL strings is no precedent: new code
  uses the DSL.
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

## Database migrations

Flyway applies `src/main/resources/db/migration/V<version>__<description>.sql` at start, in
version order. Setup's starter `MigrationTest` runs them all against the real database in
`./gradlew build`, after the default branch's, so an edited applied migration fails there,
unless the test reports it skipped that check (no `origin/main`, other locations).

- **A migration on the default branch is applied: change the schema forward.** Add a new
  migration at the next version; never edit, rename or delete the applied one, nor reuse its
  version. Some database already ran it, so an edit changes its checksum and Flyway refuses to
  start, or leaves that database different from a fresh one. core's migration gate refuses a
  Write or Edit to it; it doesn't see the shell, so don't `rm`, `mv` or `sed` one either. A
  migration still only on the branch is yours to edit.
- **A migration that failed everywhere is the exception.** On PostgreSQL a failed migration's
  DDL rolls back and no database records it, so it is fixed in place: Flyway would rerun it
  before any later one. The gate refuses that edit, so ask the user to make it. On MySQL and
  MariaDB, whose DDL doesn't roll back, a migration that failed partway leaves its changes and a
  failed row in the history: undo the partial changes by hand, `flyway repair` to remove the
  row, then fix the migration.
- **Fix forward; there is no undo.** A bad migration is fixed by the next one. Flyway's undo
  is a Teams feature, and by Redgate's own account it can't bring back data a migration
  dropped, nor help a migration that half-applied; it points to backward compatibility and a
  tested backup instead ([Undo migrations](https://documentation.red-gate.com/fd/undo-migrations-273973334.html)).
- **Every migration is backward-compatible with the release that's running**, since old and
  new instances share one database during a deploy, and a rollback runs the old code on the new
  schema. No rename or drop in the release that stops using a column: the running release
  still reads it. A new column the running release doesn't write is nullable or has a default,
  or its inserts fail.
- **Split a breaking change across releases: expand, then contract**
  ([Parallel Change](https://martinfowler.com/bliki/ParallelChange.html)). Add the new shape
  beside the old, move the code to it and backfill, and drop the old only in a later release,
  once nothing reads it. A rename is a new column, a dual write and a backfill, then a drop.
- **A repeatable `R__` migration (a view, a function) is edited in place.** Flyway reruns it
  whenever its checksum changes. The edit stays compatible with the running release: a view
  keeps every column the old code selects.
- **Data a developer needs locally goes in the dev seed, never in a versioned migration**, which
  would put the sample rows in production. `src/main/resources/dev/db/migration/R__dev_seed.sql`
  runs only under the dev profile (`application-dev.properties` adds its location, and `just` and
  the local compose file run the app under it), after the versioned migrations, and again
  whenever it changes. So every statement in it is idempotent: each insert names a unique key its
  rows collide on (a natural key such as a SKU or an email, never a generated id) and skips the
  collision, with `INSERT … ON CONFLICT (sku) DO NOTHING` on PostgreSQL or
  `INSERT … ON DUPLICATE KEY UPDATE sku = sku` on MySQL and MariaDB (`INSERT IGNORE` would hide
  every other error too), or guards it with `WHERE NOT EXISTS`. Schema changes stay in `V<version>__`
  migrations ([Repeatable migrations](https://documentation.red-gate.com/fd/repeatable-migrations-273973335.html)).

## Gotchas

- **A test that the code chose a value over the database's default must start where the
  two differ.** Left alone, the database often lands on the same value by itself, and the
  test passes with the code deleted. Insert a row between a colliding pair, or take one id
  you never use first, so the default and the chosen value disagree.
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
  `desktop:desktop-dev` has the rest.
- **A test database that outlives the run is shared state.** An assertion on "the first"
  row depends on what ran before. Key it by table or name, and ablate a fix on a fresh
  build directory. No test is `@Transactional`, and each test's rows are unique to it
  (*Test data* above); run the suite twice on one database before committing it.
- **Pin the time zone in the test run** (`TZ=Etc/UTC ./gradlew build`) when any rule reads
  a calendar day. Otherwise the suite flakes in the window where the host's day and UTC's
  day disagree.
- **A green `./gradlew build` can be a cached one.** After a config or Spring-context
  change, re-run with `--rerun-tasks` before trusting it, because CI won't have the cache.
- **`src/test/resources/application.yml` shadows main entirely** in `@SpringBootTest`. It
  does not merge, so a new main-only key must be restated there or every context fails to
  load.
- **`SpringApplicationBuilder.properties(…)` sets default properties, which every config file
  outranks**, so `.properties("server.port=0")` loses to `application.properties`' port. A test's
  override goes in as an argument (`.run("--server.port=0")`) or a file the test classpath imports:
  an imported file outranks its importer, but not `config/` or profile-specific files.
- **A test reading a repo file through `java.io.File` is invisible to Gradle.** Without an
  `inputs.file` on the test task, editing only that file leaves `:test` UP-TO-DATE and the
  test silently never runs.
- **An edited applied migration is reverted, then fixed forward.** Its checksum changes and
  the next start refuses to run against an existing database. `flyway repair` is no remedy for
  the edit: it only makes Flyway accept it, while the databases that ran the old version keep
  that. A database that already ran the edited version is brought back to the original's schema
  by hand, then repaired to the restored checksum.
- **An owner-first composite index retires the single-column one.** Once `(owner_id, x)`
  exists, an index on `(x)` alone is write cost no scoped query reads. Drop it in a new
  migration in the same change, and confirm with the database's query plan.
- **Widening a constraint can mean rebuilding the table.** Ask whether everything that
  references the table can be rebuilt alongside it.
- **A rule that reads the client's day needs a test where the client's and server's days
  differ.** In MockMvc the two agree, so every other test passes whichever day the code
  resolved. Extending a rule to a sibling endpoint means porting each of the sibling's
  tests.
- **A refusal message is wire, and a spec snapshot cannot see it.** Retyping what a message
  interpolates changes its text: an enum renders `RECIPE`, a sealed class renders
  `Recipe(…)`. Before changing a type, grep for the messages that interpolate it and pin
  each one in its API test first. On a **new** endpoint, every refusal test asserts the
  message as well as the status.
- **An `ORDER BY` on a name a user typed sorts case-insensitively** (`lower(name)`). A
  test of "alphabetical" seeds a lowercase-initial name, or byte order passes it.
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
