/*
 * Holds the migrations to three rules MigrationTest can't, on {{target}}:
 *
 * - The release that is running keeps working on the new schema: no table or column it uses is
 *   dropped or renamed, and none becomes required. The migrations this branch
 *   started from are applied first, then the branch's own, one at a time, and the schemas compared.
 * - A migration on the default branch is never deleted. Flyway reads the newest one's absence as an
 *   older release running on a newer schema, and says nothing.
 * - The dev seed can run again over its own rows, as Flyway runs it each time the file changes.
 *
 * The first two compare with the commit the branch started from, so they are skipped, saying why,
 * without origin/HEAD or origin/main, in a shallow clone, or with migrations this test can't read there.
 *
 * /core:setup writes this test when the root has none, and never rewrites it. Fix a failure in the
 * migrations or the seed; never by weakening the test.
 */
import java.nio.file.Files
import java.nio.file.Path
import java.sql.DatabaseMetaData
import java.sql.ResultSet
import org.assertj.core.api.Assertions.assertThat
import org.flywaydb.core.Flyway
import org.flywaydb.core.api.FlywayException
import org.flywaydb.core.api.MigrationInfo
import org.flywaydb.core.api.MigrationVersion
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.fail
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor
import org.springframework.boot.context.properties.bind.Bindable
import org.springframework.boot.context.properties.bind.Binder
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationStrategy
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase
import org.springframework.boot.jdbc.test.autoconfigure.JdbcTest
import org.springframework.boot.SpringBootConfiguration
import org.springframework.core.env.StandardEnvironment
import org.springframework.core.io.DefaultResourceLoader
import org.springframework.transaction.annotation.Propagation
import org.springframework.transaction.annotation.Transactional
{{imports}}

@JdbcTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class MigrationCompatibilityTest {
    @Autowired
    lateinit var flyway: Flyway

    @Test
    fun `no migration of the default branch is deleted`() {
        // When this branch's migrations are compared with the default branch's
        assumeTrue(skipped == null, skipped)

        // Then each of the default branch's is still there
        assertThat(deleted).withFailMessage { "$DELETED ${deleted.joinToString()}" }.isEmpty()
    }

    @Test
    fun `the release that is running keeps working on the new schema`() {
        // When the schema this branch's migrations leave is compared with the default branch's
        assumeTrue(skipped == null, skipped)

        // Then nothing the running release reads or writes is gone or newly required
        assertThat(breaches).withFailMessage { "$BREAKING\n${breaches.joinToString("\n") { "- $it" }}" }.isEmpty()
    }

    @Test
    fun `the dev seed runs again without an error, a new row or a schema change`() {
        // Given the repeatable dev seeds, none ignoring a conflict or changing the schema
        val seeds = sqlFiles(Path.of(SEEDS)).filter { it.fileName.toString().startsWith("R__") }
        assumeTrue(seeds.isNotEmpty(), "no R__ seed in $SEEDS")
        val ignoring = seeds.filter { INSERT_IGNORE.containsMatchIn(withoutComments(Files.readString(it))) }
        assertThat(ignoring).withFailMessage { "$IGNORING ${ignoring.joinToString()}" }.isEmpty()
        val changing = seeds.filter { DDL.containsMatchIn(withoutComments(Files.readString(it))) }
        assertThat(changing).withFailMessage { "$SEED_CHANGES_SCHEMA In: ${changing.joinToString()}" }.isEmpty()

        val locations = flyway.configuration.locations.map { it.toString() } + "classpath:dev/db/migration"
        val seeding = Flyway.configure().configuration(flyway.configuration)
            .locations(*locations.toTypedArray()).placeholders(devPlaceholders()).load()
        val unseeded = schema(flyway)

        // When they run once, and then again
        seeding.migrate()
        assertThat(schema(flyway)).withFailMessage(SEED_CHANGES_SCHEMA).isEqualTo(unseeded)

        val once = rowCounts()
        forget(seeds.map { Path.of(SEEDS).relativize(it).toString() })
        try {
            seeding.migrate()
        } catch (refused: FlywayException) {
            fail("$SEED_REPEATS It failed: ${refused.message}", refused)
        }

        // Then the second run added no row
        val grown = rowCounts().filter { (table, rows) -> rows != once[table] }.keys
        assertThat(grown)
            .withFailMessage { "$SEED_REPEATS It changed the number of rows in: ${grown.joinToString()}" }
            .isEmpty()
    }

    /** The placeholders the app fills a migration with under the dev profile, which alone runs the seed. */
    private fun devPlaceholders(): Map<String, String> {
        val dev = StandardEnvironment()
        ConfigDataEnvironmentPostProcessor.applyTo(dev, DefaultResourceLoader(), null, "dev")
        return Binder.get(dev)
            .bind("spring.flyway.placeholders", Bindable.mapOf(String::class.java, String::class.java))
            .orElseGet { emptyMap() }
    }

    /** Each table's number of rows, Flyway's history aside. */
    private fun rowCounts(): Map<Table, Long> =
        flyway.configuration.dataSource.connection.use { connection ->
            val quote = connection.metaData.identifierQuoteString
            schema(flyway).keys.associate { table ->
                val name = table.path.joinToString(".") { "$quote$it$quote" }
                table to connection.createStatement().use { statement ->
                    statement.executeQuery("SELECT count(*) FROM $name").use { it.next(); it.getLong(1) }
                }
            }
        }

    /** Takes the [scripts] out of Flyway's history, so it runs them again, as it does once they change. */
    private fun forget(scripts: List<String>) {
        flyway.configuration.dataSource.connection.use { connection ->
            val quote = connection.metaData.identifierQuoteString
            val schema = flyway.configuration.run { defaultSchema ?: schemas.firstOrNull() }
            val history = listOfNotNull(schema, flyway.configuration.table).joinToString(".") { "$quote$it$quote" }
            connection.prepareStatement("DELETE FROM $history WHERE ${quote}script$quote = ?").use { statement ->
                for (script in scripts) {
                    statement.setString(1, script)
                    check(statement.executeUpdate() > 0) { "Flyway's history has no $script, so it can't run again" }
                }
            }
            if (!connection.autoCommit) connection.commit()
        }
    }

    @SpringBootConfiguration(proxyBeanMethods = false)
    class Database {
{{connection}}

        @Bean
        fun fromTheBranchPoint() = FlywayMigrationStrategy { flyway ->
            skipped = try {
                compare(flyway)
                null
            } catch (skip: Skip) {
                skip.message
            }
            flyway.migrate()
        }
    }

    /** A table, by its [path]: its catalog or schema where the database has one, and its name. */
    private data class Table(val path: List<String>) {
        override fun toString() = path.last()
    }

    /** Why the branch's migrations can't be compared with those it started from. */
    private class Skip(reason: String) : Exception(reason)

    private companion object {
        const val MIGRATIONS = "{{migrations}}"
        const val SEEDS = "{{seeds}}"
        val INSERT_IGNORE = Regex("""\bINSERT\s+(?:OR\s+)?IGNORE\b""", RegexOption.IGNORE_CASE)
        val COMMENT = Regex("""--[^\n]*|/\*.*?\*/""", RegexOption.DOT_MATCHES_ALL)
        val DDL = Regex(
            """(?:^|;)\s*(?:CREATE\s+(?!(?:GLOBAL\s+|LOCAL\s+)?TEMP)|ALTER\s|DROP\s)""",
            RegexOption.IGNORE_CASE,
        )

        /** The marker with the release it names on its own line. */
        val CONTRACT = Regex("""^[ \t]*--[ \t]*contract:[ \t]*\S""", RegexOption.MULTILINE)
        val VERSIONED = Regex("""^([VB])([0-9][0-9._]*)__.*\.sql$""")

        const val DELETED =
            "A migration on the default branch was deleted or renamed. Some database has applied it, so a fresh one " +
                "would now differ from it. Restore the file, and change the schema with a new migration at the next " +
                "version:"
        const val BREAKING =
            "The release that is running shares this database during a deploy, and a rollback runs it on the new " +
                "schema, so each of these breaks it. Split the change over two releases: add the new shape beside " +
                "the old (a column nullable or with a default), and drop the old, or require the new, once the " +
                "running release allows it. Where that release is already out, name it in the migration: " +
                "-- contract: <the release that stopped using it, or always writes it>"
        const val IGNORING =
            "INSERT IGNORE hides every other error too, such as a value cut short. Skip only the collision: " +
                "ON CONFLICT (<unique key>) DO NOTHING, or ON DUPLICATE KEY UPDATE on MySQL and MariaDB. In:"
        const val SEED_CHANGES_SCHEMA =
            "The dev seed changes the schema, which production would then lack. Move the change to a versioned " +
                "migration in db/migration."
        const val SEED_REPEATS =
            "Flyway runs the dev seed again whenever the file changes, over the rows it already wrote. Have each " +
                "insert name a unique key its rows collide on and skip the collision, or guard it with " +
                "WHERE NOT EXISTS."

        /** Why nothing was compared, or null once it was. */
        @Volatile
        var skipped: String? = "the database was not migrated"

        /** The default branch's migrations this branch lacks. */
        @Volatile
        var deleted: List<String> = emptyList()

        /** What the branch's migrations take from the release that is running. */
        @Volatile
        var breaches: List<String> = emptyList()

        /**
         * Applies the migrations the branch started from to the empty database [flyway] migrates next,
         * then the branch's, noting what each breaks.
         */
        fun compare(flyway: Flyway) {
            val locations = flyway.configuration.locations.map { it.toString() }
            if (locations != listOf("classpath:db/migration")) skip("the app reads its migrations from $locations")
            val branch = listOf(git("symbolic-ref", "--short", "refs/remotes/origin/HEAD")?.trim(), "origin/main")
                .firstOrNull { it != null && git("rev-parse", "--verify", "--quiet", "$it^{commit}") != null }
                ?: skip("no origin/HEAD or origin/main to read the applied migrations from")
            val start = git("merge-base", "HEAD", branch)?.trim()
                ?: skip("git knows no commit this branch and $branch share, as in a shallow clone")
            val classes = listOf("src/main/kotlin/db/migration", "src/main/java/db/migration")
            if (classes.any { !git("ls-tree", "--name-only", start, "--", it).isNullOrBlank() }) {
                skip("$branch has class-based migrations, which this test doesn't apply")
            }
            val applied = git("ls-tree", "-r", "-z", "--name-only", start, "--", MIGRATIONS)
                ?.split('\u0000')?.filter { it.isNotEmpty() } ?: skip("git could not list $MIGRATIONS on $branch")
            deleted = deletedOf(applied)
            if (deleted.isNotEmpty()) return
            val here = namesHere()
            if (applied.map { it.substringAfterLast('/') }.any { versionOf(it) != null && it !in here }) {
                skip("a baseline migration replaces ones this branch deletes, which no longer run beside it")
            }
            applyFrom(start, applied, flyway)
            breaches = breachesOf(flyway)
        }

        private fun skip(reason: String): Nothing = throw Skip(reason)

        /** The versioned ones of [applied] no longer here, but for those a baseline migration (`B9__…`) covers. */
        private fun deletedOf(applied: List<String>): List<String> {
            val here = namesHere()
            val baseline = here.filter { it.startsWith("B") }.mapNotNull(::versionOf).maxOrNull()
            return applied.map { it.substringAfterLast('/') }.filter { name ->
                val version = versionOf(name)
                version != null && name !in here && (baseline == null || version > baseline)
            }
        }

        private fun namesHere() = sqlFiles(Path.of(MIGRATIONS)).map { it.fileName.toString() }

        private fun versionOf(file: String): MigrationVersion? =
            VERSIONED.find(file)?.let { MigrationVersion.fromVersion(it.groupValues[2].replace('_', '.')) }

        private fun applyFrom(commit: String, applied: List<String>, flyway: Flyway) {
            val dir = Files.createTempDirectory("applied-migrations")
            try {
                for (file in applied) {
                    val target = dir.resolve(Path.of(MIGRATIONS).relativize(Path.of(file)))
                    Files.createDirectories(target.parent)
                    Files.write(target, gitBytes("show", "$commit:./$file") ?: skip("git could not read $file"))
                }
                Flyway.configure().configuration(flyway.configuration).locations("filesystem:$dir").load().migrate()
            } finally {
                dir.toFile().deleteRecursively()
            }
        }

        /**
         * Applies the pending migrations one at a time, and says what each breaks of the schema before
         * them all, unless it is marked as a contract. A target holds back no repeatable migration, and
         * one may need a later version, so these steps don't see them: the app's own migrate runs them last.
         */
        private fun breachesOf(flyway: Flyway): List<String> {
            val running = schema(flyway)
            var before = running
            val versioned = Flyway.configure().configuration(flyway.configuration)
                .repeatableSqlMigrationPrefix("left-out").validateOnMigrate(false)
            return flyway.info().pending().filter { it.version != null }.flatMap { migration ->
                versioned.target(migration.version).load().migrate()
                val after = schema(flyway)
                val broken = broken(running, before, after)
                before = after
                val isContract = CONTRACT.containsMatchIn(textOf(migration))
                if (isContract) emptyList() else broken.map { "${migration.script} $it" }
            }
        }

        /**
         * What the step from [before] to [after] breaks for a release on [running], each schema its
         * tables' columns and whether an insert must name them.
         */
        private fun broken(
            running: Map<Table, Map<String, Boolean>>,
            before: Map<Table, Map<String, Boolean>>,
            after: Map<Table, Map<String, Boolean>>,
        ): List<String> = running.flatMap { (table, columns) ->
            val old = before[table] ?: return@flatMap emptyList()
            val new = after[table] ?: return@flatMap listOf("drops or renames the table $table")
            columns.keys.filter { it in old && it !in new }.map { "drops or renames $table.$it" } +
                new.filter { (column, required) -> required && columns[column] != true && old[column] != true }
                    .keys.map { "makes $table.$it required, which the running release may leave out" }
        }

        private fun textOf(migration: MigrationInfo): String =
            sqlFiles(Path.of(MIGRATIONS)).firstOrNull { it.endsWith(Path.of(migration.script)) }
                ?.let(Files::readString).orEmpty()

        /** Each table's columns, Flyway's history aside, with whether an insert that leaves the column out fails. */
        private fun schema(flyway: Flyway): Map<Table, Map<String, Boolean>> =
            flyway.configuration.dataSource.connection.use { connection ->
                val meta = connection.metaData
                val kinds = arrayOf("TABLE", "BASE TABLE", "PARTITIONED TABLE")
                val tables = meta.getTables(connection.catalog, null, "%", kinds).use { rows ->
                    rows.all { Triple(getString("TABLE_CAT"), getString("TABLE_SCHEM"), getString("TABLE_NAME")) }
                }
                tables.filter { it.third != flyway.configuration.table }.associate { (catalog, schema, name) ->
                    Table(listOfNotNull(schema ?: catalog, name)) to columns(meta, catalog, schema, name)
                }
            }

        private fun columns(meta: DatabaseMetaData, catalog: String?, schema: String?, table: String) =
            meta.getColumns(catalog, schema, table.escaped(meta), "%").use { rows ->
                rows.all {
                    val filled = getString("COLUMN_DEF") != null || getString("IS_AUTOINCREMENT") == "YES" ||
                        getString("IS_GENERATEDCOLUMN") == "YES"
                    getString("COLUMN_NAME") to (getInt("NULLABLE") == DatabaseMetaData.columnNoNulls && !filled)
                }.toMap()
            }

        /** The name as a JDBC pattern matching it alone, its underscores escaped. */
        private fun String.escaped(meta: DatabaseMetaData) = replace("_", "${meta.searchStringEscape}_")

        private fun <T> ResultSet.all(read: ResultSet.() -> T): List<T> =
            generateSequence { if (next()) read() else null }.toList()

        private fun sqlFiles(dir: Path): List<Path> =
            if (!Files.isDirectory(dir)) {
                emptyList()
            } else {
                Files.walk(dir).use { files -> files.filter { it.toString().endsWith(".sql") }.toList() }
            }

        private fun withoutComments(sql: String) = sql.replace(COMMENT, "")

        private fun gitBytes(vararg args: String): ByteArray? {
            // No git on the path reads as no default branch.
            val git = ProcessBuilder("git", *args).redirectError(ProcessBuilder.Redirect.DISCARD)
            val process = runCatching { git.start() }.getOrNull() ?: return null
            val out = process.inputStream.readBytes()
            return if (process.waitFor() == 0) out else null
        }

        private fun git(vararg args: String) = gitBytes(*args)?.let { String(it) }
    }
}
