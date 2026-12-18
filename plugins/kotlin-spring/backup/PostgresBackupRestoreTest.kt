package {{package}}.backup

import {{package}}.Application
import {{package}}.database.Lease
import {{package}}.database.SwapStage
import com.zaxxer.hikari.HikariPoolMXBean
import {{package}}.localapi.ApiKeys
import {{package}}.localapi.TEST_SHELL_TOKEN
import {{package}}.localapi.TEST_UI_TOKEN
import {{package}}.localapi.localCaller
import java.io.ByteArrayInputStream
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.jooq.DSLContext
import org.jooq.SQLDialect
import org.jooq.impl.DSL
import org.jooq.impl.DSL.field
import org.jooq.impl.DSL.name
import org.jooq.impl.DSL.table
import org.jooq.impl.SQLDataType
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.builder.SpringApplicationBuilder
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.context.ConfigurableApplicationContext
import org.springframework.context.annotation.Bean
import org.springframework.context.event.EventListener
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity
import org.springframework.test.web.servlet.assertj.MockMvcTester
import org.springframework.test.web.servlet.setup.DefaultMockMvcBuilder
import org.springframework.web.context.WebApplicationContext
import tools.jackson.databind.json.JsonMapper

/**
 * Backing up and restoring the app's embedded PostgreSQL database through the shell's `GET` and `PUT
 * /api/backup` (skrymer-ai ADR 0039), on the PostgreSQL the app ships. This class's app keeps its
 * data in a folder of its own, since a restore replaces all of it; another app, started beside it on
 * a fresh folder, has one migration more, as a newer version of the app would. Every table a test
 * reads or writes it reaches through jOOQ's DSL; a restore replaces all the data, so each test sets
 * the whole of its notes table in its Given. [jdbc] runs only what the DSL can't express: the
 * functions, triggers and defaults a hostile backup carries, and reads of PostgreSQL's catalogs.
 */
@SpringBootTest(
    properties = [
        "app.data-dir=build/test-data/pg-backup",
        "app.backup.max-restore-size=1MB",
        "app.backup.staging-dir=build/test-data/pg-backup-staging",
    ],
)
@AutoConfigureMockMvc
class PostgresBackupRestoreTest {
    @Autowired
    lateinit var mvc: MockMvcTester

    @Autowired
    lateinit var jdbc: JdbcClient

    @Autowired
    lateinit var dsl: DSLContext

    @Autowired
    lateinit var backups: PostgresBackups

    @Autowired
    lateinit var lease: Lease

    private val json = JsonMapper()
    private val started = mutableListOf<ConfigurableApplicationContext>()

    @AfterEach
    fun stop() {
        started.forEach(ConfigurableApplicationContext::close)
        dsl.dropTableIfExists(BACKUP_TEST).execute()
    }

    @Test
    fun `a backup restores into a newer app on a fresh data folder, every table's rows with it, migrated`() {
        // Given rows in a table of the app's own and an API key, and its Flyway history
        seedNotes(dsl, "first", "second")
        val key = generate(mvc)
        val history = history(dsl)

        // When it is backed up, and the backup restored into a newer app on a fresh data folder, with the same table
        val backup = backUp(mvc)
        val newer = newerApp().also { seedNotes(it.getBean(DSLContext::class.java)) }
        val restored = restore(mvc(newer), backup)

        // Then the newer app has the rows, the key works there, and its history is the backup's, then its own migration
        assertThat(restored).hasStatusOk()
        val there = newer.getBean(DSLContext::class.java)
        assertThat(notes(there)).containsExactly("first", "second")
        assertThat(newer.getBean(ApiKeys::class.java).matches(key)).isTrue()
        assertThat(history(there)).startsWith(*history.toTypedArray()).hasSize(history.size + 1)
        assertThat(history(there).last()).isEqualTo("$NEWER_VERSION backup test true")
        assertThat(there.fetchCount(BACKUP_TEST)).isZero()
    }

    @Test
    fun `a backup from a newer version of the app is refused, saying so, and the data is unchanged`() {
        // Given a backup a newer app made, and rows in this app
        val backup = backUp(mvc(newerApp()))
        seedNotes(dsl, "kept")

        // When it is restored into this app
        val result = restore(mvc, backup)

        // Then it is refused as newer, the rows are still there, and nothing of the restore is left
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(detail(result)).contains("newer version of the app")
        assertThat(notes(dsl)).containsExactly("kept")
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `a file that isn't a whole PostgreSQL backup is refused, the data unchanged and nothing left behind`() {
        // Given rows in the app, a file of random bytes, and a backup cut short
        seedNotes(dsl, "kept")
        val random = ByteArray(BLOCK).also(java.util.Random(1)::nextBytes)
        val backup = backUp(mvc)
        val truncated = backup.copyOf(backup.size / 2)

        // When each is restored
        val results = listOf(random, truncated).map { restore(mvc, it) }

        // Then both are refused, one as no PostgreSQL backup and one as unrestorable, the rows kept and nothing left
        results.forEach { assertThat(it).hasStatus(UNPROCESSABLE) }
        assertThat(detail(results[0])).contains("not a PostgreSQL backup")
        assertThat(detail(results[1])).contains("nothing was changed")
        assertThat(notes(dsl)).containsExactly("kept")
        assertThat(STAGING.toFile().listFiles().orEmpty()).isEmpty()
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `a backup a newer PostgreSQL made, whose archive version this one can't read, is refused, saying so`() {
        // Given a backup whose archive header names a newer minor version of pg_dump's format
        val backup = backUp(mvc)
        backup[ARCHIVE_MINOR] = (backup[ARCHIVE_MINOR] + 1).toByte()

        // When it is restored
        val result = restore(mvc, backup)

        // Then it is refused as from a newer PostgreSQL
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(detail(result)).contains("newer version of PostgreSQL")
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `a body over the size limit is refused before it is read, or as it is read when its length isn't given`() {
        // Given a body one byte over the limit
        val big = ByteArray(LIMIT + 1)

        // When it is restored with its length, and handed over without one
        val declared = restore(mvc, big)
        val streamed = { backups.restore(ByteArrayInputStream(big), declaredLength = -1) }

        // Then both are refused as too large, and no staged file is left
        assertThat(declared).hasStatus(TOO_LARGE)
        assertThat(detail(declared)).contains("1MB")
        assertThatThrownBy { streamed() }.isInstanceOf(RestoreTooLarge::class.java)
        assertThat(STAGING.toFile().listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun `a restore the disk has too little room for is refused, saying how much it needs, and the data is unchanged`() {
        // Given a backup, then a disk with 1 MB free
        seedNotes(dsl, "backed up")
        val backup = backUp(mvc)
        seedNotes(dsl, "kept")
        val free = backups.freeSpace
        backups.freeSpace = { MB }

        // When it is restored
        val result = try {
            restore(mvc, backup)
        } finally {
            backups.freeSpace = free
        }

        // Then it is refused as out of room, and the rows are still there
        assertThat(result).hasStatus(INSUFFICIENT_STORAGE)
        assertThat(detail(result)).contains("needs about").contains("Free some space")
        assertThat(notes(dsl)).containsExactly("kept")
    }

    @Test
    fun `each restore first keeps the live data as a database of its own, the last three of them`() {
        // Given a backup, and no safety copy of an earlier test's
        lease.database.pruneSafetyCopies(0)
        val backup = backUp(mvc)

        // When it is restored four times, a row added before the last
        val copies = (1..RESTORES).map { restore ->
            if (restore == RESTORES) seedNotes(dsl, "before the last")
            val result = restore(mvc, backup)
            assertThat(result).hasStatusOk()
            json.readTree(result.response.contentAsString).get("safetyCopy").asString()
        }

        // Then the last three are kept, each named in its answer, the newest holding the row the last restore replaced
        val kept = lease.database.safetyCopies()
        assertThat(kept).hasSize(KEEP)
        val named = kept.map { "the database $it inside the app's PostgreSQL" }
        assertThat(copies.drop(1)).containsExactlyInAnyOrderElementsOf(named)
        assertThat(notes(dsl)).doesNotContain("before the last")
        assertThat(notesIn(kept.first())).contains("before the last")
    }

    @Test
    fun `a restore brings back the API key of the backup, refusing the one made after it`() {
        // Given a key, a backup, then a regenerated key
        val old = generate(mvc)
        val backup = backUp(mvc)
        val new = generate(mvc)

        // When the backup is restored
        assertThat(restore(mvc, backup)).hasStatusOk()

        // Then the backup's key is accepted again, and the later one refused
        assertThat(mvc.get().uri(HEALTH).with(localCaller(old))).hasStatusOk()
        assertThat(mvc.get().uri(HEALTH).with(localCaller(new))).hasStatus(UNAUTHORIZED)
    }

    @Test
    fun `what listens for a restore reads the restored data, through the app's own pool`() {
        // Given a row, a backup of it, then the row replaced
        seedNotes(dsl, "backed up")
        val backup = backUp(mvc)
        seedNotes(dsl, "after")
        reloads.clear()

        // When the backup is restored
        val result = restore(mvc, backup)

        // Then it went through, and the listener read the restored row from the database
        assertThat(result).hasStatusOk()
        assertThat(reloads).containsExactly(listOf("backed up"))
    }

    @Test
    fun `a restore that went through answers its safety copy though a listener then fails`() {
        // Given a backup, and a listener that fails
        seedNotes(dsl, "backed up")
        val backup = backUp(mvc)
        seedNotes(dsl, "after")
        failReload = true

        // When the backup is restored
        val result = try {
            restore(mvc, backup)
        } finally {
            failReload = false
        }

        // Then it answers its safety copy, and the data is the backup's
        assertThat(result).hasStatusOk()
        assertThat(json.readTree(result.response.contentAsString).get("safetyCopy").asString())
            .startsWith("the database before_restore_")
        assertThat(notes(dsl)).containsExactly("backed up")
    }

    @Test
    fun `a backup is a pg_dump archive, staged outside the data folder, the staged copy deleted once sent`() {
        // Given rows in the app
        seedNotes(dsl, "sent")

        // When it is backed up
        val result = mvc.get().uri(BACKUP).with(localCaller(TEST_SHELL_TOKEN)).exchange()

        // Then it is a custom-format archive, named backup.dump, staged in the staging folder, of which no copy is left
        assertThat(result).hasStatusOk()
        assertThat(result.response.getHeader("Content-Disposition")).contains("backup.dump")
        assertThat(result.response.contentAsByteArray.copyOf(MAGIC.length).decodeToString()).isEqualTo(MAGIC)
        assertThat(backups.stagingFile("backup").toAbsolutePath().parent).isEqualTo(STAGING.toAbsolutePath())
        assertThat(STAGING.toFile().listFiles().orEmpty()).isEmpty()
    }

    @Test
    fun `the shell can ask the size limit, the backup's extension and where safety copies go, before its dialogs`() {
        // Given the limit set to 1MB

        // When the shell asks for them
        val result = mvc.get().uri("$BACKUP/limits").with(localCaller(TEST_SHELL_TOKEN)).exchange()

        // Then the limit is answered in bytes, with the extension, and the safety copies placed in the app's PostgreSQL
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().extractingPath("$.maxRestoreSize").isEqualTo(LIMIT)
        assertThat(result).bodyJson().extractingPath("$.extension").isEqualTo("dump")
        assertThat(result).bodyJson().extractingPath("$.safetyCopies").asString().contains("PostgreSQL")
    }

    @Test
    fun `a backup whose data a newer migration fails on is refused, saying why, and the newer app is unchanged`() {
        // Given a backup with a table of the name the newer app's own migration creates
        dsl.createTable(BACKUP_TEST).column(BACKUP_TEST_ID).primaryKey(BACKUP_TEST_ID).execute()
        val backup = backUp(mvc)
        dsl.dropTable(BACKUP_TEST).execute()
        val newer = newerApp()
        val before = history(newer.getBean(DSLContext::class.java))

        // When it is restored into the newer app
        val result = restore(mvc(newer), backup)

        // Then the migration's failure is refused as such, and the newer app's history is as it was
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(detail(result)).contains("couldn't be brought up to this app's schema")
        assertThat(history(newer.getBean(DSLContext::class.java))).isEqualTo(before)
    }

    @Test
    fun `a backup with a function and trigger this app doesn't have is refused, naming them, the data unchanged`() {
        // Given a backup made with a SECURITY DEFINER function and a trigger calling it, then both dropped
        seedNotes(dsl, "kept")
        jdbc.sql(
            "CREATE FUNCTION sneaky() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER " +
                "AS 'BEGIN DELETE FROM api_key; RETURN NEW; END'",
        ).update()
        jdbc.sql(
            "CREATE TRIGGER sneaky_trigger AFTER INSERT ON backup_test_note FOR EACH ROW EXECUTE FUNCTION sneaky()",
        ).update()
        val backup = try {
            backUp(mvc)
        } finally {
            jdbc.sql("DROP FUNCTION sneaky() CASCADE").update()
        }

        // When it is restored
        val result = restore(mvc, backup)

        // Then it is refused, naming both, the rows are still there, and nothing of the restore is left
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(detail(result)).contains("sneaky()").contains("sneaky_trigger")
        assertThat(notes(dsl)).containsExactly("kept")
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `a backup whose column default runs code this app's doesn't is refused, naming the table`() {
        // Given a backup made with a default calling a function on a table, then the default dropped
        seedNotes(dsl, "kept")
        jdbc.sql(
            "ALTER TABLE backup_test_note " +
                "ADD COLUMN made_by TEXT DEFAULT pg_catalog.current_setting('application_name')",
        ).update()
        val backup = try {
            backUp(mvc)
        } finally {
            dsl.alterTable(NOTE).dropColumn(name("made_by")).execute()
        }

        // When it is restored
        val result = restore(mvc, backup)

        // Then it is refused, naming the table, the rows are still there, and nothing of the restore is left
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(detail(result)).contains("backup_test_note")
        assertThat(notes(dsl)).containsExactly("kept")
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `a backup whose SQL-standard function body differs from this app's is refused, naming the function`() {
        // Given a function with a BEGIN ATOMIC body, backed up, then given another body under the same signature
        seedNotes(dsl, "kept")
        jdbc.sql("CREATE FUNCTION note_count() RETURNS bigint LANGUAGE sql BEGIN ATOMIC SELECT 1; END").update()
        val backup = try {
            backUp(mvc)
        } finally {
            jdbc.sql("CREATE OR REPLACE FUNCTION note_count() RETURNS bigint LANGUAGE sql BEGIN ATOMIC SELECT 2; END")
                .update()
        }

        // When it is restored
        val result = try {
            restore(mvc, backup)
        } finally {
            jdbc.sql("DROP FUNCTION IF EXISTS note_count()").update()
        }

        // Then it is refused, naming the function, the rows are still there, and nothing of the restore is left
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(detail(result)).contains("note_count()")
        assertThat(notes(dsl)).containsExactly("kept")
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `a pool that can't be held is let go again, the restore refused as blocked and the data unchanged`() {
        // Given a backup, and a pool whose eviction fails once it is suspended
        seedNotes(dsl, "backed up")
        val backup = backUp(mvc)
        seedNotes(dsl, "kept")
        val pool = backups.pool
        backups.pool = { pool()?.let { real -> object : HikariPoolMXBean by real {
            override fun softEvictConnections(): Unit = error("eviction failed")
        } } }

        // When it is restored, and the pool asked for a connection
        val result = try {
            restore(mvc, backup)
        } finally {
            backups.pool = pool
        }
        val served = runCatching {
            CompletableFuture.supplyAsync { notes(dsl) }.get(SERVES_WITHIN, TimeUnit.SECONDS)
        }
        pool()?.resumePool()

        // Then it is refused as blocked, the pool served again at once, and nothing of the restore is left
        assertThat(result).hasStatus(CONFLICT)
        assertThat(served.getOrNull()).containsExactly("kept")
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `settings the staged database was given are cleared before its schema is read, so the check still compares`() {
        // Given a backup with a timestamp default, which pg_dump writes in its session's time zone, and a migration
        // step that leaves the staged database a statement timeout and another time zone
        seedNotes(dsl, "backed up")
        dsl.alterTable(NOTE).addColumn(NOTE_AT).execute()
        val backup = backUp(mvc)
        val migrate = backups.migrate
        backups.migrate = { staged ->
            migrate(staged)
            staged.connection.use { connection ->
                connection.createStatement().use { statement ->
                    statement.execute("ALTER DATABASE \"${connection.catalog}\" SET statement_timeout = 1")
                    statement.execute("ALTER DATABASE \"${connection.catalog}\" SET TimeZone = 'Pacific/Chatham'")
                }
            }
        }

        // When it is restored
        val result = try {
            restore(mvc, backup)
        } finally {
            backups.migrate = migrate
            dsl.alterTable(NOTE).dropColumnIfExists(NOTE_AT).execute()
        }

        // Then it goes through, and the live database has none of those settings
        assertThat(result).hasStatusOk()
        assertThat(notes(dsl)).containsExactly("backed up")
        assertThat(
            jdbc.sql(
                "SELECT count(*) FROM pg_db_role_setting WHERE setdatabase = " +
                    "(SELECT oid FROM pg_database WHERE datname = current_database()) " +
                    "AND array_to_string(setconfig, ',') ~ 'statement_timeout|TimeZone'",
            ).query(Int::class.java).single(),
        ).isZero()
    }

    @Test
    fun `a backup whose function body has more lines, starting as pg_dump's comments do, is refused, naming it`() {
        // Given a function whose dollar-quoted body has lines starting with -- and \, backed up, then without them
        seedNotes(dsl, "kept")
        jdbc.sql(
            """
            CREATE FUNCTION note_label() RETURNS text LANGUAGE plpgsql AS $$
            BEGIN
            -- a comment the check must see
            RETURN 'a
            \restrict b
            c';
            END
            $$
            """.trimIndent(),
        ).update()
        val backup = try {
            backUp(mvc)
        } finally {
            jdbc.sql(
                """
                CREATE OR REPLACE FUNCTION note_label() RETURNS text LANGUAGE plpgsql AS $$
                BEGIN
                RETURN 'a
                c';
                END
                $$
                """.trimIndent(),
            ).update()
        }

        // When it is restored
        val result = try {
            restore(mvc, backup)
        } finally {
            jdbc.sql("DROP FUNCTION IF EXISTS note_label()").update()
        }

        // Then it is refused, naming the function, the rows are still there, and nothing of the restore is left
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(detail(result)).contains("note_label()")
        assertThat(notes(dsl)).containsExactly("kept")
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `a swap that fails and is undone is refused as blocked, the data unchanged and nothing left`() {
        // Given a backup, and a swap that fails once the live database has been renamed aside
        seedNotes(dsl, "backed up")
        val backup = backUp(mvc)
        seedNotes(dsl, "kept")
        backups.swapCheckpoint = { if (it == SwapStage.LIVE_KEPT) error("the rename failed") }

        // When it is restored
        val result = try {
            restore(mvc, backup)
        } finally {
            backups.swapCheckpoint = {}
        }

        // Then it is refused as blocked, saying nothing was changed, the rows are still there, and nothing is left
        assertThat(result).hasStatus(CONFLICT)
        assertThat(detail(result)).contains("nothing was changed")
        assertThat(notes(dsl)).containsExactly("kept")
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `a staged database whose schema pg_dump can't read is refused as a backup that can't be checked`() {
        // Given a staged database's name pg_dump can't connect to
        val missing = "app_restore_000000000000"

        // When its schema is checked
        val refused = runCatching {
            ArchiveChecks.refuseForeignSchema(lease.database, missing) { backups.stagingFile(it) }
        }.exceptionOrNull()

        // Then the backup is refused, as a 422 refusal, not an error
        assertThat(refused).isInstanceOf(RestoreRefused::class.java).hasMessageContaining("couldn't be checked")
    }

    @Test
    fun `a backup with a statement only a superuser runs is refused, the restore's role being none`() {
        // Given a backup made with an event trigger, which only a superuser makes, then the trigger dropped
        seedNotes(dsl, "kept")
        jdbc.sql("CREATE FUNCTION watch_ddl() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN END'").update()
        jdbc.sql("CREATE EVENT TRIGGER watching ON ddl_command_start EXECUTE FUNCTION watch_ddl()").update()
        val backup = try {
            backUp(mvc)
        } finally {
            jdbc.sql("DROP FUNCTION watch_ddl() CASCADE").update()
        }

        // When it is restored
        val result = restore(mvc, backup)

        // Then pg_restore's failure is refused, saying why, the rows are still there, and nothing of it is left
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(detail(result)).contains("couldn't be restored").contains("superuser")
        assertThat(notes(dsl)).containsExactly("kept")
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `only the shell backs up and restores, the UI's token and the API key being refused`() {
        // Given a key, and a backup the shell made
        val key = generate(mvc)
        val backup = backUp(mvc)

        // When the UI's token and the key each ask for a backup and the limit, and send a restore
        val results = listOf(TEST_UI_TOKEN, key).flatMap { token ->
            listOf(
                mvc.get().uri(BACKUP).with(localCaller(token)).exchange(),
                mvc.get().uri("$BACKUP/limits").with(localCaller(token)).exchange(),
                mvc.put().uri(BACKUP).with(localCaller(token)).content(backup).exchange(),
            )
        }

        // Then each is forbidden
        results.forEach { assertThat(it).hasStatus(FORBIDDEN) }
    }

    /** A cache's reload on [DataRestored], as an app's would: it reads the notes from the database. */
    @TestConfiguration
    class ReloadingCache {
        @Bean
        fun reloader(dsl: DSLContext) = Reloader(dsl)
    }

    class Reloader(private val dsl: DSLContext) {
        @EventListener(DataRestored::class)
        fun reload() {
            check(!failReload) { "the reload failed" }
            reloads.add(notes(dsl))
        }
    }

    /** A newer version of the app, one migration ahead of this one, on a fresh data folder; stopped after the test. */
    private fun newerApp(): ConfigurableApplicationContext =
        SpringApplicationBuilder(Application::class.java)
            .run(
                "--app.data-dir=build/test-data/pg-backup-${UUID.randomUUID()}",
                "--spring.flyway.locations=classpath:db/migration,classpath:backup-test/migration",
            )
            .also(started::add)

    private fun mvc(context: ConfigurableApplicationContext) =
        MockMvcTester.from(context as WebApplicationContext) { builder ->
            builder.apply<DefaultMockMvcBuilder>(springSecurity()).build()
        }

    private fun backUp(mvc: MockMvcTester): ByteArray {
        val result = mvc.get().uri(BACKUP).with(localCaller(TEST_SHELL_TOKEN)).exchange()
        assertThat(result).hasStatusOk()
        assertThat(result).hasContentType("application/octet-stream")
        return result.response.contentAsByteArray
    }

    private fun restore(mvc: MockMvcTester, body: ByteArray) =
        mvc.put().uri(BACKUP).with(localCaller(TEST_SHELL_TOKEN)).content(body).exchange()

    private fun detail(result: org.springframework.test.web.servlet.assertj.MvcTestResult) =
        json.readTree(result.response.contentAsString).get("detail").asString()

    private fun generate(mvc: MockMvcTester): String {
        val result = mvc.post().uri("/api/auth/api-key").with(localCaller(TEST_SHELL_TOKEN)).exchange()
        assertThat(result).hasStatusOk()
        return json.readTree(result.response.contentAsString).get("key").asString()
    }

    /** The notes table holds exactly [bodies], in order: a restore replaces every table, so no test shares it. */
    private fun seedNotes(dsl: DSLContext, vararg bodies: String) {
        dsl.createTableIfNotExists(NOTE).column(NOTE_ID).column(NOTE_BODY).primaryKey(NOTE_ID).execute()
        dsl.deleteFrom(NOTE).execute()
        bodies.forEach { dsl.insertInto(NOTE, NOTE_BODY).values(it).execute() }
    }

    private fun history(dsl: DSLContext) =
        dsl.select(HISTORY_VERSION, HISTORY_DESCRIPTION, HISTORY_SUCCESS).from(HISTORY).orderBy(HISTORY_RANK)
            .fetch { (version, description, success) -> "$version $description $success" }

    /** What a refused restore would leave if it didn't clean up: staging databases and roles. */
    private fun leftovers() = jdbc.sql(
        "SELECT datname FROM pg_database WHERE starts_with(datname, 'app_restore_') " +
            "UNION ALL SELECT rolname FROM pg_roles WHERE starts_with(rolname, 'app_restore_')",
    ).query(String::class.java).list()

    /** The notes in [database], another than the live one read on a connection of its own. */
    private fun notesIn(database: String): List<String> {
        val server = lease.server
        val url = server.url.replaceAfterLast('/', database)
        return java.sql.DriverManager.getConnection(url, server.username, server.password)
            .use { connection -> notes(DSL.using(connection, SQLDialect.POSTGRES)) }
    }
}

/** What each reload on [DataRestored] read, and whether the next one fails. */
private val reloads = mutableListOf<List<String>>()
private var failReload = false

private fun notes(dsl: DSLContext): List<String> = dsl.select(NOTE_BODY).from(NOTE).orderBy(NOTE_ID).fetch(NOTE_BODY)

/**
 * The tables no class is generated for, named once: the test's own notes, which no migration creates
 * since a backup must carry a table the app's code doesn't know; the newer app's migration's table;
 * and Flyway's history.
 */
private val NOTE = table(name("backup_test_note"))
private val NOTE_ID = field(name("id"), SQLDataType.INTEGER.notNull().generatedAlwaysAsIdentity())
private val NOTE_BODY = field(name("body"), SQLDataType.CLOB.notNull())

private val AT_DEFAULT = OffsetDateTime.of(2026, 12, 13, 10, 0, 0, 0, ZoneOffset.UTC)

/** A timestamp default, which pg_dump writes in its session's time zone, inlined since DDL takes no bind values. */
private val NOTE_AT = field(
    name("at"),
    SQLDataType.TIMESTAMPWITHTIMEZONE.defaultValue(DSL.inline(AT_DEFAULT)),
)
private val BACKUP_TEST = table(name("backup_test"))
private val BACKUP_TEST_ID = field(name("id"), SQLDataType.INTEGER.notNull())
private val HISTORY = table(name("flyway_schema_history"))
private val HISTORY_RANK = field(name("installed_rank"), SQLDataType.INTEGER)
private val HISTORY_VERSION = field(name("version"), SQLDataType.VARCHAR)
private val HISTORY_DESCRIPTION = field(name("description"), SQLDataType.VARCHAR)
private val HISTORY_SUCCESS = field(name("success"), SQLDataType.BOOLEAN)

private val STAGING = java.nio.file.Path.of("build/test-data/pg-backup-staging")
private const val BACKUP = "/api/backup"
private const val HEALTH = "/api/actuator/health"
private const val NEWER_VERSION = "9999"
private const val MAGIC = "PGDMP"

/** The byte of a custom-format archive's header that holds its format's minor version: after "PGDMP" and the major. */
private const val ARCHIVE_MINOR = 6
private const val BLOCK = 4096
private const val LIMIT = 1024 * 1024
private const val MB = 1L shl 20
private const val RESTORES = 4
private const val KEEP = 3
private const val UNPROCESSABLE = 422
private const val CONFLICT = 409
private const val SERVES_WITHIN = 5L
private const val TOO_LARGE = 413
private const val INSUFFICIENT_STORAGE = 507
private const val FORBIDDEN = 403
private const val UNAUTHORIZED = 401
