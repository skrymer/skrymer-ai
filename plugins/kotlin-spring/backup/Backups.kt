package {{package}}.backup

import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import java.sql.DriverManager
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.UUID
import javax.sql.DataSource
import kotlin.io.path.deleteIfExists
import kotlin.io.path.listDirectoryEntries
import kotlin.random.Random
import org.flywaydb.core.Flyway
import org.slf4j.LoggerFactory
import org.sqlite.SQLiteConnection
import org.sqlite.core.Codes
import org.sqlite.core.DB
import org.springframework.boot.context.properties.EnableConfigurationProperties
import org.springframework.boot.jdbc.autoconfigure.DataSourceProperties
import org.springframework.context.ApplicationEventPublisher
import org.springframework.stereotype.Service

/** A restore refused for [message], a sentence the shell shows the user; the live data is untouched. */
class RestoreRefused(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** A restore another program's lock on the database stopped; the live data is untouched. */
class RestoreBlocked(message: String) : RuntimeException(message)

/** A restore whose body is over the size limit; the live data is untouched. */
class RestoreTooLarge(message: String) : RuntimeException(message)

/**
 * Backs up and restores the app's SQLite file while the app runs (skrymer-ai ADR 0035), through
 * SQLite's online backup API as sqlite-jdbc exposes it (`DB.backup` and `DB.restore`), copying every
 * page in one step (https://www.sqlite.org/c3ref/backup_finish.html). Every table is in it, a new
 * one included, with no code here. Never copy the file itself while the app runs: the copy can
 * catch it mid-write, and misses what the write-ahead log still holds.
 *
 * A backup reads the live file on a connection of its own, beside the pool's one, so the app keeps
 * serving: under the write-ahead log a reader never blocks the writer. Backups and uploads are staged
 * in the staging folder, the temporary folder unless set, which so needs room for one copy of the
 * data; the staged file is deleted once sent or restored.
 *
 * A restore opens the upload as an untrusted file ([UntrustedSqlite]), checks it is a whole SQLite
 * file with the live one's page size, refuses one from a newer version of the app, migrates an older
 * one, refusing it when a migration fails on its data, and refuses one with a trigger or view this
 * app's schema doesn't have. It then saves the live data in `backups/` beside the database, deleted
 * again when the restore fails, and copies the upload over the live file in one write transaction,
 * on the pool's one connection, held with no transaction open, so other requests wait rather than see
 * half of it. Anything that keeps the database's data in memory listens for [DataRestored],
 * published once that connection is back in the pool; once the data is replaced, a listener's
 * failure, or the pruning's to the last [KEEP] safety copies, is logged and the restore still
 * answers its safety copy.
 */
@Service
@EnableConfigurationProperties(BackupProperties::class)
class Backups(
    private val dataSource: DataSource,
    private val dataSourceProperties: DataSourceProperties,
    private val flyway: Flyway,
    private val properties: BackupProperties,
    private val events: ApplicationEventPublisher,
) {
    private val dataDir: Path = databaseFile(dataSourceProperties.determineUrl()).parent

    /** The largest file a restore takes, in bytes, which the shell checks a file against before uploading it. */
    val maxRestoreSize: Long get() = properties.maxRestoreSize.toBytes()

    /** A new file in the staging folder named for [what], for a backup or an upload on its way. */
    fun stagingFile(what: String): Path =
        Files.createDirectories(properties.stagingDir).resolve("$what-${UUID.randomUUID()}.db")

    /** Copies the live database to [target], on a connection of its own, while the app keeps serving. */
    fun backUpTo(target: Path) {
        DriverManager.getConnection(dataSourceProperties.determineUrl()).use { connection ->
            val code = connection.sqlite().backup(MAIN, target.toString(), null, SLEEP_MS, busyTries, ALL_PAGES)
            requireOk(code, "back up the data")
        }
    }

    /**
     * Replaces the live data with the SQLite file in [body], of [declaredLength] bytes or -1 when
     * unknown, once it has passed every check; answers the safety copy of the data it replaced.
     */
    fun restore(body: InputStream, declaredLength: Long): Path {
        if (declaredLength > maxRestoreSize) throw tooLarge()
        val staged = stagingFile("restore")
        try {
            stage(body, staged, maxRestoreSize)
            UploadChecks(dataSource, flyway).check(staged)
            val copy = dataSource.connection.use { connection -> replace(connection, staged) }
            // Once the pool's one connection is back, so a listener that reloads from the database gets it.
            runCatching { events.publishEvent(DataRestored) }
                .onFailure { log.error("The data was restored, but a listener of DataRestored failed", it) }
            pruneSafetyCopies()
            return copy
        } finally {
            SIDECARS.forEach { Path.of("$staged$it").deleteIfExists() }
        }
    }

    /** Writes [body] to [staged], refusing it once it passes [limit] bytes. */
    private fun stage(body: InputStream, staged: Path, limit: Long) {
        Files.newOutputStream(staged).use { out ->
            val buffer = ByteArray(BUFFER)
            var total = 0L
            var read = body.read(buffer)
            while (read >= 0) {
                total += read
                if (total > limit) throw tooLarge()
                out.write(buffer, 0, read)
                read = body.read(buffer)
            }
        }
    }

    /**
     * Saves the [live] data as a safety copy, then copies [staged] over it; deletes the copy when the
     * restore fails, so failed restores don't pile copies up.
     *
     * sqlite-jdbc's `restore` answers the error code of its connection to the staged file, never the
     * live one's (`Java_org_sqlite_core_NativeDB_restore` in NativeDB.c), and SQLite's backup API
     * leaves SQLITE_BUSY out of what `sqlite3_backup_finish` answers
     * (https://www.sqlite.org/c3ref/backup_finish.html), so a restore that another program's lock
     * stopped answers SQLITE_OK. A marker in the staged file's `user_version`, read back from the
     * live database, tells; the staged file's own value is then put back, a failure to do so logged, since
     * the data is replaced by then and its safety copy kept.
     */
    private fun replace(live: Connection, staged: Path): Path {
        val original = UntrustedSqlite(staged).connection.use { it.single("PRAGMA user_version").toInt() }
        val marker = generateSequence { Random.nextInt() }.first { it != original && it != userVersion(live) }
        UntrustedSqlite(staged).connection.use { it.run("PRAGMA user_version=$marker") }
        val copy = safetyCopy(live.sqlite())
        var restored = false
        try {
            val code = live.sqlite().restore(MAIN, staged.toString(), null, SLEEP_MS, busyTries, ALL_PAGES)
            requireOk(code, "restore the backup")
            if (userVersion(live) != marker) {
                throw RestoreBlocked("Another program held the database's lock, so nothing was restored. Try again.")
            }
            restored = true
        } finally {
            if (!restored) copy.deleteIfExists()
        }
        runCatching { live.run("PRAGMA user_version=$original") }
            .onFailure { log.error("The data was restored, but its user_version is still the marker {}", marker, it) }
        return copy
    }

    /** Saves the [live] data as backups/before-restore-<time>.db. */
    private fun safetyCopy(live: DB): Path {
        val folder = Files.createDirectories(dataDir.resolve(BACKUPS))
        val copy = folder.resolve("$SAFETY_PREFIX${STAMP.format(Instant.now())}.db")
        requireOk(live.backup(MAIN, copy.toString(), null, SLEEP_MS, busyTries, ALL_PAGES), "save the live data")
        return copy
    }

    /**
     * Keeps the last [KEEP] safety copies, once a restore went through, so a failed one pushes none
     * out; one that can't be deleted is logged and left, and deleted on a later restore.
     */
    private fun pruneSafetyCopies() =
        runCatching { dataDir.resolve(BACKUPS).listDirectoryEntries("$SAFETY_PREFIX*.db") }
            .getOrDefault(emptyList())
            .sortedDescending()
            .drop(KEEP)
            .forEach { old ->
                runCatching { Files.delete(old) }
                    .onFailure { log.warn("Couldn't delete the old safety copy {}", old, it) }
            }

    private val busyTries get() = properties.busyRetries

    private fun tooLarge() =
        RestoreTooLarge("The file is over the ${readable(maxRestoreSize)} limit.")

    private companion object {
        val log = LoggerFactory.getLogger(Backups::class.java)
        const val MAIN = "main"
        const val BACKUPS = "backups"
        const val SAFETY_PREFIX = "before-restore-"
        const val KEEP = 3
        const val BUFFER = 64 * 1024

        /** Every page in one sqlite3_backup_step: a negative count copies all that remain. */
        const val ALL_PAGES = -1

        /** How long to wait between tries when the source or destination is locked (SQLITE_BUSY). */
        const val SLEEP_MS = 100

        val SIDECARS = listOf("", "-wal", "-shm", "-journal")
        val STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("uuuuMMdd-HHmmss-SSSSSS").withZone(ZoneOffset.UTC)
    }
}

private const val KIB = 1024L

/** Fails naming [what] when a backup-API call answered [code] rather than SQLITE_OK. */
private fun requireOk(code: Int, what: String) =
    check(code == Codes.SQLITE_OK) { "Couldn't $what: SQLite answered $code." }

/** The sqlite-jdbc database behind a connection, the pool's proxy included, whose backup API it calls. */
private fun Connection.sqlite(): DB = unwrap(SQLiteConnection::class.java).database

/** The database's `PRAGMA user_version`. */
private fun userVersion(connection: Connection): Int = connection.single("PRAGMA user_version").toInt()

/** [bytes] in the largest of GB, MB and KB that divides them, else in bytes. */
private fun readable(bytes: Long): String =
    listOf("GB" to KIB * KIB * KIB, "MB" to KIB * KIB, "KB" to KIB)
        .firstOrNull { (_, unit) -> bytes % unit == 0L }
        ?.let { (name, unit) -> "${bytes / unit}$name" }
        ?: "${bytes}B"
