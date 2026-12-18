package {{package}}.database

import java.nio.file.Files
import java.nio.file.Path
import java.sql.DriverManager
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.io.path.exists
import kotlin.io.path.readText
import org.assertj.core.api.Assertions.assertThat
import org.jooq.DSLContext
import org.jooq.SQLDialect
import org.jooq.impl.DSL
import org.jooq.impl.DSL.field
import org.jooq.impl.DSL.name
import org.jooq.impl.DSL.table
import org.jooq.impl.SQLDataType
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.EnumSource

/**
 * The swap that puts a restored database in for the app's live one (skrymer-ai ADR 0039), on the
 * PostgreSQL the app ships, outside any app: the live database is dumped, changed, and the dump staged
 * and adopted, as a restore does once its checks pass. Each test has a cluster of its own. The test's
 * own table it reaches through jOOQ's DSL; roles, database settings and catalog reads, which the DSL
 * can't express, stay SQL.
 */
class AppDatabaseTest {
    private val home = Path.of(System.getProperty(DATA_DIR, DEFAULT_DATA_DIR), "swap-${UUID.randomUUID()}", "postgres")
        .toAbsolutePath()
    private val started = mutableListOf<EmbeddedPostgres.Server>()
    private val spawned = mutableListOf<ProcessHandle>()

    @AfterEach
    fun stopEverything() {
        started.forEach { it.stop() }
        spawned.forEach(EmbeddedPostgres::stop)
    }

    private fun postgres() = EmbeddedPostgres(BINARIES, home, spawned = { spawned += it })

    private fun start() = postgres().let { it to it.start().also(started::add) }

    @Test
    fun `a staged dump swaps in under the live name, the live data kept as a safety copy, its settings carried over`() {
        // Given a live database with rows and settings of its own, dumped, then changed
        val (postgres, server) = start()
        val dump = dumped(postgres, server)

        // When the dump is staged, adopted and swapped in
        val kept = AppDatabase(postgres, server).stage(dump).also { it.adopt() }.swapIn(pause = { AutoCloseable {} })

        // Then the live name has the dumped rows, owned by the app's user, the database's settings as before
        assertThat(rows(server)).containsExactly("dumped")
        assertThat(owners(server)).containsOnly(EmbeddedPostgres.USER)
        assertThat(settings(server)).containsExactlyInAnyOrder("statement_timeout=5min", "lock_timeout=30s")
        // And the safety copy has the changed rows, open to connections, and nothing of the restore is left
        assertThat(rows(server, kept)).containsExactly("changed")
        assertThat(leftovers(server)).isEmpty()
        assertThat(home.resolve("restore-swap")).doesNotExist()
    }

    @ParameterizedTest
    @EnumSource(SwapStage::class)
    fun `a swap the app dies in at any stage is finished on the next start, the live data kept as a safety copy`(
        at: SwapStage,
    ) {
        // Given a dump staged and adopted, and an app that dies at the stage, its server killed with it
        val (postgres, server) = start()
        val dump = dumped(postgres, server)
        val staged = AppDatabase(postgres, server).stage(dump).also { it.adopt() }

        // When it swaps, dies, and the server is started again
        val died = runCatching { staged.swapIn(pause = { AutoCloseable {} }, checkpoint = { if (it == at) die() }) }
        val (_, again) = start()

        // Then the live name has the dumped rows, a safety copy the changed ones, and nothing of the restore is left
        assertThat(died.exceptionOrNull()).isInstanceOf(Died::class.java)
        assertThat(rows(again)).containsExactly("dumped")
        assertThat(rows(again, AppDatabase(postgres, again).safetyCopies().single())).containsExactly("changed")
        assertThat(leftovers(again)).isEmpty()
        assertThat(home.resolve("restore-swap")).doesNotExist()
    }

    @Test
    fun `a restore the app dies in before its swap leaves the live data, its staging dropped on the next start`() {
        // Given a dump staged, and the app dying before it is swapped in
        val (postgres, server) = start()
        val dump = dumped(postgres, server)
        AppDatabase(postgres, server).stage(dump)
        runCatching { die() }

        // When the server is started again
        val (_, again) = start()

        // Then the live data is the changed one, no safety copy was made, and the staging database and role are gone
        assertThat(rows(again)).containsExactly("changed")
        assertThat(AppDatabase(postgres, again).safetyCopies()).isEmpty()
        assertThat(leftovers(again)).isEmpty()
    }

    @Test
    fun `a swap a session on the live database is in still goes through, the session ended`() {
        // Given a dump staged and adopted, and a session on the live database with a transaction open
        val (postgres, server) = start()
        val dump = dumped(postgres, server)
        val staged = AppDatabase(postgres, server).stage(dump).also { it.adopt() }
        val session = DriverManager.getConnection(server.url, server.username, server.password)
        session.autoCommit = false
        DSL.using(session, SQLDialect.POSTGRES).update(SWAP_CHECK).set(SWAP_BODY, "held").execute()

        // When it is swapped in
        staged.swapIn(pause = { AutoCloseable {} })

        // Then the live name has the dumped rows, and the session was ended
        assertThat(rows(server)).containsExactly("dumped")
        assertThat(session.isValid(1)).isFalse()
        session.close()
    }

    @Test
    fun `a swap that fails before the restored database has the live name is undone, saying so, the live data kept`() {
        // Given a dump staged and adopted, and a rename that fails once the live database is renamed aside
        val (postgres, server) = start()
        val dump = dumped(postgres, server)
        val staged = AppDatabase(postgres, server).stage(dump).also { it.adopt() }

        // When it is swapped in
        val failed = runCatching {
            staged.swapIn(pause = { AutoCloseable {} }, checkpoint = { if (it == SwapStage.LIVE_KEPT) error("rename") })
        }.exceptionOrNull()
        staged.close()

        // Then it fails as a swap that was undone, the live name has the changed rows, and nothing is left
        assertThat(failed).isInstanceOf(SwapUndone::class.java)
        assertThat(rows(server)).containsExactly("changed")
        assertThat(AppDatabase(postgres, server).safetyCopies()).isEmpty()
        assertThat(leftovers(server)).isEmpty()
        assertThat(home.resolve("restore-swap")).doesNotExist()
    }

    @Test
    fun `a swap whose marker can't be deleted after it still goes through, and the next start lets the marker go`() {
        // Given a dump staged and adopted, and the data folder made read-only once the swap is done
        val (postgres, server) = start()
        val dump = dumped(postgres, server)
        val staged = AppDatabase(postgres, server).stage(dump).also { it.adopt() }
        val writable = home.toFile()

        // When it is swapped in, then the server is started again
        val kept = try {
            staged.swapIn(
                pause = { AutoCloseable {} },
                checkpoint = { if (it == SwapStage.SWAPPED) writable.setWritable(false) },
            )
        } finally {
            writable.setWritable(true)
        }
        val markerLeft = home.resolve("restore-swap").exists()
        server.stop()
        started.remove(server)
        val (_, again) = start()

        // Then the swap answered its safety copy, the marker outlived it, and the next start kept the swap as done
        assertThat(markerLeft).isTrue()
        assertThat(rows(again)).containsExactly("dumped")
        assertThat(rows(again, kept)).containsExactly("changed")
        assertThat(home.resolve("restore-swap")).doesNotExist()
    }

    @Test
    fun `a leftover restore role that can't be dropped is logged, and the server still starts`() {
        // Given a role named as a restore's that owns a table in the live database, so it can't be dropped
        val (_, server) = start()
        sql(server, "CREATE ROLE app_restore_0123456789ab")
        dsl(server) { it.createTable(HELD).column(HELD_ID).execute() }
        sql(server, "ALTER TABLE held OWNER TO app_restore_0123456789ab")
        server.stop()
        started.remove(server)

        // When the server is started again
        val again = runCatching { start().second }

        // Then it starts, the role left in place
        assertThat(again.exceptionOrNull()).isNull()
        assertThat(query(again.getOrThrow(), EmbeddedPostgres.DATABASE,
            "SELECT rolname FROM pg_roles WHERE rolname = 'app_restore_0123456789ab'")).hasSize(1)
    }

    @Test
    fun `a staging database that can't be made drops the role made for it, and no password reaches the server's log`() {
        // Given a live database with a dump, and template0, which a staging database is made from, renamed away
        val (postgres, server) = start()
        val dump = dumped(postgres, server)
        dsl(server) { it.alterDatabase(TEMPLATE0).renameTo(TEMPLATE0_AWAY).execute() }

        // When the dump is staged
        val failed = try {
            runCatching { AppDatabase(postgres, server).stage(dump) }.exceptionOrNull()
        } finally {
            dsl(server) { it.alterDatabase(TEMPLATE0_AWAY).renameTo(TEMPLATE0).execute() }
        }

        // Then it fails, no staging role or database is left, and the server's log names no password
        assertThat(failed).isNotNull()
        assertThat(leftovers(server)).isEmpty()
        assertThat(home.resolve("postgres.log").readText()).doesNotContainIgnoringCase("password '")
    }

    @Test
    fun `a staged database's own folder is where its restore's progress is read`() {
        // Given a dump
        val (postgres, server) = start()
        val dump = dumped(postgres, server)

        // When it is staged
        val staged = AppDatabase(postgres, server).stage(dump)

        // Then its folder is the database's own under base/, holding its files
        val oid = query(
            server, EmbeddedPostgres.DATABASE, "SELECT oid FROM pg_database WHERE datname = '${staged.name}'",
        )
        assertThat(staged.directory).isEqualTo(home.resolve("data/base/${oid.single()}"))
        assertThat(Files.list(staged.directory).use { it.count() }).isPositive()
        staged.close()
    }

    @Test
    fun `only the newest safety copies are kept`() {
        // Given four restores swapped in
        val (postgres, server) = start()
        val dump = dumped(postgres, server)
        val database = AppDatabase(postgres, server)
        val made = (1..RESTORES).map { database.stage(dump).also { it.adopt() }.swapIn(pause = { AutoCloseable {} }) }

        // When all but the newest three are dropped
        database.pruneSafetyCopies(KEEP)

        // Then the last three are left, newest first
        assertThat(database.safetyCopies()).containsExactlyElementsOf(made.drop(1).reversed())
    }

    /** A live database with a row and settings of its own, dumped while the row said "dumped", then changed. */
    private fun dumped(postgres: EmbeddedPostgres, server: EmbeddedPostgres.Server): Path {
        dsl(server) {
            it.createTable(SWAP_CHECK).column(SWAP_ID).column(SWAP_BODY).primaryKey(SWAP_ID).execute()
            it.insertInto(SWAP_CHECK, SWAP_ID, SWAP_BODY).values(1, "dumped").execute()
        }
        sql(
            server,
            "ALTER DATABASE postgres SET statement_timeout = '5min'",
            "ALTER ROLE app IN DATABASE postgres SET lock_timeout = '30s'",
        )
        val dump = Files.createTempFile(home, "backup", ".dump")
        AppDatabase(postgres, server).dump(dump)
        dsl(server) { it.update(SWAP_CHECK).set(SWAP_BODY, "changed").execute() }
        return dump
    }

    /** Kills the server and what it started and lets go of the data's lock, as the app dying does; throws [Died]. */
    private fun die(): Nothing {
        spawned.flatMap { listOf(it) + it.descendants().toList() }.forEach { process ->
            process.destroyForcibly()
            runCatching { process.onExit().get(KILL_SECONDS, TimeUnit.SECONDS) }
        }
        started.forEach { it.stop() }
        started.clear()
        throw Died()
    }

    /** What the app dying throws: an Error, as no failure of the swap's own is, so nothing handles it. */
    private class Died : Error("the app died")

    private companion object {
        val BINARIES: Path = Path.of(
            System.getenv("APP_POSTGRES_BINARIES")
                ?: error("run the tests through Gradle, which names APP_POSTGRES_BINARIES"),
        )
        const val DATA_DIR = "app.data-dir"
        const val DEFAULT_DATA_DIR = "build/test-data/default"
        const val KILL_SECONDS = 10L
        const val RESTORES = 4
        const val KEEP = 3

        fun sql(server: EmbeddedPostgres.Server, vararg statements: String) =
            DriverManager.getConnection(server.url, server.username, server.password).use { connection ->
                connection.createStatement().use { statement -> statements.forEach(statement::execute) }
            }

        fun query(server: EmbeddedPostgres.Server, database: String, query: String): List<String> =
            DriverManager.getConnection(server.url.replaceAfterLast('/', database), server.username, server.password)
                .use { connection ->
                    connection.createStatement().use { statement ->
                        statement.executeQuery(query).use { rows ->
                            generateSequence { if (rows.next()) rows.getString(1) else null }.toList()
                        }
                    }
                }

        /** jOOQ's DSL on a connection of its own to [database] on [server], for the test's own table. */
        fun <T> dsl(
            server: EmbeddedPostgres.Server,
            database: String = EmbeddedPostgres.DATABASE,
            work: (DSLContext) -> T,
        ) = DriverManager.getConnection(server.url.replaceAfterLast('/', database), server.username, server.password)
                .use { work(DSL.using(it, SQLDialect.POSTGRES)) }

        fun rows(server: EmbeddedPostgres.Server, database: String = EmbeddedPostgres.DATABASE) =
            dsl(server, database) { it.select(SWAP_BODY).from(SWAP_CHECK).orderBy(SWAP_ID).fetch(SWAP_BODY) }

        /** Who owns the live database and the test's table. */
        fun owners(server: EmbeddedPostgres.Server) = query(
            server, EmbeddedPostgres.DATABASE,
            "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database() " +
                "UNION ALL SELECT tableowner FROM pg_tables WHERE tablename = 'swap_check'",
        )

        /** The live database's settings, its own and its user's in it. */
        fun settings(server: EmbeddedPostgres.Server) = query(
            server, EmbeddedPostgres.DATABASE,
            "SELECT unnest(setconfig) FROM pg_db_role_setting WHERE setdatabase = " +
                "(SELECT oid FROM pg_database WHERE datname = current_database())",
        )

        /** What a restore leaves when it doesn't clean up: staging databases and roles, closed databases. */
        fun leftovers(server: EmbeddedPostgres.Server) = query(
            server, EmbeddedPostgres.DATABASE,
            "SELECT datname FROM pg_database WHERE starts_with(datname, 'app_restore_') " +
                "OR NOT datallowconn AND datname <> 'template0' " +
                "UNION ALL SELECT rolname FROM pg_roles WHERE starts_with(rolname, 'app_restore_')",
        )
    }
}

/** The test's own tables, which no migration creates, and the template a staging database is made from, named once. */
private val SWAP_CHECK = table(name("swap_check"))
private val SWAP_ID = field(name("id"), SQLDataType.INTEGER.notNull())
private val SWAP_BODY = field(name("body"), SQLDataType.CLOB.notNull())
private val HELD = table(name("held"))
private val HELD_ID = field(name("id"), SQLDataType.INTEGER)
private val TEMPLATE0 = name("template0")
private val TEMPLATE0_AWAY = name("template0_away")
