# jOOQ: the build and the queries

The wizard gives every `kotlin-spring` backend jOOQ, with Kotlin classes generated from the Flyway
migrations, so the migrations stay the one source of the schema (skrymer-ai ADR 0030). The
generated classes are committed under `src/generated/jooq`, so compiling never needs Docker. This
page covers the build that generates them, for a project set up by hand, and how the code uses them.

## The build

A root on Flyway without codegen gets setup's step by hand pointing here. The block below is what
the wizard writes for an app in `com.acme.shop` on PostgreSQL. Put the plugin and the dependencies
in the build's own `plugins` and `dependencies` blocks. The block is Kotlin DSL: a Groovy
`build.gradle` translates it.

```kotlin
plugins {
	id("dev.monosoul.jooq-docker") version "9.0.13"
}

dependencies {
	implementation("org.springframework.boot:spring-boot-starter-jooq")
	jooqCodegen("org.jooq:jooq-codegen")
	jooqCodegen("org.flywaydb:flyway-database-postgresql")
	jooqCodegen("org.postgresql:postgresql")
}

// jOOQ's Kotlin is generated from the versioned migrations, which Flyway applies to a throwaway PostgreSQL
// container of the image compose runs, into src/generated/jooq, which is committed: run generateJooqClasses after
// a migration and commit what changes. The check and CI regenerate it and fail on a difference (skrymer-ai ADR 0030).
val jooqSources = layout.projectDirectory.dir("src/generated/jooq")

jooq {
	withContainer {
		image {
			name = "postgres:18"
		}
	}
}

tasks.generateJooqClasses {
	schemas.set(listOf("public"))
	// Its tables are generated in the default schema, so the SQL names none, and runs on whatever database the app connects to.
	outputSchemaToDefault.add("public")
	basePackageName.set("com.acme.shop.jooq")
	migrationLocations.setFromFilesystem("src/main/resources/db/migration")
	outputDirectory.set(jooqSources)
	// No source set takes the output, so compiling, as in the image's docker build, never runs the task or needs Docker.
	targetSourceSet.set("none")
	usingJavaConfig {
		withName("org.jooq.codegen.KotlinGenerator")
		generate.withKotlinNotNullRecordAttributes(true)
	}
	// jOOQ stamps each class with a hash of its whole configuration, which holds the codegen database's URL and
	// this machine's paths: each run drops it, so the classes change only with the migrations (skrymer-ai ADR 0030).
	val generated = jooqSources.asFile
	doLast {
		val hash = Regex(""",\n[ \t]*"configuration hash:[^"]*"(?=[,\n])""")
		generated.walk().filter { it.isFile && it.extension == "kt" }.forEach { file ->
			val text = file.readText()
			val stable = text.replace(hash, "")
			// A layout the pattern misses would bring the hash back silently, so it fails here instead.
			if ("\"configuration hash:" in stable) throw GradleException("jOOQ's configuration hash is still in $file")
			if (stable != text) file.writeText(stable)
		}
	}
}

kotlin {
	sourceSets.main {
		kotlin.srcDir(jooqSources)
	}
}

// detekt checks the code written by hand: every detekt task leaves the generated directory out.
tasks.matching { it.name.startsWith("detekt") }.withType<SourceTask>().configureEach {
	exclude { it.file.startsWith(jooqSources.asFile) }
}
```

- **`generateJooqClasses`** runs the migrations in `src/main/resources/db/migration` with Flyway
  on a throwaway container of the image compose pins. It then generates jOOQ's Kotlin from that
  database into `src/generated/jooq`, deleting what was there first. It never reads the dev seed
  in `dev/db/migration`. It needs Docker, except on SQLite (below), and nothing else runs it: no
  source set takes its output, so `compileKotlin`, `build` and the image's `docker build` compile
  the committed classes without Docker.
- **The Kotlin generator** types a record's property non-null for a NOT NULL column
  (`ProductRecord.sku: String`). A nullable column stays nullable (`note: String?`), and so does a
  column with a default or an identity (`id: Long?`), which is null until the insert writes it
  ([jOOQ manual: KotlinGenerator](https://www.jooq.org/doc/latest/manual/code-generation/kotlingenerator/)).
  A `LEFT JOIN` or `UNION` can still yield null from a NOT NULL column, so select those into
  nullable values, not into the table's record. A column's field, `PRODUCT.SKU`, is a
  `TableField<ProductRecord, String?>` either way, as jOOQ's Kotlin generator always types fields.
- **The versions are Spring Boot's.** The `jooqCodegen` lines carry no version, so the dependency
  management plugin gives codegen the jOOQ and Flyway the app runs, and the plugin loads them over
  its own. Generated code must match the runtime jOOQ.
- **On MySQL or MariaDB** the image is `mysql:8.4` or `mariadb:11.8`, the codegen dependencies are
  `flyway-mysql` and `com.mysql:mysql-connector-j` or `org.mariadb.jdbc:mariadb-java-client`, and
  the container names its database and connection: `envVars` setting the root password and
  `MYSQL_DATABASE` (or `MARIADB_DATABASE`) to `app`, a `db { }` block with `username = "root"`,
  that password, `name = "app"`, `port = 3306` and `jdbc { schema = "jdbc:mysql"` (or
  `"jdbc:mariadb"`) and its `driverClassName`, and `schemas` and `outputSchemaToDefault` naming
  `app` instead of `public`. `/core:setup` names the image for the root's database.
- **Each run drops jOOQ's configuration hash.** jOOQ stamps every class with an MD5 of its whole
  configuration, which holds the codegen database's URL (a container's random port, a free port, a
  file's absolute path) and the output's absolute path, so the classes would change on every run
  and every machine. The task's `doLast` removes that line, so they change only with the migrations. The
  hash stays on, since jOOQ records the schema version only beside it.
- **The check and CI keep the commit honest.** In a root that generates jOOQ, the pack's check,
  which `just check` and the sign-off run, starts by regenerating: it fails when that changed,
  added or deleted a file under `src/generated/jooq`, compared with what was there before, so
  classes regenerated but not yet committed pass `just check`, with a warning listing them to
  commit. The sign-off fails on them, since it signs off what CI will see. CI's job regenerates
  first and fails when `src/generated/jooq` differs from the commit, a new file included, then
  runs the check. `/core:setup --check` flags
  it too, without Docker: jOOQ stamps each generated class with the schema version it was
  generated at, and check reports one behind the newest migration.
- **On SQLite** no container runs: the database is a file. The block below is what the wizard
  writes for SQLite. The plugin's `withoutContainer` connects to a throwaway file under `build/`,
  which each run empties first, and Flyway's SQLite support comes from `flyway-core`. jOOQ reads
  SQLite as having no schemas, so the block clears the ones it would be given, and sets no
  `outputSchemaToDefault`. The task, the output and the checks are the same as on any other
  database, and nothing in it needs Docker.

```kotlin
plugins {
	id("dev.monosoul.jooq-docker") version "9.0.13"
}

dependencies {
	implementation("org.springframework.boot:spring-boot-starter-jooq")
	jooqCodegen("org.jooq:jooq-codegen")
	jooqCodegen("org.flywaydb:flyway-core")
	jooqCodegen("org.xerial:sqlite-jdbc")
}

// jOOQ's Kotlin is generated from the versioned migrations, which Flyway applies to a throwaway SQLite
// file under build/, with no container, into src/generated/jooq, which is committed: run generateJooqClasses after
// a migration and commit what changes. The check and CI regenerate it and fail on a difference (skrymer-ai ADR 0030).
val jooqSources = layout.projectDirectory.dir("src/generated/jooq")
val codegenDatabase = layout.buildDirectory.file("jooq/codegen.db")

jooq {
	// SQLite is a file the driver opens: the URL is jdbc:sqlite: and the file's absolute path, with no host.
	withoutContainer {
		db {
			host = null
			name = codegenDatabase.get().asFile.absolutePath
			jdbc {
				schema = "jdbc:sqlite"
				driverClassName = "org.sqlite.JDBC"
			}
		}
	}
}

tasks.generateJooqClasses {
	// Flyway migrates SQLite's main schema; jOOQ reads SQLite as having no schemas, so it is given none below.
	schemas.set(listOf("main"))
	basePackageName.set("com.acme.shop.jooq")
	migrationLocations.setFromFilesystem("src/main/resources/db/migration")
	outputDirectory.set(jooqSources)
	// No source set takes the output, so compiling never runs the task.
	targetSourceSet.set("none")
	usingJavaConfig {
		withName("org.jooq.codegen.KotlinGenerator")
		generate.withKotlinNotNullRecordAttributes(true)
		database.schemata.clear()
	}
	// Each run migrates an empty file; the driver creates a missing file, but not its folder.
	val codegenFile = codegenDatabase.get().asFile
	doFirst {
		codegenFile.delete()
		codegenFile.parentFile.mkdirs()
	}
	// jOOQ stamps each class with a hash of its whole configuration, which holds the codegen database's URL and
	// this machine's paths: each run drops it, so the classes change only with the migrations (skrymer-ai ADR 0030).
	val generated = jooqSources.asFile
	doLast {
		val hash = Regex(""",\n[ \t]*"configuration hash:[^"]*"(?=[,\n])""")
		generated.walk().filter { it.isFile && it.extension == "kt" }.forEach { file ->
			val text = file.readText()
			val stable = text.replace(hash, "")
			// A layout the pattern misses would bring the hash back silently, so it fails here instead.
			if ("\"configuration hash:" in stable) throw GradleException("jOOQ's configuration hash is still in $file")
			if (stable != text) file.writeText(stable)
		}
	}
}

kotlin {
	sourceSets.main {
		kotlin.srcDir(jooqSources)
	}
}

// detekt checks the code written by hand: every detekt task leaves the generated directory out.
tasks.matching { it.name.startsWith("detekt") }.withType<SourceTask>().configureEach {
	exclude { it.file.startsWith(jooqSources.asFile) }
}
```

- **On a desktop app's embedded PostgreSQL** (skrymer-ai ADR 0037) no container runs either: a
  Gradle build service starts a throwaway cluster of the binaries the app ships under
  `build/jooq/postgresql`, trusting its connections, on a free loopback port, and the plugin's
  `withoutContainer` connects to it as PostgreSQL's default `postgres` user and database; Flyway
  migrates it with `flyway-database-postgresql`, jOOQ reads its `public` schema with the
  `POSTGRES` dialect, and the build stops it when it ends. The wizard writes the block, with the
  `postgresqlBinaries` task it runs on, in `build.gradle.kts`; never swap it for `withContainer`,
  which would make Docker a desktop app's requirement.

## Generated code stays out of the checks

The generated Kotlin sits under `src` and compiles with main, so each check leaves out its
directory or its package:

- **detekt**: the last block above excludes `src/generated/jooq` from every detekt task. It matches
  the tasks by name, so it holds with any detekt version.
- **Konsist**: the starter architecture test slices `/src/generated/` out of
  `Konsist.scopeFromProduction()`, so no naming or layer rule judges generated code. The domain
  rule refuses any import with a `jooq` package segment, so `org.jooq` and the app's generated
  `<app package>.jooq` are both kept out of the domain. In `layered`, web is kept off them too.
- **pitest**: `--excludedClasses` names `<app package>.jooq.*` ([pitest.md](pitest.md)). The
  mutation sweep scopes `src/main/kotlin` only.
- **The TDD gate, the duplication gate and the mutation sweep**: the pack's `tdd.ignore` names
  `src/generated/jooq/**`, so generated classes need no test and never count as duplicated code.
- **Coverage**, if the project adds JaCoCo or Kover, excludes the generated package
  (`com.acme.shop.jooq.**`) from its reports and thresholds.

## Writing the queries

- **Every query uses the generated DSL**: the table `PRODUCT` from
  `<app package>.jooq.tables.references`, its columns `PRODUCT.SKU`, and its `ProductRecord`. A
  renamed column or a wrong type is then a compile error at the TDD gate, not a failure at runtime.
- **No JPA, Hibernate or Spring Data repositories, and no SQL strings**: not through
  `JdbcClient` or `JdbcTemplate`, and not through jOOQ's own plain SQL, `DSL.field("sku")`,
  `DSL.table("product")` or `dsl.fetch("select …")`. A query needing SQL the DSL lacks uses a
  template whose every column and table is a `{0}` placeholder bound to a generated field, such as
  `DSL.condition("{0} @> {1}", PRODUCT.TAGS, tags)`, never a name spelled in the string.
- **Inject the `DSLContext`** Spring Boot's jOOQ starter configures on the app's data source and
  transactions; `@Transactional` covers it as it covers any JDBC call.
- **A record never leaves the persistence adapter.** Map each `ProductRecord` to the domain type
  there, and take domain types in. In `domain-modules` and `event-driven`, `domain` imports no
  jOOQ type, `org.jooq` or generated, and the architecture test enforces it; the adapter
  implements the repository interface the service or the domain declares.

```kotlin
import com.acme.shop.jooq.tables.records.ProductRecord
import com.acme.shop.jooq.tables.references.PRODUCT

@Repository
class ProductPersistence(private val dsl: DSLContext) : Products {
    override fun bySku(sku: Sku): Product? =
        dsl.selectFrom(PRODUCT).where(PRODUCT.SKU.eq(sku.value)).fetchOne()?.toProduct()

    private fun ProductRecord.toProduct() = Product(Sku(sku), name)
}
```

- **On SQLite the app holds one connection** (skrymer-ai ADR 0030), so code that asks for a second
  while it holds the first waits five seconds for it and fails with "Connection is not available":
  `Propagation.REQUIRES_NEW`, a synchronous `AFTER_COMMIT` listener opening a transaction of its
  own (the caller's connection is released only after its listeners run), or a `@Transactional`
  `RANDOM_PORT` test whose request runs on the server's thread. Do the work in the caller's
  transaction, hand follow-up work to an asynchronous listener (`@Async` on the
  `@TransactionalEventListener`), which takes the connection once the caller has released it. No
  test is `@Transactional` anyway: its rows are unique to it and commit (backend-testing's *Test data*).

## A figure over many rows

A sum, a count or a report is computed by the query, which returns one row for each group. Loading the
rows to add them up in Kotlin passes every test, since a test has a handful of them, and gets slower
with every month of real data. The adapter maps each group to a domain type:

```kotlin
override fun salesByMonth(from: LocalDate, through: LocalDate): Map<YearMonth, MonthlySales> {
    val year = DSL.year(ORDER_LINE.SOLD_ON)
    val month = DSL.month(ORDER_LINE.SOLD_ON)
    val sold = DSL.sum(ORDER_LINE.AMOUNT_CENTS).filterWhere(ORDER_LINE.AMOUNT_CENTS.gt(0L))
    val refunded = DSL.sum(ORDER_LINE.AMOUNT_CENTS.neg()).filterWhere(ORDER_LINE.AMOUNT_CENTS.lt(0L))
    return dsl.select(year, month, sold, refunded)
        .from(ORDER_LINE)
        .where(ORDER_LINE.SOLD_ON.between(from, through))
        .and(ORDER_LINE.KIND.notIn(OrderLine.KINDS_THAT_ARE_NO_SALE))
        .groupBy(year, month)
        .fetch()
        .associate { (y, m, plus, minus) -> YearMonth.of(y!!, m!!) to MonthlySales(plus?.toLong() ?: 0, minus?.toLong() ?: 0) }
}
```

- **A group with no rows isn't in the answer.** The caller asks for each month it shows and takes zero
  for one that is missing, and a test has such a month.
- **A small rule goes into the query with the domain's own constant,** as `KINDS_THAT_ARE_NO_SALE`
  does, so the list lives once. The domain's test and the adapter's run the same cases. Where the
  column may be null, or a join may find no row, one of those cases is such a row: `NOT IN` and an
  inner join both drop it. A rule too large to read in a query stays in the domain, and the query
  then selects only the columns it needs.

## After a migration

Add the migration, run `./gradlew generateJooqClasses`, and commit what changes in
`src/generated/jooq` with the migration and the code that uses it. Never write or edit a file
under `src/generated/jooq` by hand: the next run deletes it, and the check and CI fail on the difference.
Where Docker can't run, the classes can't be regenerated, except on SQLite and embedded PostgreSQL, which need none. Write the migration and the code against
the field jOOQ will generate (the column in upper snake case on its table, `PRODUCT.DISCONTINUED`),
and say that `generateJooqClasses` still has to run and its output be committed.
