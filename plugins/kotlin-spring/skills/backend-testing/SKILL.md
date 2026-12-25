---
name: backend-testing
description: The test playbook for a Kotlin / Spring Boot backend. Use when writing, fixing or deciding how to write ANY backend test (a domain, service, persistence, API or e2e test, a fixtures file, its test data or a flaky test), or when asking how a backend test should set up, isolate or roll back its rows. Sets the five test layers, the test-data rules (factories, owned rows, real commits, isolation by keys) and the test gotchas, and routes to `core:tdd`.
---

# Backend testing (Kotlin / Spring Boot)

How a `kotlin-spring` stack root's tests are written: build test-first under **`core:tdd`**, one
test at a time, RED first, and run **`feature-sign-off`** with its mutation gate before
committing (*Exit* below). The code under test follows **`kotlin-spring:backend-dev`**, whose
rules that also govern tests are copied at the end.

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

- **Each test marks its parts**, a line each, saying what the section does: `// Given a customer with
  two orders`, `// When she lists them`, `// Then the newest comes first`. Never a bare marker or
  `// When / Then` (`CodeRulesTest` refuses both, a test that asserts nothing, and a sleep: wait with
  Awaitility).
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
  other default is a fixed literal, never random (`CodeRulesTest` refuses it) or the clock's: values
  that change between runs kill a mutant on one run and miss it on the next, and the survivors file
  is a contract (skrymer-ai ADR 0010). A second
  module's fixtures that need keys move the prefix and counter to one `TestKeys.kt` in the test
  sources' root package. A rule over many inputs also gets
  [a random test](#a-random-test-for-a-rule-over-many-inputs).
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
  (`RANDOM_PORT`), the e2e image or a second context. A test on the database is a `@SpringBootTest`,
  or a slice with `@Transactional(propagation = Propagation.NOT_SUPPORTED)`, as slices roll back by
  default. `CodeRulesTest` holds this, and refuses `@Rollback`, `TestTransaction`, `@DirtiesContext`
  and `@Sql`; the migrations' own tests, which only run Flyway, are left out of it.
- **Isolation comes from keys, not cleanup.** Each test makes a fresh owner (a customer, user or
  tenant) or takes unique keys, and asserts on its own rows: "this customer's orders are exactly
  these", never "the table has 2 rows". Nothing deletes rows after a test. A Testcontainers
  database starts empty once per cached application context, but `build/test-data`, an IDE run and
  Gradle's parallel forks on one SQLite file share rows across runs and processes, which the keys'
  prefix keeps apart. A listing no owner scopes asserts its own rows are in it, not that it holds
  only them; a test whose behaviour is an empty table deletes those rows itself in its `// Given`,
  through jOOQ, and only on a database no other fork shares, such as a fork's own container.
- **Reference data the schema needs goes in a versioned migration**, which tests may rely on.
- **The dev seed never backs a test**, nor does a shared SQL script: tests run without the dev
  profile, and either is a Mystery Guest, data the test depends on that sits outside it.

### A random test for a rule over many inputs

A rule with more kinds of input than its examples can cover, such as a calculation over a list, a parser
or a merge of two sets, gets one random test beside its examples, red first like any other. A form, a lookup, or a rule
with a handful of cases doesn't: its examples cover it.

- **It holds what must always be true**, taken from the acceptance criteria: the shares add up to the
  total. Never the rule's own steps written again, which agree with it when both are wrong.
- **It makes the ways the data may differ**, as the criteria and the domain name them: a zero, equal
  rows, one row alone, a row out of order. A case found later is added to what it makes, and as an example of its own.
- **The seed and the number of cases are fixed**, and the number is small enough for the mutation sweep, which runs the suite once a mutant:
  200 of a pure rule. It is a loop in an ordinary test, with no library, and its failure message holds the input.

```kotlin
@Test
fun `the shares of any total add up to it, each within a cent of its exact part`() {
    val random = Random(42)
    repeat(200) {
        // Given a total and one to six weights, some of them zero or equal
        val total = random.nextInt(0, 100_000)
        val weights = List(random.nextInt(1, 7)) { random.nextInt(0, 5) }.let { if (it.sum() == 0) listOf(1) else it }

        // When it is split by them
        val shares = split(total, weights)

        // Then no cent is lost or made, and no share is a cent or more off
        assertEquals(total, shares.sum(), "split($total, $weights) = $shares")
        shares.zip(weights).forEach { (share, weight) ->
            assertTrue(abs(share - total.toDouble() * weight / weights.sum()) < 1, "split($total, $weights) = $shares")
        }
    }
}
```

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
<!-- copied from kotlin-spring:backend-dev -->
- **A green `./gradlew build` can be a cached one.** After a config or Spring-context
  change, re-run with `--rerun-tasks` before trusting it, because CI won't have the cache.
- **`src/test/resources/application.yml` shadows main entirely** in `@SpringBootTest`. It
  does not merge, so a new main-only key must be restated there or every context fails to
  load.
<!-- end copied -->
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
<!-- copied from kotlin-spring:backend-dev -->
- **A desktop app's backend guards every request** (a `localapi` package, skrymer-ai ADR 0034).
  Its MockMvc tests send each request `.with(localCaller())`, which gives the loopback Host and the
  tests' token; a test answered `421` or `401` lacks it. Never make one pass by loosening the guards
  (`permitAll`, a profile that drops them, `@WithMockUser`, a mocked filter). Its database is SQLite
  or an embedded PostgreSQL (ADR 0037): a `postgresqlBinaries` task in `build.gradle.kts` and a
  `database` package mean the latter, which the app starts itself as a child process from the
  binaries it ships; never start it with `pg_ctl` or point it at a server of the machine's, and
  never give its tests Testcontainers, Docker or H2: they and jOOQ's codegen run on the shipped
  binaries, which the Gradle test task downloads and names in `APP_POSTGRES_BINARIES`, each context
  on a cluster under `build/test-data`. Its SQL is PostgreSQL's (jOOQ's `POSTGRES` dialect). When it
  serves MCP (ADR 0036, chosen in the wizard: `spring-ai-starter-mcp-server-webmvc` in the build),
  its tools are inbound adapters beside the controllers, `@McpTool` methods calling the controller's
  service, tested through `localMcpClient`; never over stdio, and its endpoint takes the API key
  alone.
<!-- end copied -->
- **A desktop backend's other rules are `desktop:desktop-data`'s:** its backups, a cluster's
  upgrade and `pg_dump`. The rest of its local API's and MCP's are `desktop:desktop-local-api`'s.

## Rules the main-code playbook shares with tests

These are `kotlin-spring:backend-dev`'s rules that also govern a test file, copied whole, so
"the reference" in them is backend-dev's: [openapi.md](../backend-dev/references/openapi.md)
for the OpenAPI block, [jooq.md](../backend-dev/references/jooq.md) for codegen.

<!-- copied from kotlin-spring:backend-dev -->
- **The architecture test enforces the layout.** Setup writes the chosen variant's starter
  Konsist test into the test tree as `src/test/kotlin/ArchitectureTest.kt`, and `./gradlew build`
  runs it. Each failure says what is forbidden and what to do instead. Fix it in the code, or
  amend the architecture ADR and the test together. Never weaken a rule, narrow its scope or
  delete it to make a change pass. `CodeRulesTest.kt` beside it holds the coding rules the same way:
  its `older` lists name files that broke a rule the day it was added, and only shrink.
- **Query through the generated classes.** `PRODUCT` from `<app package>.jooq.tables.references`,
  its fields (`PRODUCT.SKU`) and its `ProductRecord`, so a wrong column or type is a compile error
  at the TDD gate. `CodeRulesTest` refuses JPA, Hibernate, Spring Data, `JdbcClient`,
  `JdbcTemplate` and SQL in a string, `DSL.table("product")` included. An older adapter written with SQL strings is no
  precedent: new code uses the DSL.
- **Validate the config you change.** After editing any `application*.properties` or
  `application*.yml`, run Spring Tools' `getProjectDiagnostics` and fix every `PROP_` or `YAML_`
  diagnostic in the files you changed: an unknown key (it suggests the right one), a value of the
  wrong type, a duplicate key. The build catches none of these.
- **When its tools aren't in the session,** because the plugin isn't installed or its language
  server hasn't started, say so in the hand-back, never count the config as validated, and name
  the install: `claude plugin install spring-tools@spring-tools-marketplace --scope project`.
  Then carry on to the sign-off: the gap is reported, not a blocker.
- **An API change is not done until the document is regenerated and committed with it.** After the
  last edit to the code, run the whole `./gradlew test` (a `--tests` run skips the document's test)
  and commit `openapi.json` with the controller. Run it even when Java or Docker looks missing, since
  the wrapper or a toolchain may supply them; only when the run itself fails, say the document still
  has to be regenerated.
- **A build without it gets it first.** A REST backend lacking springdoc or the test writing
  the document adds the block from the reference before the endpoint; `/core:setup --check`
  names it too.
<!-- end copied -->

<!-- copied from kotlin-spring:backend-dev -->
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
[references/pitest.md](../backend-dev/references/pitest.md).
<!-- end copied -->
