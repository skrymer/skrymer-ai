package {{package}}.database

import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import java.security.SecureRandom
import java.sql.Connection
import java.sql.DriverManager
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Base64
import java.util.HexFormat
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import kotlin.io.path.deleteIfExists
import kotlin.io.path.exists
import kotlin.io.path.readLines
import org.slf4j.LoggerFactory

/** The stages of a restore's swap, in order, each reached once the work before it is done. */
enum class SwapStage {
    /** The swap's marker is written; nothing is renamed yet. */
    MARKED,

    /** The live database is renamed to its safety copy's name; the restored one not yet to the live name. */
    LIVE_KEPT,

    /** The restored database has the live name; the marker is still there. */
    SWAPPED,
}

/** An archive pg_restore can't restore, or not into this app's PostgreSQL, saying why; nothing live was touched. */
class ArchiveRefused(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** A swap that failed before the restored database had the live name, and was undone: the live data is as it was. */
class SwapUndone(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/**
 * The app's database on its running [server], as backup and restore use it (skrymer-ai ADR 0039): the
 * bundled `pg_dump` and `pg_restore` of [postgres] run against it under the no-progress watchdog
 * (ADR 0038), each given its password through a passfile only the user reads, never its command line.
 *
 * A restore never touches the live database until its swap: the archive is restored into a staging
 * database, `app_restore_<n>`, owned by a role of the same name made for it, with no superuser,
 * CREATEDB, CREATEROLE, replication or row-security bypass, so whatever SQL a crafted archive carries
 * runs with no more than the right to make objects in its own database. Adopted by the app's user
 * once the caller has checked it, it is swapped in by two renames on a connection to `template1`,
 * since a database can't be renamed while anyone is connected to it, and the live one is kept as the
 * safety copy `before_restore_<UTC time>`. A marker in [EmbeddedPostgres.home], written atomically
 * before the first rename, lets the next start finish a swap an app died in.
 */
class AppDatabase internal constructor(
    private val postgres: EmbeddedPostgres,
    private val server: EmbeddedPostgres.Server,
) {
    private val home = postgres.home
    private val log = home.resolve(LOG)
    private val marker = home.resolve(MARKER)
    private val passfile = home.resolve(PASSFILE)

    /** The free space, in bytes, of the disk the cluster is on, which a restore's staging database fills. */
    fun freeSpace(): Long = postgres.options.freeSpace(home)

    /**
     * Dumps [database], the live one unless named, into [target] while the app keeps serving: all of
     * it in pg_dump's custom format, compressed; or, with [schemaOnly], its schema alone as SQL, with
     * no owner or grant, to compare one database's schema with another's. pg_dump reads the catalogs
     * with a search_path of its own, empty, so a database's settings or objects can't change what it
     * reads (https://www.postgresql.org/support/security/CVE-2018-1058/).
     */
    fun dump(target: Path, database: String = EmbeddedPostgres.DATABASE, schemaOnly: Boolean = false) {
        Files.writeString(log, "")
        // Verbose, pg_dump logs its progress, but a plain dump would carry each object's OID and the time.
        val format = if (schemaOnly) SCHEMA_ONLY else listOf("--format=custom", "--verbose")
        // A schema compared to another's is written under the same session settings, whatever its database's.
        val environment = if (schemaOnly) mapOf("PGOPTIONS" to PINNED) else emptyMap()
        withPassfile(EmbeddedPostgres.USER, server.password) {
            postgres.runTool(
                "pg_dump", server, EmbeddedPostgres.USER, passfile, log,
                format + listOf("--file=$target", database), environment,
            ) { Tools.sizeOf(target) }
        }
    }

    /**
     * Restores [archive] into a new staging database, owned by a new role that is no superuser, as
     * that role, in one transaction, its objects owned by the role and no grant restored; refuses an
     * archive pg_restore can't read or restore with [ArchiveRefused], dropping both. The caller checks
     * the staged database, then [Staged.adopt]s and [Staged.swapIn]s it, or closes it.
     */
    fun stage(archive: Path): Staged {
        Files.writeString(log, "")
        refuseUnreadable(archive)
        val name = STAGING_PREFIX + HexFormat.of().formatHex(ByteArray(SUFFIX_BYTES).also(RANDOM::nextBytes))
        val password = HexFormat.of().formatHex(ByteArray(PASSWORD_BYTES).also(RANDOM::nextBytes))
        val staged = Staged(name, password)
        var restored = false
        try {
            maintenance { connection ->
                connection.run(
                    "CREATE ROLE $name LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT",
                )
                setPassword(connection, name, password)
                connection.run("CREATE DATABASE $name OWNER $name TEMPLATE template0")
            }
            withPassfile(name, password) {
                postgres.runTool("pg_restore", server, name, passfile, log, RESTORE + "--dbname=$name" + "$archive") {
                    Tools.sizeOf(staged.directory)
                }
            }
            restored = true
        } catch (failure: ToolFailed) {
            throw ArchiveRefused(refusal(log, "couldn't be restored"), failure)
        } catch (stopped: EmbeddedPostgresException) {
            throw ArchiveRefused("The backup couldn't be restored, so nothing was changed: ${stopped.message}", stopped)
        } finally {
            if (!restored) staged.close()
        }
        return staged
    }

    /** The safety copies earlier restores kept, newest first. */
    fun safetyCopies(): List<String> =
        maintenance { databases(it) }.filter { it.startsWith(KEPT_PREFIX) }.sortedDescending()

    /** Drops every safety copy but the newest [keep]. */
    fun pruneSafetyCopies(keep: Int) {
        val old = safetyCopies().drop(keep)
        if (old.isEmpty()) return
        maintenance { connection -> old.forEach { connection.run("DROP DATABASE $it WITH (FORCE)") } }
    }

    /**
     * Finishes a restore's swap an app died in, on the start after it, before any connection to the
     * live database: once the marker is written, the restored database was checked and adopted, so
     * the swap is taken through from wherever it stopped, and the live database's safety copy kept.
     * Then drops what a restore that died before its swap left: its staging databases and roles. An
     * upgrade runs it on the old major's server before it dumps the live database.
     */
    internal fun finishInterruptedSwap() = maintenance { connection ->
        // The upgrade starts the old major's server read-only (ClusterUpgrade), and finishes the swap on it first.
        connection.run("SET default_transaction_read_only = off")
        val plan = SwapPlan.read(marker)
        if (plan != null) {
            val existing = databases(connection)
            val live = EmbeddedPostgres.DATABASE
            if (live in existing && plan.staged in existing && plan.kept !in existing) {
                connection.run("ALTER DATABASE $live RENAME TO ${plan.kept}")
            }
            if (live !in databases(connection)) {
                val replacement = if (plan.staged in existing) plan.staged else plan.kept
                connection.run("ALTER DATABASE $replacement RENAME TO $live")
            }
            reopen(connection, plan)
            forgetPlan()
        } else if (marker.exists()) {
            throw EmbeddedPostgresException(
                "a restore's swap in $home was cut short, and its marker, $marker, is unreadable, so the app can't " +
                    "tell how to finish it: the databases are as `$LIST_DATABASES` lists them",
            )
        }
        // Dropping what a restore left is tidying: one that fails is logged, and the start goes on.
        val leftovers = databases(connection).filter { it.startsWith(STAGING_PREFIX) }
            .map { "DROP DATABASE $it WITH (FORCE)" } +
            connection.rows("SELECT rolname FROM pg_roles WHERE starts_with(rolname, '$STAGING_PREFIX')")
                .map { "DROP ROLE $it" }
        leftovers.forEach { drop ->
            runCatching { connection.run(drop) }
                .onFailure { logger.warn("Couldn't tidy a restore's leftover: $drop", it) }
        }
    }

    /** Runs [block] on a connection, as the app's user, to `template1`, where no database it renames is in use. */
    private fun <T> maintenance(block: (Connection) -> T): T = connect(MAINTENANCE).use(block)

    private fun connect(database: String, user: String = EmbeddedPostgres.USER, password: String = server.password) =
        DriverManager.getConnection(urlOf(server, database), user, password)

    /** Runs [block] with the passfile giving [user]'s [password] for this server, deleted after. */
    private fun withPassfile(user: String, password: String, block: () -> Unit) {
        val escaped = password.replace("""\""", """\\""").replace(":", """\:""")
        writeSecret(passfile, "${EmbeddedPostgres.LOOPBACK}:${server.port}:*:$user:$escaped\n")
        try {
            block()
        } finally {
            passfile.deleteIfExists()
        }
    }

    /**
     * Refuses [archive] unless pg_restore reads its header and table of contents: one from a newer
     * PostgreSQL's pg_dump whose archive version this pg_restore doesn't know is refused as such.
     */
    private fun refuseUnreadable(archive: Path) {
        val list = listOf(postgres.binary("pg_restore").toString(), "--list", "--file=/dev/null", "$archive")
        try {
            Tools.runLogged(list, log, limit = Tools.Limit.Within(postgres.options.stall))
        } catch (failure: ToolFailed) {
            throw ArchiveRefused(refusal(log, "can't be read"), failure)
        } catch (stopped: EmbeddedPostgresException) {
            throw ArchiveRefused("The backup can't be read, so nothing was changed: ${stopped.message}", stopped)
        }
    }

    /** Deletes the swap's marker, the folder synced, so a later start never finishes a swap again. */
    private fun forgetPlan() {
        marker.deleteIfExists()
        syncFolder(home)
    }

    /**
     * A staging database [name], owned by the role of the same name, whose [password] it logs in
     * with: where the caller migrates and checks a restore before it goes live.
     */
    inner class Staged internal constructor(val name: String, val password: String) : AutoCloseable {
        val url: String get() = urlOf(server, name)
        val username: String get() = name

        /** The staged database's own folder in the cluster, `base/<oid>`, which its restore's progress is read from. */
        val directory: Path by lazy {
            val oid = maintenance { it.rows("SELECT oid FROM pg_database WHERE datname = '$name'").single() }
            postgres.data.resolve("base/$oid")
        }
        private var adopted = false
        private var swapped = false

        /**
         * Takes from the staged database what its restore role could set on it, before any superuser
         * connects to it, its schema check's included: the role can't log in again and its sessions
         * are ended, then the database's settings, every role's in it and the role's own are reset,
         * and its connection limit and template flag put back.
         */
        fun seal() {
            maintenance { connection ->
                connection.run("ALTER ROLE $name NOLOGIN")
                connection.run("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '$name'")
                connection.run("ALTER DATABASE $name RESET ALL")
                connection.run("ALTER ROLE ALL IN DATABASE $name RESET ALL")
                connection.run("ALTER ROLE $name RESET ALL")
                connection.run("ALTER DATABASE $name WITH ALLOW_CONNECTIONS true CONNECTION LIMIT -1 IS_TEMPLATE false")
            }
        }

        /**
         * Gives the staged database and everything in it to the app's user, as the live one is, and
         * drops its role: first it is [seal]ed again, before the app's user connects to it; then the
         * live database's own settings, `ALTER DATABASE … SET` and the app user's `ALTER ROLE … IN
         * DATABASE … SET`, are given to it, since they are kept by database and a dump has none of them.
         */
        fun adopt() {
            val live = connect(EmbeddedPostgres.DATABASE).use(DatabaseSettings::read)
                .filter { it.database.isNotEmpty() }
            seal()
            connect(name).use { connection ->
                connection.run("REASSIGN OWNED BY $name TO ${EmbeddedPostgres.USER}")
                connection.run("DROP OWNED BY $name")
            }
            maintenance { connection ->
                connection.run("ALTER DATABASE $name OWNER TO ${EmbeddedPostgres.USER}")
                connection.run("DROP ROLE $name")
                live.forEach { connection.run(DatabaseSettings.alter(it.copy(database = name))) }
            }
            adopted = true
        }

        /**
         * Swaps the adopted database in for the live one, which is kept as a safety copy, whose name
         * it answers. [pause] holds the app's pool off the live database until the [AutoCloseable] it
         * answers is closed; the swap then closes the live database to new connections, ends the
         * sessions still on it, and renames the two. A failure before the restored database has the
         * live name undoes what was done, the live data untouched; [checkpoint] is told each stage.
         */
        fun swapIn(pause: () -> AutoCloseable, checkpoint: (SwapStage) -> Unit = {}): String {
            check(adopted) { "the staged database $name is swapped in once adopted" }
            val plan = SwapPlan(name, KEPT_PREFIX + STAMP.format(Instant.now()))
            pause().use {
                runCatching {
                    plan.write(marker)
                    checkpoint(SwapStage.MARKED)
                    maintenance { connection -> rename(connection, plan, checkpoint) }
                }.onFailure { failure ->
                    // Undone, the live data is as it was: a refusal to try again, not an error.
                    runCatching { maintenance { connection -> undo(connection, plan) } }.onFailure { undoFailed ->
                        failure.addSuppressed(undoFailed)
                        throw failure
                    }
                    throw SwapUndone(
                        "The databases couldn't be swapped, and the swap was undone, so nothing was changed: " +
                            "${failure.message}",
                        failure,
                    )
                }
                checkpoint(SwapStage.SWAPPED)
                swapped = true
                runCatching { maintenance { connection -> reopen(connection, plan) } }
                // The swap is done; a marker left behind is let go at the next start (finishInterruptedSwap).
                runCatching { forgetPlan() }.onFailure { logger.warn("Couldn't delete the swap's marker, $marker", it) }
            }
            return plan.kept
        }

        private fun rename(connection: Connection, plan: SwapPlan, checkpoint: (SwapStage) -> Unit) {
            val live = EmbeddedPostgres.DATABASE
            connection.run("ALTER DATABASE $live WITH ALLOW_CONNECTIONS false")
            endSessions(connection, live)
            connection.run("ALTER DATABASE $live RENAME TO ${plan.kept}")
            checkpoint(SwapStage.LIVE_KEPT)
            connection.run("ALTER DATABASE ${plan.staged} RENAME TO $live")
        }

        /** Puts the live database back under its name, open again, and forgets the swap; [close] drops the staged. */
        private fun undo(connection: Connection, plan: SwapPlan) {
            val existing = databases(connection)
            if (EmbeddedPostgres.DATABASE !in existing && plan.kept in existing) {
                connection.run("ALTER DATABASE ${plan.kept} RENAME TO ${EmbeddedPostgres.DATABASE}")
            }
            connection.run("ALTER DATABASE ${EmbeddedPostgres.DATABASE} WITH ALLOW_CONNECTIONS true")
            forgetPlan()
        }

        /** Drops the staged database and its role, unless it was swapped in. */
        override fun close() {
            if (swapped) return
            runCatching {
                maintenance { connection ->
                    connection.run("DROP DATABASE IF EXISTS $name WITH (FORCE)")
                    connection.run("DROP ROLE IF EXISTS $name")
                }
            }
        }
    }

    private companion object {
        const val LOG = "restore.log"
        const val MARKER = "restore-swap"
        const val PASSFILE = "restore.pgpass"
        const val MAINTENANCE = "template1"
        const val STAGING_PREFIX = "app_restore_"
        const val KEPT_PREFIX = "before_restore_"
        const val SUFFIX_BYTES = 6
        const val PASSWORD_BYTES = 32
        val RANDOM = SecureRandom()
        val STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("uuuuMMdd_HHmmss_SSSSSS").withZone(ZoneOffset.UTC)

        /** pg_dump's options for a schema alone, as SQL, with no owner or grant: what two databases compare. */
        val SCHEMA_ONLY = listOf("--format=plain", "--schema-only", "--no-owner", "--no-privileges")

        /**
         * pg_restore's options: one transaction, so a restore that fails leaves nothing half restored,
         * stopping at the first error; every object owned by the restoring role, no grant restored; and
         * each object said in the log, which the watchdog reads as progress.
         */
        val RESTORE = listOf("--single-transaction", "--exit-on-error", "--no-owner", "--no-privileges", "--verbose")
    }
}

private val logger = LoggerFactory.getLogger(AppDatabase::class.java)

/**
 * Gives [role] its [password] on [connection] as a SCRAM-SHA-256 verifier, which the server keeps as
 * it is (https://www.postgresql.org/docs/18/sql-createrole.html, PASSWORD), with statement logging
 * off for the session, so the password reaches no log, even on an error
 * (https://www.postgresql.org/docs/18/runtime-config-logging.html).
 */
private fun setPassword(connection: Connection, role: String, password: String) {
    connection.run("SET log_statement = 'none'")
    connection.run("SET log_min_error_statement = 'panic'")
    connection.run("ALTER ROLE $role PASSWORD '${scramVerifier(password)}'")
}

/**
 * The SCRAM-SHA-256 verifier of [password], as PostgreSQL stores one: `SCRAM-SHA-256$<iterations>:
 * <salt>$<StoredKey>:<ServerKey>` (RFC 5802 §3, RFC 7677). The password is hex, so SASLprep leaves it
 * as it is.
 */
private fun scramVerifier(password: String): String {
    val salt = ByteArray(SCRAM_SALT_BYTES).also(SecureRandom()::nextBytes)
    val salted = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        .generateSecret(PBEKeySpec(password.toCharArray(), salt, SCRAM_ITERATIONS, SCRAM_KEY_BITS)).encoded
    fun hmac(text: String) = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(salted, "HmacSHA256")) }
        .doFinal(text.toByteArray(Charsets.US_ASCII))
    val stored = MessageDigest.getInstance("SHA-256").digest(hmac("Client Key"))
    val base64 = Base64.getEncoder()
    return "SCRAM-SHA-256\$$SCRAM_ITERATIONS:${base64.encodeToString(salt)}" +
        "\$${base64.encodeToString(stored)}:${base64.encodeToString(hmac("Server Key"))}"
}

private const val SCRAM_SALT_BYTES = 16
private const val SCRAM_ITERATIONS = 4096
private const val SCRAM_KEY_BITS = 256

/**
 * The session settings a schema-only dump runs under, beside those pg_dump sets itself (an empty
 * search_path, ISO dates, no statement or lock timeout): the time zone timestamps are written in, and
 * the rest a database's own settings could change, pinned (https://www.postgresql.org/docs/18/libpq-envars.html).
 */
private const val PINNED =
    "-c TimeZone=UTC -c statement_timeout=0 -c lock_timeout=0 -c idle_in_transaction_session_timeout=0 " +
        "-c transaction_timeout=0 -c default_transaction_read_only=off"

private const val ERROR_LINES = 3
private const val LIST_DATABASES = "SELECT datname FROM pg_database"
private val SESSIONS_GONE: Duration = Duration.ofSeconds(10)
private val TERMINATE_WAIT: Duration = Duration.ofSeconds(1)

private fun databases(connection: Connection) = connection.rows(LIST_DATABASES)

private fun urlOf(server: EmbeddedPostgres.Server, database: String) =
    "jdbc:postgresql://${EmbeddedPostgres.LOOPBACK}:${server.port}/$database"

/** Why pg_restore refused the archive, from the errors in its log, as a sentence for the user. */
private fun refusal(log: Path, what: String): String {
    val errors = runCatching { log.readLines() }.getOrDefault(emptyList())
        .filter { "error:" in it || it.startsWith("DETAIL:") || it.startsWith("HINT:") }
        .map { it.substringAfter("error: ").trim() }
    if (errors.any { "unsupported version" in it }) {
        return "The backup was made by a newer version of PostgreSQL than this app's, which can't read it " +
            "(${errors.first { "unsupported version" in it }}). Update the app, then restore it."
    }
    val why = errors.take(ERROR_LINES).joinToString(" ").ifEmpty { Tools.tail(log) }
    return "The backup $what, so nothing was changed: $why"
}

/** Lets connections into the live database and its safety copy again, which the swap closed. */
private fun reopen(connection: Connection, plan: SwapPlan) {
    val existing = databases(connection)
    listOf(EmbeddedPostgres.DATABASE, plan.kept).filter { it in existing }
        .forEach { connection.run("ALTER DATABASE $it ALLOW_CONNECTIONS true") }
}

/**
 * Ends every other session on [database], which is closed to new ones, waiting until they have
 * gone: a rename is refused while any is there.
 */
private fun endSessions(connection: Connection, database: String) {
    val deadline = System.nanoTime() + SESSIONS_GONE.toNanos()
    val others = "FROM pg_stat_activity WHERE datname = '$database' AND pid <> pg_backend_pid()"
    while (connection.rows("SELECT count(*) $others").single() != "0") {
        check(System.nanoTime() < deadline) {
            "sessions on $database didn't end within ${SESSIONS_GONE.toSeconds()}s"
        }
        connection.rows("SELECT pg_terminate_backend(pid, ${TERMINATE_WAIT.toMillis()}) $others")
    }
}

/** A swap of the staged database [staged] in for the live one, kept as [kept]. */
private data class SwapPlan(val staged: String, val kept: String) {
    fun write(file: Path) = writeAtomically(file, "staged=$staged\nkept=$kept\n")

    companion object {
        private val STAGED = Regex("""app_restore_[0-9a-f]+""")
        private val KEPT = Regex("""before_restore_\d{8}_\d{6}_\d{6}""")

        /** The plan in [file], or null when there is none or it is garbled. */
        fun read(file: Path): SwapPlan? = runCatching {
            val values = file.readLines().filter { '=' in it }
                .associate { it.substringBefore('=') to it.substringAfter('=') }
            SwapPlan(
                values.getValue("staged").takeIf(STAGED::matches)!!,
                values.getValue("kept").takeIf(KEPT::matches)!!,
            )
        }.getOrNull()
    }
}

internal fun Connection.run(sql: String) {
    createStatement().use { it.execute(sql) }
}

/** Each row [query] returns, its columns joined by `|`, a null as "null". */
internal fun Connection.rows(query: String): List<String> = createStatement().use { statement ->
    statement.executeQuery(query).use { result ->
        buildList {
            while (result.next()) add((1..result.metaData.columnCount).joinToString("|") { "${result.getString(it)}" })
        }
    }
}
