package {{package}}.backup

import {{package}}.database.ArchiveRefused
import {{package}}.database.Lease
import {{package}}.database.SwapStage
import {{package}}.database.SwapUndone
import com.zaxxer.hikari.HikariDataSource
import com.zaxxer.hikari.HikariPoolMXBean
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path
import java.time.Duration
import java.util.UUID
import javax.sql.DataSource
import kotlin.io.path.deleteIfExists
import org.flywaydb.core.Flyway
import org.slf4j.LoggerFactory
import org.springframework.boot.context.properties.EnableConfigurationProperties
import org.springframework.context.ApplicationEventPublisher
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.springframework.stereotype.Service

/**
 * Backs up and restores the app's embedded PostgreSQL database while the app runs (skrymer-ai ADR
 * 0039), through the bundled `pg_dump` and `pg_restore` that the server's [lease] runs
 * ([database's AppDatabase][Lease.database]), never psql, nor a dump in plain SQL.
 *
 * A backup is `pg_dump --format=custom` of the live database, staged in the staging folder, which so
 * needs room for one compressed copy of the data: pg_dump reads one snapshot, so the app keeps serving
 * and writing meanwhile.
 *
 * A restore stages the upload, refuses what isn't a custom-format archive pg_restore can read, one
 * from a newer PostgreSQL among them, and one the disk lacks room for; restores it into a staging
 * database as a role that is no superuser; migrates it with the app's own Flyway as that role,
 * refusing one from a newer version of the app as SQLite's restore does ([migrateStaged]); refuses
 * one whose schema, migrated, isn't the live database's to the letter, so it brings no function,
 * trigger, default or other code the app doesn't have ([ArchiveChecks]); then gives it to the app's
 * user and swaps it in by renames, the app's pool held off the live database meanwhile, keeping the
 * live one as the safety copy, the last [KEEP] of them. Anything that keeps the database's data in
 * memory listens for [DataRestored], published once the pool is serving the restored database; once
 * the data is replaced, a listener's failure, or the pruning's, is logged and the restore still
 * answers.
 */
@Service
@EnableConfigurationProperties(BackupProperties::class)
class PostgresBackups(
    private val dataSource: DataSource,
    private val lease: Lease,
    private val flyway: Flyway,
    private val properties: BackupProperties,
    private val events: ApplicationEventPublisher,
) : Backups {
    override val maxRestoreSize: Long get() = properties.maxRestoreSize.toBytes()

    /** A custom-format archive, `.dump` as pg_dump's documentation names one; no media type is registered for it. */
    override val format = BackupFormat("dump", "application/octet-stream", "as a database inside the app's PostgreSQL")

    /** The free space, in bytes, where the staging database goes; the tests replace it. */
    internal var freeSpace: () -> Long = { lease.database.freeSpace() }

    /** The app's pool, which a swap holds; the tests replace it. */
    internal var pool: () -> HikariPoolMXBean? = { dataSource.unwrap(HikariDataSource::class.java).hikariPoolMXBean }

    /** Migrates the staged database, given as its restore role's; the tests replace it. */
    internal var migrate: (DataSource) -> Unit = { staged -> migrateStaged(flyway, staged) }

    /** Told each stage of the swap; the tests replace it. */
    internal var swapCheckpoint: (SwapStage) -> Unit = {}

    override fun stagingFile(what: String): Path =
        Files.createDirectories(properties.stagingDir).resolve("$what-${UUID.randomUUID()}.dump")

    @Synchronized
    override fun backUpTo(target: Path) = lease.database.dump(target)

    /** Replaces the live database with the archive in [body] once it passes every check; answers its safety copy. */
    @Synchronized
    override fun restore(body: InputStream, declaredLength: Long): String {
        val staged = stagingFile("restore")
        try {
            stageUpload(body, declaredLength, staged, maxRestoreSize)
            refuseWhatIsNoArchive(staged)
            refuseWithoutRoom(Files.size(staged))
            val database = lease.database
            val restored = try {
                database.stage(staged)
            } catch (refused: ArchiveRefused) {
                refuse(refused.message.orEmpty(), refused)
            }
            val kept = restored.use {
                val asRestorer = DriverManagerDataSource(restored.url, restored.username, restored.password)
                migrate(asRestorer)
                restored.seal()
                ArchiveChecks.refuseForeignSchema(database, restored.name, ::stagingFile)
                restored.adopt()
                try {
                    restored.swapIn(::pausePool, swapCheckpoint)
                } catch (undone: SwapUndone) {
                    throw RestoreBlocked("${undone.message} Try again.", undone)
                }
            }
            runCatching { events.publishEvent(DataRestored) }
                .onFailure { log.error("The data was restored, but a listener of DataRestored failed", it) }
            runCatching { database.pruneSafetyCopies(KEEP) }
                .onFailure { log.warn("Couldn't drop the old safety copies", it) }
            return "the database $kept inside the app's PostgreSQL"
        } finally {
            staged.deleteIfExists()
        }
    }

    /** Refuses [staged] unless it starts as pg_dump's custom format does: "PGDMP" (pg_backup_archiver.c, WriteHead). */
    private fun refuseWhatIsNoArchive(staged: Path) {
        val header = Files.newInputStream(staged).use { it.readNBytes(MAGIC.size) }
        if (!header.contentEquals(MAGIC)) refuse("The file is not a PostgreSQL backup of this app.")
    }

    /**
     * Refuses an archive of [size] bytes when the cluster's disk has too little room to restore it:
     * pg_dump compresses, so the restored database, its indexes and the write-ahead log the restore
     * writes before a checkpoint recycles it take several times the archive.
     */
    private fun refuseWithoutRoom(size: Long) {
        val needed = ROOM_PER_BYTE * size + SLACK
        val free = freeSpace()
        if (free < needed) {
            throw RestoreNoRoom(
                "Restoring this backup needs about ${needed / MB} MB free on the disk the app keeps its data on, " +
                    "and it has ${free / MB} MB. Free some space, then restore it.",
            )
        }
    }

    /**
     * Holds the app's pool off the live database while the swap renames it, until the answer is
     * closed: suspended, a request waiting for a connection, with no timeout, rather than failing
     * (HikariCP's allowPoolSuspension, https://github.com/brettwooldridge/HikariCP); its idle
     * connections closed, and those in use closed as they are given back. The pool's counters are for
     * monitoring alone, so the wait for those in use is a courtesy: the swap ends any session left.
     */
    private fun pausePool(): AutoCloseable {
        val pool = pool() ?: return AutoCloseable {}
        pool.suspendPool()
        // Suspended, the pool is let go again on any failure, so no request waits on it for ever.
        runCatching {
            pool.softEvictConnections()
            val deadline = System.nanoTime() + GIVE_BACK.toNanos()
            while (pool.activeConnections > 0 && System.nanoTime() < deadline) Thread.sleep(POLL.toMillis())
        }.onFailure { failure ->
            runCatching { pool.resumePool() }.onFailure(failure::addSuppressed)
            if (failure is InterruptedException) Thread.currentThread().interrupt()
            throw RestoreBlocked(
                "The app couldn't hold its connections off the database, so nothing was changed: ${failure.message}. " +
                    "Try again.",
                failure,
            )
        }
        return AutoCloseable {
            try {
                pool.softEvictConnections()
            } finally {
                pool.resumePool()
            }
        }
    }

    private companion object {
        val log = LoggerFactory.getLogger(PostgresBackups::class.java)
        const val KEEP = 3
        const val MB = 1L shl 20

        /** The room a restore needs per byte of the compressed archive, and a margin besides. */
        const val ROOM_PER_BYTE = 4L
        const val SLACK = 64 * MB
        val GIVE_BACK: Duration = Duration.ofSeconds(5)
        val POLL: Duration = Duration.ofMillis(20)
        val MAGIC = "PGDMP".toByteArray(Charsets.US_ASCII)
    }
}
