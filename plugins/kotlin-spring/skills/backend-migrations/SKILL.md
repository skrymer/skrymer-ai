---
name: backend-migrations
description: The Flyway migration playbook for a Kotlin / Spring Boot backend. Use when adding, changing or fixing ANY database migration or schema change (a `V<version>__` or `R__` file, a column, index or constraint, a migration that failed or reached production), or when adding sample data to click around locally. Sets fix forward, backward compatibility and expand-then-contract, the failed-migration exception, repeatable migrations, the dev seed, and jOOQ's regeneration after a schema change.
---

# Backend migrations (Kotlin / Spring Boot, Flyway)

How a `kotlin-spring` stack root changes its database schema. Build it test-first under
**`core:tdd`**, at the persistence + migrations test layer (`@SpringBootTest` against the real
database, as `kotlin-spring:backend-testing` sets out), and run **`feature-sign-off`** with its
mutation gate before committing (*Exit* below). The code that reads the schema follows
**`kotlin-spring:backend-dev`**.

## Database migrations

Flyway applies `src/main/resources/db/migration/V<version>__<description>.sql` at start, in
version order. Setup's starter `MigrationTest` runs them all against the real database in
`./gradlew build`, after the default branch's, so an edited applied migration fails there,
unless the test reports it skipped that check (no `origin/main`, other locations). Setup's
`MigrationCompatibilityTest` runs beside it: it fails on a migration that breaks the running
release, a deleted migration, and a dev seed that can't run twice, each message saying what to do
instead. Fix the migration or the seed, never the test.

- **A migration on the default branch is applied: change the schema forward.** Add a new
  migration at the next version; never edit, rename or delete the applied one, nor reuse its
  version. Some database already ran it, so an edit changes its checksum and Flyway refuses to
  start, or leaves that database different from a fresh one. core's migration gate refuses a
  Write or Edit to it, and the tests a change made any other way. A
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
  schema. No rename or drop in the release that stops using a column. A new column is nullable or
  has a default, and one becomes required only once the running release always writes it.
- **Split a breaking change across releases: expand, then contract**
  ([Parallel Change](https://martinfowler.com/bliki/ParallelChange.html)). Add the new shape
  beside the old, move the code to it and backfill, and drop the old only in a later release,
  once nothing reads it. A rename is a new column, a dual write and a backfill, then a drop.
  The drop says which release stopped using it, `-- contract: 1.4 stopped reading note`, and the
  test lets it through. Write that only when the release is out: ask the user if you can't tell.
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
  `INSERT … ON DUPLICATE KEY UPDATE sku = sku` on MySQL and MariaDB, or guards it with
  `WHERE NOT EXISTS`. Schema changes stay in `V<version>__` migrations ([Repeatable migrations](https://documentation.red-gate.com/fd/repeatable-migrations-273973335.html)).

<!-- copied from kotlin-spring:backend-dev -->
- **A schema change is a migration, then regeneration, committed together.** Add the `V<next>__`
  migration, run `./gradlew generateJooqClasses`, and commit what changes in `src/generated/jooq`
  with the migration. `just check` fails when the classes aren't what the migrations generate, and
  warns about generated classes not yet committed; the sign-off and CI fail on those too. Never
  write or edit a file under `src/generated/jooq` by hand. Where Docker can't run, write against
  the field jOOQ will generate, `PRODUCT.DISCONTINUED` for a `discontinued` column, never a
  string, and say the classes still have to be regenerated and committed.
<!-- end copied -->
<!-- copied from kotlin-spring:backend-testing -->
- **Reference data the schema needs goes in a versioned migration**, which tests may rely on.
<!-- end copied -->

## Gotchas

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

## Config and exit

The dev seed's profile file is config like any other. These are `kotlin-spring:backend-dev`'s
config and exit rules, copied whole.

<!-- copied from kotlin-spring:backend-dev -->
- **Validate the config you change.** After editing any `application*.properties` or
  `application*.yml`, run Spring Tools' `getProjectDiagnostics` and fix every `PROP_` or `YAML_`
  diagnostic in the files you changed: an unknown key (it suggests the right one), a value of the
  wrong type, a duplicate key. The build catches none of these.
- **When its tools aren't in the session,** because the plugin isn't installed or its language
  server hasn't started, say so in the hand-back, never count the config as validated, and name
  the install: `claude plugin install spring-tools@spring-tools-marketplace --scope project`.
  Then carry on to the sign-off: the gap is reported, not a blocker.

## Exit

When the change works and is tested, and the config it touched validates (or you've said Spring Tools wasn't there to validate it), run **`feature-sign-off`** before committing. Its
mutation gate is **`core:mutation-test`**, which scopes pitest to the classes the change touched,
and every survivor gets a verdict. pitest's build contract and blind spots are in
[references/pitest.md](../backend-dev/references/pitest.md).
<!-- end copied -->
