---
name: backend-testing
description: The test playbook for a Kotlin / Spring Boot backend. Use when writing, fixing or deciding how to write ANY backend test (a domain, service, persistence, API or e2e test, a fixtures file, its test data or a flaky test), or when asking how a backend test should set up, isolate or roll back its rows. Sets the five test layers, the test-data rules (factories, owned rows, real commits, isolation by keys) and the test gotchas, and routes to `core:tdd`.
---

# Backend testing (Kotlin / Spring Boot)

How a `kotlin-spring` stack root's tests are written, test-first under **`core:tdd`**. The code
under test follows **`kotlin-spring:backend-dev`**, which also holds the Detekt refactor moves
and the hand-off to `feature-sign-off`.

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

## Gotchas

- **A test that the code chose a value over the database's default must start where the
  two differ.** Left alone, the database often lands on the same value by itself, and the
  test passes with the code deleted. Insert a row between a colliding pair, or take one id
  you never use first, so the default and the chosen value disagree.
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
- **A desktop app's backend guards every request** (a `localapi` package, skrymer-ai ADR 0034).
  Its MockMvc tests send each request `.with(localCaller())`, which gives the loopback Host and the
  tests' token; a test answered `421` or `401` lacks it. Never make one pass by loosening the guards
  (`permitAll`, a profile that drops them, `@WithMockUser`, a mocked filter). On an embedded
  PostgreSQL (a `postgresqlBinaries` task in `build.gradle.kts` and a `database` package), never
  give its tests Testcontainers, Docker or H2: they and jOOQ's codegen run on the shipped binaries,
  which the Gradle test task downloads and names in `APP_POSTGRES_BINARIES`, each context on a
  cluster under `build/test-data`. `kotlin-spring:backend-dev` has the rest of a desktop backend's rules.
