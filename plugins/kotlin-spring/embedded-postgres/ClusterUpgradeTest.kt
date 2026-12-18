package {{package}}.database

import {{package}}.Application
import java.nio.file.Files
import java.nio.file.Path
import java.sql.DriverManager
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.io.path.exists
import kotlin.io.path.listDirectoryEntries
import kotlin.io.path.name
import kotlin.io.path.readText
import org.assertj.core.api.Assertions.assertThat
import org.flywaydb.core.Flyway
import org.jooq.SQLDialect
import org.jooq.impl.DSL
import org.jooq.impl.SQLDataType
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.EnumSource
import org.springframework.boot.builder.SpringApplicationBuilder

/**
 * The upgrade of a cluster an older PostgreSQL major made to the major the app ships, by dump and
 * restore (skrymer-ai ADR 0038). The older cluster is made once per run by the previous major's
 * binaries, which Gradle's test task downloads and names in APP_POSTGRES_PREVIOUS_BINARIES, as the
 * app before an update made it: migrated by Flyway, with rows and an API key, its runtime kept beside
 * it. Each test upgrades a copy of it in a folder of its own.
 */
class ClusterUpgradeTest {
    private val dataDir = Path.of(System.getProperty(DATA_DIR, DEFAULT_DATA_DIR), "upgrade-${UUID.randomUUID()}")
        .toAbsolutePath()
    private val home = dataDir.resolve("postgres")
    private val started = mutableListOf<EmbeddedPostgres.Server>()
    private val spawned = mutableListOf<ProcessHandle>()

    @AfterEach
    fun stopEverything() {
        started.forEach { it.stop() }
        spawned.forEach(EmbeddedPostgres::stop)
    }

    /** The app's PostgreSQL on [home], from the bundled [binaries], as the updated app starts it, with [options]. */
    private fun postgres(
        options: EmbeddedPostgres.Options = EmbeddedPostgres.Options(),
        binaries: Path = BINARIES,
    ) = EmbeddedPostgres(binaries, home, spawned = { spawned += it }, options = options)

    private fun postgres(checkpoint: (UpgradeStage, EmbeddedPostgres.Server?) -> Unit) =
        postgres(EmbeddedPostgres.Options(checkpoint = checkpoint))

    /** The app, on the bundled major, started on [dataDir] with [arguments] besides, as the desktop shell starts it. */
    private fun app(vararg arguments: String) = SpringApplicationBuilder(Application::class.java)
        .run("--server.port=0", "--app.data-dir=$dataDir", *arguments)

    private fun start() = postgres().start().also { started += it }

    /** A start that fails, and why. */
    private fun refused(postgres: EmbeddedPostgres = postgres()) =
        runCatching { postgres.start().also { started += it } }.exceptionOrNull() as EmbeddedPostgresException

    @Test
    fun `the app started on a cluster the previous major made upgrades it, nothing lost, keeping the old data`() {
        // Given the app's data folder holding the cluster the previous major made, its runtime beside it
        olderCluster()

        // When the app, on the bundled major, starts on it, and the data is read through its own data source
        val app = app()
        val read = snapshot(app.getBean(Lease::class.java).server)
        val migrations = app.getBean(Flyway::class.java).info().applied().map { it.state.isFailed }
        app.close()

        // Then the cluster is the bundled major's, with every row, the API key and the Flyway history as they were
        assertThat(home.resolve("data/PG_VERSION").readText().trim()).isEqualTo("$BUNDLED")
        assertThat(read).isEqualTo(FIXTURE)
        assertThat(migrations).isNotEmpty().containsOnly(false)
        // And cluster.properties records the major and where it came from
        val properties = home.resolve("cluster.properties").readText()
        assertThat(properties).contains("major=$BUNDLED", "runtime=runtime/$BUNDLED", "upgraded-from=$PREVIOUS")
        // And the old data and its runtime are kept until the next start, the upgrade's workings gone
        val kept = home.listDirectoryEntries("data.pg$PREVIOUS-*").single()
        assertThat(properties).contains("previous=${kept.name}")
        assertThat(kept.resolve("PG_VERSION").readText().trim()).isEqualTo("$PREVIOUS")
        assertThat(home.resolve("runtime/$PREVIOUS/bin/postgres")).isExecutable()
        assertThat(home.resolve("runtime/$BUNDLED/bin/postgres")).isExecutable()
        assertThat(home.resolve("upgrade")).doesNotExist()
    }

    @Test
    fun `the old data and its runtime go only once a start after the upgrade is fully up, past its migrations`() {
        // Given a cluster the app upgraded on one start, and a migration that fails
        olderCluster()
        app().close()
        val broken = Files.createDirectories(dataDir.resolve("broken-migrations"))
        Files.writeString(broken.resolve("V9999__broken.sql"), "SELECT * FROM no_such_table;\n")

        // When the app starts again and its migration fails
        val failed = runCatching { app("--spring.flyway.locations=classpath:db/migration,filesystem:$broken") }

        // Then the start failed, and the old data and the previous major's runtime are still kept
        assertThat(failed.isFailure).isTrue()
        assertThat(home.listDirectoryEntries("data.pg$PREVIOUS-*")).hasSize(1)
        assertThat(home.resolve("runtime/$PREVIOUS/bin/postgres")).isExecutable()

        // When the app then starts and is fully up
        val app = app()
        val read = snapshot(app.getBean(Lease::class.java).server)
        app.close()

        // Then the old data and the previous major's runtime are gone, and the data is all there
        assertThat(home.listDirectoryEntries("data.pg*")).isEmpty()
        assertThat(home.resolve("runtime").listDirectoryEntries().map { it.name }).containsExactly("$BUNDLED")
        assertThat(home.resolve("cluster.properties").readText()).doesNotContain("previous=", "upgraded-from=")
        assertThat(read).isEqualTo(FIXTURE)
    }

    @ParameterizedTest
    @EnumSource(UpgradeStage::class)
    fun `an upgrade the app dies in at any stage ends, on the next start, upgraded, nothing lost`(at: UpgradeStage) {
        // Given the previous major's cluster, and an app that dies at the stage, its servers killed with it
        olderCluster()
        val dying = postgres(checkpoint = { stage, _ -> if (stage == at) die() })

        // When it starts, dies, and the app is started again
        val died = runCatching { dying.start() }.exceptionOrNull()
        val server = start()

        // Then the second start upgraded the cluster, or finished the upgrade, with every row as it was
        assertThat(died).isInstanceOf(Died::class.java)
        assertThat(home.resolve("data/PG_VERSION").readText().trim()).isEqualTo("$BUNDLED")
        assertThat(snapshot(server)).isEqualTo(FIXTURE)
        // And one copy of the old data is kept, untouched, and nothing of the upgrade's workings is left
        assertThat(home.listDirectoryEntries("data.pg$PREVIOUS-*").single().resolve("PG_VERSION").readText().trim())
            .isEqualTo("$PREVIOUS")
        assertThat(home.resolve("upgrade")).doesNotExist()
    }

    @Test
    fun `while it upgrades, the backend says so on its output, the major, again and again, then that it is done`() {
        // Given the previous major's cluster, and an upgrade whose old server is slow, its output recorded
        olderCluster()
        val told = java.util.concurrent.CopyOnWriteArrayList<String>()
        val options = EmbeddedPostgres.Options(
            tell = { told += it },
            heartbeat = java.time.Duration.ofMillis(HEARTBEAT_MS),
            checkpoint = { stage, _ -> if (stage == UpgradeStage.OLD_STARTED) Thread.sleep(HEARTBEAT_MS * 6) },
        )

        // When the app starts on it
        val server = postgres(options).start().also { started += it }

        // Then it said it upgrades to the bundled major, said it again while it worked, and then that it is done
        val upgrading = "skrymer-ai: upgrading-postgres to=$BUNDLED"
        assertThat(told.first()).isEqualTo(upgrading)
        assertThat(told.count { it == upgrading }).isGreaterThanOrEqualTo(3)
        assertThat(told.last()).isEqualTo("skrymer-ai: upgrading-postgres done")
        assertThat(server.isRunning).isTrue()
    }

    @ParameterizedTest
    @EnumSource(UpgradeStage::class, names = ["CHECKED", "SWAPPING", "SWAPPED"])
    fun `a checked upgrade an app died in is never swapped in by a downgraded app, which starts on the old data`(
        at: UpgradeStage,
    ) {
        // Given an upgrade to the bundled major checked, then cut short at the stage
        olderCluster()
        runCatching { postgres(checkpoint = { stage, _ -> if (stage == at) die() }).start() }

        // When the app, downgraded to the previous major, starts
        val server = postgres(binaries = PREVIOUS_BINARIES).start().also { started += it }

        // Then it threw the upgrade away and serves the old data, untouched, nothing kept beside it
        assertThat(home.resolve("data/PG_VERSION").readText().trim()).isEqualTo("$PREVIOUS")
        assertThat(home.resolve("upgrade")).doesNotExist()
        assertThat(home.listDirectoryEntries("data.pg*")).isEmpty()
        assertThat(snapshot(server)).isEqualTo(FIXTURE)
    }

    @Test
    fun `a checked upgrade whose plan is garbled isn't guessed at, so the start fails, saying so, the data in place`() {
        // Given an upgrade checked and then cut short, its plan since garbled
        olderCluster()
        runCatching { postgres(checkpoint = { stage, _ -> if (stage == UpgradeStage.CHECKED) die() }).start() }
        Files.writeString(home.resolve("upgrade/plan"), "fr\u0000m=")

        // When the app starts again
        val refused = refused()

        // Then the start fails as a failed upgrade, naming the plan, and the old data is still in data/
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_UPGRADE_FAILED)
        assertThat(refused.message).contains("${home.resolve("upgrade/plan")}")
        assertThat(home.resolve("data/PG_VERSION").readText().trim()).isEqualTo("$PREVIOUS")
    }

    @Test
    fun `an upgrade cut short before it was checked, its plan garbled, is thrown away and done again`() {
        // Given an upgrade cut short once it had dumped the old cluster, its plan since garbled
        olderCluster()
        runCatching { postgres(checkpoint = { stage, _ -> if (stage == UpgradeStage.DUMPED) die() }).start() }
        Files.writeString(home.resolve("upgrade/plan"), "garbled")

        // When the app starts again
        val server = start()

        // Then it upgraded the cluster, nothing lost
        assertThat(home.resolve("data/PG_VERSION").readText().trim()).isEqualTo("$BUNDLED")
        assertThat(snapshot(server)).isEqualTo(FIXTURE)
    }

    @Test
    fun `an older cluster whose major's runtime isn't there is refused, untouched, as data no version here can read`() {
        // Given the previous major's cluster with no runtime of its major beside it, as the app before this one left it
        olderCluster()
        home.resolve("runtime/$PREVIOUS").toFile().deleteRecursively()

        // When the app starts on it
        val refused = refused()

        // Then it is refused with the code of another major's data, naming the major, and the data is untouched
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_ANOTHER_MAJOR)
        assertThat(refused.message).contains("PostgreSQL $PREVIOUS", "runtime/$PREVIOUS")
        assertUntouched()
    }

    @Test
    fun `too little free space for the upgrade is refused, saying how much it needs, the data untouched`() {
        // Given the previous major's cluster, on a disk with almost nothing free
        olderCluster()

        // When the app starts on it
        val refused = refused(postgres(EmbeddedPostgres.Options(freeSpace = { ONE_MB })))

        // Then it is refused with the code of no space, naming what it needs and has, before anything is made
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_NO_SPACE)
        assertThat(refused.message).contains("MB free", "has 1 MB", "untouched")
        assertUntouched()
    }

    @Test
    fun `the room an upgrade needs counts the copy of the bundled server it keeps after it`() {
        // Given the previous major's cluster, on a disk with room for the new cluster, its log and the dump alone
        olderCluster()
        val data = Files.walk(home.resolve("data")).use { files ->
            files.filter { Files.isRegularFile(it) }.mapToLong { Files.size(it) }.sum()
        }
        val roomForTheClusterAlone = ROOM_PER_BYTE * data + SLACK_MB * ONE_MB + ONE_MB

        // When the app starts on it
        val refused = refused(postgres(EmbeddedPostgres.Options(freeSpace = { roomForTheClusterAlone })))

        // Then it is refused for want of room, the data untouched
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_NO_SPACE)
        assertUntouched()
    }

    @Test
    fun `a tool that hangs, making no progress, is stopped, and the upgrade fails with its log, the data untouched`() {
        // Given the previous major's cluster, and a bundled pg_dump that hangs, doing nothing
        olderCluster()
        val hanging = binariesWith("pg_dump", "sleep 600 & echo \$! > ${dataDir.resolve("sleep.pid")}; wait")
        val options = EmbeddedPostgres.Options(stall = java.time.Duration.ofSeconds(2))

        // When the app starts on it
        val refused = refused(postgres(options, hanging))

        // Then the upgrade failed with its own code and its log's path, saying the tool made no progress
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_UPGRADE_FAILED)
        assertThat(refused.message).contains("${home.resolve("upgrade.log")}", "pg_dump made no progress")
        // And the tool and what it started are stopped, and the old data is untouched
        val sleep = dataDir.resolve("sleep.pid").readText().trim().toLong()
        assertThat(ProcessHandle.of(sleep).map { it.isAlive }.orElse(false)).isFalse()
        assertUntouched()
    }

    @Test
    fun `a restore that fails ends the upgrade with its log's path, the old data untouched and nothing left behind`() {
        // Given the previous major's cluster with a table granted to a role of its own, which the upgrade doesn't carry
        olderCluster()
        val previous = EmbeddedPostgres(PREVIOUS_BINARIES, home).start()
        DriverManager.getConnection(previous.url, previous.username, previous.password).use {
            it.createStatement().execute("CREATE ROLE reporter")
            DSL.using(it, SQLDialect.POSTGRES).grant(DSL.privilege("select")).on(UPGRADE_CHECK).to(DSL.role(REPORTER))
                .execute()
        }
        previous.stop()

        // When the app starts on it
        val refused = refused()

        // Then the upgrade failed with its own code, its log saying why, and the old data is untouched
        val log = home.resolve("upgrade.log")
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_UPGRADE_FAILED)
        assertThat(refused.message).contains("$log", "untouched")
        assertThat(log.readText()).contains("role \"reporter\" does not exist")
        assertUntouched()
    }

    @Test
    fun `a restored cluster whose rows differ from the old one's is never swapped in`() {
        // Given the previous major's cluster, and a restore that loses a row before it is checked
        olderCluster()
        val losing = postgres(checkpoint = { stage, server ->
            if (stage == UpgradeStage.RESTORED) {
                DriverManager.getConnection(server!!.url, server.username, server.password).use {
                    DSL.using(it, SQLDialect.POSTGRES).deleteFrom(UPGRADE_CHECK).where(UPGRADE_CHECK_ID.eq(1L))
                        .execute()
                }
            }
        })

        // When the app starts on it
        val refused = refused(losing)

        // Then the upgrade failed, naming the table, and the old data is untouched
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_UPGRADE_FAILED)
        assertThat(refused.message).contains("upgrade_check")
        assertUntouched()
    }

    @Test
    fun `a restore's swap the app died in on the previous major is finished before the upgrade, nothing lost`() {
        // Given the previous major's cluster with a restore's swap cut short: the live database renamed to
        // its safety copy, the restored one still under its staging name, the marker saying so
        olderCluster()
        val old = EmbeddedPostgres(PREVIOUS_BINARIES, home).start()
        try {
            val maintenance = old.url.replaceAfterLast('/', "template1")
            DriverManager.getConnection(maintenance, old.username, old.password).use {
                it.createStatement().execute(
                    """
                    CREATE DATABASE app_restore_0123456789ab TEMPLATE postgres;
                    ALTER DATABASE postgres RENAME TO before_restore_20261213_100000_000000;
                    """.trimIndent(),
                )
            }
        } finally {
            old.stop()
        }
        Files.writeString(
            home.resolve("restore-swap"),
            "staged=app_restore_0123456789ab\nkept=before_restore_20261213_100000_000000\n",
        )

        // When the app, on the bundled major, starts on it
        val server = start()

        // Then the restored database is the live one, upgraded with every row, and the swap's marker is gone
        assertThat(home.resolve("data/PG_VERSION").readText().trim()).isEqualTo("$BUNDLED")
        assertThat(snapshot(server).getValue("upgrade_check")).isEqualTo(FIXTURE.getValue("upgrade_check"))
        assertThat(home.resolve("restore-swap")).doesNotExist()
    }

    /** The cluster the previous major made, copied into [home]. */
    private fun olderCluster() {
        Files.createDirectories(dataDir)
        val copy = ProcessBuilder("cp", "-a", FIXTURE_HOME.toString(), home.toString()).inheritIO().start()
        assertThat(copy.waitFor()).isZero()
    }

    /** That the previous major's cluster is still in data/, as it was, with nothing of an upgrade left. */
    private fun assertUntouched() {
        assertThat(home.resolve("data/PG_VERSION").readText().trim()).isEqualTo("$PREVIOUS")
        assertThat(home.listDirectoryEntries("data.pg*")).isEmpty()
        assertThat(home.resolve("upgrade")).doesNotExist()
        val server = EmbeddedPostgres(PREVIOUS_BINARIES, home).start()
        try {
            assertThat(snapshot(server).filterKeys { it != "upgrade_check" })
                .isEqualTo(FIXTURE.filterKeys { it != "upgrade_check" })
        } finally {
            server.stop()
        }
    }

    /** A copy of the bundled binaries, hard-linked, whose [tool] is a shell script running [script]. */
    private fun binariesWith(tool: String, script: String): Path {
        val copy = dataDir.resolve("binaries")
        Files.createDirectories(dataDir)
        assertThat(ProcessBuilder("cp", "-al", BINARIES.toString(), copy.toString()).start().waitFor()).isZero()
        val file = copy.resolve("bin/$tool")
        Files.delete(file)
        Files.writeString(file, "#!/bin/sh\n$script\n")
        file.toFile().setExecutable(true)
        return copy
    }

    /** The app dying: every server it started killed at once, and the start abandoned. */
    private fun die(): Nothing {
        spawned.flatMap { listOf(it) + it.descendants().toList() }.forEach { process ->
            process.destroyForcibly()
            runCatching { process.onExit().get(KILL_SECONDS, TimeUnit.SECONDS) }
        }
        throw Died()
    }

    /** What the app dying throws: an Error, as no failure of the upgrade's own is, so nothing handles it. */
    private class Died : Error("the app died")

    companion object {
        private val BINARIES = binaries("APP_POSTGRES_BINARIES")
        private val PREVIOUS_BINARIES = binaries("APP_POSTGRES_PREVIOUS_BINARIES")
        private val BUNDLED = majorOf(BINARIES)
        private val PREVIOUS = majorOf(PREVIOUS_BINARIES)
        private const val DATA_DIR = "app.data-dir"
        private const val DEFAULT_DATA_DIR = "build/test-data/default"
        private const val ONE_MB = 1L shl 20
        private const val KILL_SECONDS = 10L
        private const val ROWS = 500
        private const val HEARTBEAT_MS = 50L

        /** The room an upgrade needs for the cluster alone: three times its size and 64 MB (skrymer-ai ADR 0038). */
        private const val ROOM_PER_BYTE = 3L
        private const val SLACK_MB = 64L

        private lateinit var FIXTURE_HOME: Path
        private lateinit var FIXTURE: Map<String, List<String>>

        /**
         * Makes the previous major's cluster once: started from its binaries, as the app before the
         * update started it, which keeps its runtime beside it; migrated by the app's own Flyway; then
         * given rows of every kind and an API key.
         */
        @BeforeAll
        @JvmStatic
        fun makeOlderCluster() {
            FIXTURE_HOME = Path.of(System.getProperty(DATA_DIR, DEFAULT_DATA_DIR))
                .resolve("upgrade-fixture-${UUID.randomUUID()}").toAbsolutePath()
            val server = EmbeddedPostgres(PREVIOUS_BINARIES, FIXTURE_HOME).start()
            try {
                Flyway.configure().dataSource(server.url, server.username, server.password).load().migrate()
                DriverManager.getConnection(server.url, server.username, server.password).use {
                    it.createStatement().execute(
                        """
                        CREATE TABLE upgrade_check (
                            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                            name TEXT NOT NULL,
                            details JSONB NOT NULL,
                            payload BYTEA NOT NULL,
                            at TIMESTAMPTZ NOT NULL
                        );
                        INSERT INTO upgrade_check (name, details, payload, at)
                        SELECT 'row ' || n || ' ✓ ø', jsonb_build_object('n', n, 'tags', jsonb_build_array('a', n)),
                               decode(md5(n::text), 'hex'),
                               timestamptz '2026-12-13 10:00:00+00' + n * interval '1 minute'
                        FROM generate_series(1, $ROWS) n;
                        INSERT INTO api_key (id, prefix, sha256, created_at)
                        VALUES (1, 'sk_upgrd', 'a1b2c3', '2026-12-13T10:00:00Z');
                        ALTER DATABASE postgres SET statement_timeout = '5min';
                        ALTER DATABASE postgres SET search_path = "${'$'}user", public, "it's ""odd"" one";
                        ALTER ROLE app SET work_mem = '8MB';
                        ALTER ROLE app IN DATABASE postgres SET lock_timeout = '30s';
                        """.trimIndent(),
                    )
                }
                FIXTURE = snapshot(server)
            } finally {
                server.stop()
            }
        }

        private fun binaries(variable: String) =
            Path.of(System.getenv(variable) ?: error("run the tests through Gradle, which names $variable"))

        /** The major version of the server in [binaries], from `postgres --version`. */
        private fun majorOf(binaries: Path): Int {
            val version = ProcessBuilder(binaries.resolve("bin/postgres").toString(), "--version").start()
                .inputStream.bufferedReader().readText()
            return Regex("""\(PostgreSQL\) (\d+)""").find(version)!!.groupValues[1].toInt()
        }

        /**
     * Every row of the test's table, the API key's and Flyway's history, each as text, by table, and
     * the settings of the database and its user.
     */
        private fun snapshot(server: EmbeddedPostgres.Server): Map<String, List<String>> =
            DriverManager.getConnection(server.url, server.username, server.password).use { connection ->
                mapOf(
                    "upgrade_check" to "SELECT id, name, details, payload, at FROM upgrade_check ORDER BY id",
                    "api_key" to "SELECT id, prefix, sha256, created_at FROM api_key ORDER BY id",
                    "flyway_schema_history" to
                        "SELECT installed_rank, version, description, script, checksum, installed_on, success " +
                        "FROM flyway_schema_history ORDER BY installed_rank",
                    "settings" to
                        "SELECT coalesce(r.rolname, ''), coalesce(d.datname, ''), s.setconfig::text " +
                        "FROM pg_db_role_setting s LEFT JOIN pg_roles r ON r.oid = s.setrole " +
                        "LEFT JOIN pg_database d ON d.oid = s.setdatabase ORDER BY 1, 2",
                ).mapValues { (_, query) ->
                    connection.createStatement().executeQuery(query).use { rows ->
                        buildList {
                            while (rows.next()) {
                                add((1..rows.metaData.columnCount).joinToString("|") { rows.getString(it) })
                            }
                        }
                    }
                }
            }
    }
}

/**
 * The prepared cluster's own table, named once for the tests that change it, and a role of its own. The
 * cluster is made by a script and compared text for text as the server prints it, so that SQL stays a
 * string, as does making a role, which jOOQ's DSL doesn't express.
 */
private val UPGRADE_CHECK = DSL.table(DSL.name("upgrade_check"))
private val UPGRADE_CHECK_ID = DSL.field(DSL.name("id"), SQLDataType.BIGINT)
private val REPORTER = DSL.name("reporter")
