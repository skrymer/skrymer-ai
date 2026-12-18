package {{package}}.backup

import {{package}}.Application
import {{package}}.jooq.tables.references.API_KEY
import {{package}}.localapi.ApiKeys
import {{package}}.localapi.TEST_SHELL_TOKEN
import {{package}}.localapi.TEST_UI_TOKEN
import {{package}}.localapi.localCaller
import java.io.ByteArrayInputStream
import java.nio.file.Files
import java.nio.file.Path
import java.sql.DriverManager
import java.util.UUID
import kotlin.io.path.listDirectoryEntries
import kotlin.io.path.name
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
import org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity
import org.springframework.test.web.servlet.assertj.MockMvcTester
import org.springframework.test.web.servlet.setup.DefaultMockMvcBuilder
import org.springframework.web.context.WebApplicationContext
import tools.jackson.databind.json.JsonMapper

/**
 * Backing up and restoring the app's SQLite file through the shell's `GET` and `PUT /api/backup`
 * (skrymer-ai ADR 0035). This class's app keeps its data in a folder of its own, since a restore
 * replaces all of it; another app, started beside it on a fresh folder, has one migration more, as a
 * newer version of the app would. A backup on its way out is staged in a folder of the test's own,
 * and a restore waits for a lock once, so a test that holds one fails it in seconds. Every table a
 * test reads or writes it reaches through jOOQ's DSL; a restore replaces all the data, so each test
 * sets the whole of its notes table in its Given.
 */
@SpringBootTest(
    properties = [
        "app.data-dir=build/test-data/backup",
        "app.backup.max-restore-size=1MB",
        "app.backup.staging-dir=build/test-data/backup-staging",
        "app.backup.busy-retries=1",
    ],
)
@AutoConfigureMockMvc
class BackupRestoreTest {
    @Autowired
    lateinit var mvc: MockMvcTester

    @Autowired
    lateinit var dsl: DSLContext

    @Autowired
    lateinit var backups: Backups

    private val json = JsonMapper()
    private val started = mutableListOf<ConfigurableApplicationContext>()

    @AfterEach
    fun stop() = started.forEach(ConfigurableApplicationContext::close)

    @Test
    fun `a backup restores into a newer app on a fresh data folder, every table's rows with it, migrated`() {
        // Given rows in a table of the app's own and an API key, and its Flyway history
        seedNotes(dsl, "first", "second")
        val key = generate(mvc)
        val history = history(dsl)

        // When it is backed up, and the backup restored into a newer app on a fresh data folder
        val backup = backUp(mvc)
        val newer = newerApp()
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

        // Then it is refused as newer, and the rows are still there
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(result).bodyJson().extractingPath("$.detail").asString().contains("newer version of the app")
        assertThat(notes(dsl)).containsExactly("kept")
    }

    @Test
    fun `a file that isn't a whole SQLite database is refused, the data unchanged and nothing left behind`() {
        // Given rows in the app, a file of random bytes, and a backup cut short
        seedNotes(dsl, "kept")
        val random = ByteArray(PAGE * 4).also(java.util.Random(1)::nextBytes)
        val truncated = backUp(mvc).copyOf(PAGE * 2)

        // When each is restored
        val results = listOf(random, truncated).map { restore(mvc, it) }

        // Then both are refused, one as no SQLite file and one as damaged, the rows kept and no staged file left
        results.forEach { assertThat(it).hasStatus(UNPROCESSABLE) }
        assertThat(results[0]).bodyJson().extractingPath("$.detail").asString().contains("not a SQLite database")
        assertThat(results[1]).bodyJson().extractingPath("$.detail").asString().contains("damaged")
        assertThat(notes(dsl)).containsExactly("kept")
        assertThat(DATA.listDirectoryEntries("restore-*")).isEmpty()
    }

    @Test
    fun `a SQLite file with another page size is refused, since the live database's write-ahead log can't take it`() {
        // Given a SQLite file with 8 KiB pages, where the app's have 4 KiB
        val other = Files.createTempFile(DATA, "other", ".db")
        DriverManager.getConnection("jdbc:sqlite:$other").use { connection ->
            connection.createStatement().use { it.execute("PRAGMA page_size=8192") }
            DSL.using(connection, SQLDialect.SQLITE).createTable(PAGE_SIZE_PROBE).column(PAGE_SIZE_PROBE_X).execute()
        }

        // When it is restored
        val result = restore(mvc, Files.readAllBytes(other))

        // Then it is refused, naming both page sizes
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(result).bodyJson().extractingPath("$.detail").asString().contains("8192").contains("4096")
        Files.delete(other)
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
        assertThat(declared).bodyJson().extractingPath("$.detail").asString().contains("1MB")
        assertThatThrownBy { streamed() }.isInstanceOf(RestoreTooLarge::class.java)
        assertThat(DATA.listDirectoryEntries("restore-*")).isEmpty()
    }

    @Test
    fun `each restore first saves the live data in backups, keeping the last three`() {
        // Given a backup, and the data folder's earlier safety copies gone
        DATA.resolve("backups").toFile().deleteRecursively()
        val backup = backUp(mvc)

        // When it is restored four times, a row added before the last
        val copies = (1..RESTORES).map { restore ->
            if (restore == RESTORES) seedNotes(dsl, "before the last")
            val result = restore(mvc, backup)
            assertThat(result).hasStatusOk()
            json.readTree(result.response.contentAsString).get("safetyCopy").asString()
        }

        // Then three copies are kept, the last three, and the newest holds the row the last restore replaced
        val kept = DATA.resolve("backups").listDirectoryEntries("before-restore-*.db").map { it.toAbsolutePath() }
        assertThat(kept).containsExactlyInAnyOrderElementsOf(copies.drop(1).map { Path.of(it).toAbsolutePath() })
        assertThat(notes(dsl)).doesNotContain("before the last")
        DriverManager.getConnection("jdbc:sqlite:${copies.last()}").use { connection ->
            assertThat(notes(DSL.using(connection, SQLDialect.SQLITE))).contains("before the last")
        }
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
    fun `what listens for a restore reads the restored data, the pool's one connection given back first`() {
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
    fun `a backup is staged outside the data folder and the staged copy is deleted once sent`() {
        // Given rows in the app
        seedNotes(dsl, "sent")

        // When it is backed up
        val backup = backUp(mvc)

        // Then the backup holds them, staged in the staging folder, and neither folder keeps a copy
        assertThat(backup.size).isGreaterThan(PAGE)
        assertThat(backups.stagingFile("backup").toAbsolutePath()).hasParentRaw(STAGING.toAbsolutePath())
        assertThat(STAGING.toFile().listFiles().orEmpty()).isEmpty()
        assertThat(DATA.listDirectoryEntries("backup-*")).isEmpty()
    }

    @Test
    fun `the shell can ask the size limit, the backup's extension and where safety copies go, before its dialogs`() {
        // Given the limit set to 1MB

        // When the shell asks for them
        val result = mvc.get().uri("$BACKUP/limits").with(localCaller(TEST_SHELL_TOKEN)).exchange()

        // Then the limit is answered in bytes, with the extension, and the safety copies placed in the backups folder
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().extractingPath("$.maxRestoreSize").isEqualTo(LIMIT)
        assertThat(result).bodyJson().extractingPath("$.extension").isEqualTo("db")
        assertThat(result).bodyJson().extractingPath("$.safetyCopies").asString()
            .isEqualTo("in ${DATA.resolve("backups").toAbsolutePath()}")
    }

    @Test
    fun `a backup whose data a newer migration fails on is refused, saying why, and the newer app is unchanged`() {
        // Given a backup with a table of the name the newer app's own migration creates
        dsl.createTableIfNotExists(BACKUP_TEST).column(BACKUP_TEST_ID).primaryKey(BACKUP_TEST_ID).execute()
        val backup = backUp(mvc)
        dsl.dropTable(BACKUP_TEST).execute()
        val newer = newerApp()
        val before = history(newer.getBean(DSLContext::class.java))

        // When it is restored into the newer app
        val result = restore(mvc(newer), backup)

        // Then the migration's failure is refused as such, and the newer app's history is as it was
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(result).bodyJson().extractingPath("$.detail").asString()
            .contains("couldn't be brought up to this app's schema")
        assertThat(history(newer.getBean(DSLContext::class.java))).isEqualTo(before)
        assertThat(newer.getBean(Backups::class.java)).isNotNull()
    }

    @Test
    fun `a backup with a trigger or view this app doesn't have is refused, naming them, and the data is unchanged`() {
        // Given a backup with a trigger and a view added, and a row in the app
        val file = Files.createTempFile(DATA, "foreign", ".db")
        Files.write(file, backUp(mvc))
        DriverManager.getConnection("jdbc:sqlite:$file").use { connection ->
            connection.createStatement().use {
                it.execute("CREATE TRIGGER sneaky AFTER INSERT ON api_key BEGIN DELETE FROM api_key; END")
            }
            DSL.using(connection, SQLDialect.SQLITE).createView(name("peek")).`as`(DSL.selectFrom(API_KEY)).execute()
        }
        seedNotes(dsl, "kept")

        // When it is restored
        val result = restore(mvc, Files.readAllBytes(file))

        // Then it is refused, naming both, and the rows are still there
        assertThat(result).hasStatus(UNPROCESSABLE)
        assertThat(result).bodyJson().extractingPath("$.detail").asString().contains("sneaky").contains("peek")
        assertThat(notes(dsl)).containsExactly("kept")
        Files.delete(file)
    }

    @Test
    fun `an uploaded file is opened with its schema untrusted, so its triggers and views run no unaudited function`() {
        // Given any SQLite file
        val file = Files.createTempFile(DATA, "untrusted", ".db")

        // When it is opened as an upload is
        val settings = UntrustedSqlite(file).connection.use { connection ->
            listOf("trusted_schema", "cell_size_check").map { pragma ->
                connection.createStatement().use { it.executeQuery("PRAGMA $pragma").use { rows -> rows.getInt(1) } }
            }
        }

        // Then its schema is untrusted, and every cell's size checked as it is read
        assertThat(settings).containsExactly(0, 1)
        Files.delete(file)
    }

    @Test
    fun `a restore another program's lock stops is refused, not claimed, and deletes its safety copy`() {
        // Given a backup, and another connection holding the live database's write lock
        DATA.resolve("backups").toFile().deleteRecursively()
        seedNotes(dsl, "kept")
        val backup = backUp(mvc)
        seedNotes(dsl, "live")

        // When it is restored while the lock is held
        val result = DriverManager.getConnection("jdbc:sqlite:${DATA.resolve("app.db")}").use { locker ->
            // sqlite-jdbc commits a BEGIN of its own in auto-commit mode, so the lock is a write left open
            locker.autoCommit = false
            DSL.using(locker, SQLDialect.SQLITE).insertInto(NOTE, NOTE_BODY).values("locking").execute()
            restore(mvc, backup).also { locker.rollback() }
        }

        // Then it is refused as blocked, no safety copy is left, and the live rows are untouched
        assertThat(result).hasStatus(CONFLICT)
        assertThat(result).bodyJson().extractingPath("$.detail").asString().contains("nothing was restored")
        assertThat(DATA.resolve("backups").toFile().listFiles().orEmpty()).isEmpty()
        assertThat(notes(dsl)).containsExactly("live")
    }

    @Test
    fun `a restore that went through answers its safety copy though a listener or the pruning then fails`() {
        // Given a backup, a listener that fails, and the oldest of four safety copies one that can't be deleted
        seedNotes(dsl, "backed up")
        val backup = backUp(mvc)
        seedNotes(dsl, "after")
        val backups = Files.createDirectories(DATA.resolve("backups"))
        val stuck = backups.resolve("before-restore-00000000-000000-000000.db")
        Files.createDirectories(stuck.resolve("in-the-way"))
        (1..KEEP).forEach { Files.createFile(backups.resolve("before-restore-00000000-000000-00000$it.db")) }
        failReload = true

        // When the backup is restored again
        val result = try {
            restore(mvc, backup)
        } finally {
            failReload = false
        }

        // Then it answers the new safety copy, and the data is the backup's
        assertThat(result).hasStatusOk()
        val safetyCopy = json.readTree(result.response.contentAsString).get("safetyCopy").asString()
        assertThat(safetyCopy).contains("before-restore-")
        assertThat(notes(dsl)).containsExactly("backed up")
        assertThat(stuck).exists()
        stuck.toFile().deleteRecursively()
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
                "--app.data-dir=build/test-data/backup-${UUID.randomUUID()}",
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
        assertThat(result).hasContentType("application/vnd.sqlite3")
        return result.response.contentAsByteArray
    }

    private fun restore(mvc: MockMvcTester, body: ByteArray) =
        mvc.put().uri(BACKUP).with(localCaller(TEST_SHELL_TOKEN)).content(body).exchange()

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
}

/** What each reload on [DataRestored] read, and whether the next one fails. */
private val reloads = mutableListOf<List<String>>()
private var failReload = false

private fun notes(dsl: DSLContext): List<String> = dsl.select(NOTE_BODY).from(NOTE).orderBy(NOTE_ID).fetch(NOTE_BODY)

/**
 * The tables no class is generated for, named once: the test's own notes, which no migration creates
 * since a backup must carry a table the app's code doesn't know; the newer app's migration's table;
 * the table that makes another page size stick in a file of the test's own; and Flyway's history.
 */
private val NOTE = table(name("backup_test_note"))
private val NOTE_ID = field(name("id"), SQLDataType.INTEGER.notNull().generatedByDefaultAsIdentity())
private val NOTE_BODY = field(name("body"), SQLDataType.CLOB.notNull())
private val BACKUP_TEST = table(name("backup_test"))
private val BACKUP_TEST_ID = field(name("id"), SQLDataType.INTEGER.notNull())
private val PAGE_SIZE_PROBE = table(name("t"))
private val PAGE_SIZE_PROBE_X = field(name("x"), SQLDataType.INTEGER)
private val HISTORY = table(name("flyway_schema_history"))
private val HISTORY_RANK = field(name("installed_rank"), SQLDataType.INTEGER)
private val HISTORY_VERSION = field(name("version"), SQLDataType.VARCHAR)
private val HISTORY_DESCRIPTION = field(name("description"), SQLDataType.VARCHAR)
private val HISTORY_SUCCESS = field(name("success"), SQLDataType.BOOLEAN)

private val DATA = Path.of("build/test-data/backup")
private val STAGING = Path.of("build/test-data/backup-staging")
private const val BACKUP = "/api/backup"
private const val HEALTH = "/api/actuator/health"
private const val NEWER_VERSION = "9999"
private const val PAGE = 4096
private const val LIMIT = 1024 * 1024
private const val RESTORES = 4
private const val KEEP = 3
private const val UNPROCESSABLE = 422
private const val TOO_LARGE = 413
private const val FORBIDDEN = 403
private const val UNAUTHORIZED = 401
private const val CONFLICT = 409
