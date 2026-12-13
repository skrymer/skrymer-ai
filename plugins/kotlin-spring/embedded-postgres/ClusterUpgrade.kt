package {{package}}.database

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.sql.Connection
import java.sql.DriverManager
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.io.path.exists
import kotlin.io.path.isRegularFile
import kotlin.io.path.listDirectoryEntries
import kotlin.io.path.name
import kotlin.io.path.readText

/** The stages of an upgrade, in order, each reached once the work before it is done. */
enum class UpgradeStage {
    /** The upgrade's folder and plan are written; nothing has run yet. */
    MARKED,

    /** The old major's server runs on the old cluster. */
    OLD_STARTED,

    /** The bundled pg_dump has dumped the old cluster; its server still runs. */
    DUMPED,

    /** initdb has made the new cluster, with the recorded settings and the cluster's password. */
    INITIALIZED,

    /**
     * pg_restore has restored the dump into the new cluster, and the database's settings are made
     * again; its server still runs, and nothing is checked yet.
     */
    RESTORED,

    /** The new cluster matched the old, and is marked as checked; the old data is still in place. */
    CHECKED,

    /** The old cluster is moved aside, and the new one not yet into its place. */
    SWAPPING,

    /** The new cluster is in place; cluster.properties is still the old one's. */
    SWAPPED,
}

/**
 * Brings the cluster in [home]'s `data`, made by an older PostgreSQL major, to the bundled one by
 * dump and restore (skrymer-ai ADR 0038), for [postgres], whose binaries are the bundled ones. The
 * old major's server, from the copy an earlier version of the app kept in `runtime/<major>`, runs on
 * the old cluster while the bundled `pg_dump` dumps it; initdb makes a new cluster beside it with the
 * recorded settings and the same password; `pg_restore` restores the dump into it, and the database's
 * settings are made again; it is checked against the old; and the two are swapped by renaming them.
 * The old cluster is never changed, beyond its server running on it, and is kept until a later start
 * is fully up; every step is restartable, so an app that dies mid-upgrade finishes it, or starts it
 * over, on its next start. The disk's room, the stages and the lines for the shell are [postgres]'s
 * [EmbeddedPostgres.Options].
 */
internal class ClusterUpgrade(private val postgres: EmbeddedPostgres, private val home: Path) {
    private val options = postgres.options
    private val data = postgres.data
    private val work = home.resolve(WORK)
    private val plan = work.resolve("plan")
    private val checked = work.resolve("checked")
    private val restored = work.resolve("data")
    private val dump = work.resolve("dump")
    private val passfile = work.resolve("pgpass")
    private val log = home.resolve(LOG)

    /**
     * Finishes or abandons an upgrade an app died in, true when it finished one. One whose new cluster
     * was checked is swapped in, or its swap finished, by an app on the major it upgraded to, the
     * [bundled] one; an app on another major, as one downgraded since is, undoes what of the swap was
     * done and throws it away. One that hadn't got as far as checked is thrown away, its servers
     * stopped, and the old cluster, untouched, is upgraded again. A checked one whose plan can't be
     * read is left as it is, and the start fails, saying so.
     */
    fun finishInterrupted(bundled: Int): Boolean {
        if (!checked.exists()) {
            if (work.exists()) discard()
            return false
        }
        val plan = Plan.read(plan) ?: throw EmbeddedPostgresException(
            "the upgrade of the app's data in $work was checked, but its plan, $plan, is missing or unreadable, " +
                "so the app can't tell how to finish it. The old data is in $data, or beside it as " +
                "${home.resolve("data.pg*")}, and the upgraded data in $restored or $data",
            EmbeddedPostgres.EXIT_UPGRADE_FAILED,
        )
        if (plan.to == bundled) swap(plan) else undo(plan)
        return plan.to == bundled
    }

    /**
     * Upgrades the old cluster, made by [from], to the bundled major [to], refusing it, untouched,
     * when no copy of [from]'s server is kept, or there is too little room beside it.
     */
    fun upgrade(from: Int, to: Int) {
        val old = home.resolve("${EmbeddedPostgres.RUNTIME}/$from/bin/postgres")
        if (!Files.isExecutable(old)) {
            throw EmbeddedPostgresException(
                "the app's data in $data was made by PostgreSQL $from, and the app keeps no PostgreSQL $from " +
                    "(${EmbeddedPostgres.RUNTIME}/$from) to read it with and upgrade it to PostgreSQL $to: run the " +
                    "version of the app that made it. The data is untouched",
                EmbeddedPostgres.EXIT_ANOTHER_MAJOR,
            )
        }
        EmbeddedPostgres.stopStaleServer(data)
        refuseWithoutRoom(to)
        val plan = Plan(from, to, "data.pg$from-${STAMP.format(Instant.now())}")
        Files.createDirectories(work)
        plan.write(this.plan)
        Files.writeString(log, "Upgrading $data from PostgreSQL $from to $to (skrymer-ai ADR 0038)\n")
        telling(options, to) {
            options.checkpoint(UpgradeStage.MARKED, null)
            // Any exception ends it as a failed upgrade; an Error, such as the JVM running out of memory, isn't
            // the upgrade's to handle, and leaves the work for the next start to throw away.
            runCatching { restore(old) }.onFailure { if (it is Error) throw it else fail(from, to, it) }
            options.checkpoint(UpgradeStage.CHECKED, null)
            swap(plan)
        }
    }

    /**
     * Dumps the old cluster through its own major's server, [old], counting what it holds meanwhile,
     * restores the dump into a new cluster, makes the database's settings again, checks it matches
     * the old, and marks it checked, so it is never thrown away after.
     */
    private fun restore(old: Path) {
        val password = postgres.readPassword()
        val escaped = password.replace("""\""", """\\""").replace(":", """\:""")
        writeSecret(passfile, "${EmbeddedPostgres.LOOPBACK}:*:*:${EmbeddedPostgres.USER}:$escaped\n")
        val before = postgres.spawn(old, data, log, password, OLD_SERVER, append = true)
        val facts = try {
            options.checkpoint(UpgradeStage.OLD_STARTED, before)
            // Counted while pg_dump runs: the old server changes nothing, so both read the same data.
            val counted = CompletableFuture.supplyAsync { Facts.of(before) }
            val part = Path.of("$dump.part")
            run("pg_dump", before, listOf("--format=custom", "--verbose", "--file=$part", EmbeddedPostgres.DATABASE)) {
                listOf(sizeOf(part))
            }
            Files.move(part, dump, StandardCopyOption.ATOMIC_MOVE)
            val facts = try {
                counted.get()
            } catch (failure: ExecutionException) {
                throw failure.cause ?: failure
            }
            options.checkpoint(UpgradeStage.DUMPED, before)
            facts
        } finally {
            before.stop()
        }
        postgres.makeCluster(restored, postgres.properties.initdb(), log)
        options.checkpoint(UpgradeStage.INITIALIZED, null)
        val after = postgres.spawn(postgres.binary("postgres"), restored, log, password, append = true)
        try {
            run("pg_restore", after, RESTORE + "$dump") { listOf(sizeOf(restored)) }
            DatabaseSettings.apply(after, facts.settings)
            options.checkpoint(UpgradeStage.RESTORED, after)
            val got = Facts.of(after)
            if (got != facts) {
                throw EmbeddedPostgresException("the restored data doesn't match the old: ${facts.differenceFrom(got)}")
            }
        } finally {
            after.stop()
        }
        Files.writeString(checked, "")
        syncFolder(work)
        say("The restored cluster matches the old one: ${facts.rows.size} tables, ${facts.rows.values.sum()} rows")
    }

    /**
     * Moves the old cluster aside, to the name [plan] keeps it under, and the checked new one into
     * its place, each a rename, then records the new major. Run again after a crash, it does what is
     * left of it.
     */
    private fun swap(plan: Plan) {
        if (restored.exists()) {
            if (data.exists()) Files.move(data, home.resolve(plan.kept), StandardCopyOption.ATOMIC_MOVE)
            syncFolder(home)
            options.checkpoint(UpgradeStage.SWAPPING, null)
            Files.move(restored, data, StandardCopyOption.ATOMIC_MOVE)
            syncFolder(home)
        }
        options.checkpoint(UpgradeStage.SWAPPED, null)
        postgres.properties.update(
            mapOf("major" to "${plan.to}", "upgraded-from" to "${plan.from}", "previous" to plan.kept),
        )
        // The mark goes first, so a crash while the rest goes never leaves it without the plan it needs.
        Files.deleteIfExists(checked)
        syncFolder(work)
        work.toFile().deleteRecursively()
        say("Upgraded to PostgreSQL ${plan.to}; the old data is kept in ${home.resolve(plan.kept)} for now")
    }

    /**
     * Undoes what of [plan]'s swap a dead app did, for an app on another major than it upgraded to:
     * the new cluster, if in `data` (cluster.properties still the old one's, as the swap's last step
     * records the major), goes back to the upgrade's folder, the old one back into `data`, and the
     * upgrade is thrown away.
     */
    private fun undo(plan: Plan) {
        val kept = home.resolve(plan.kept)
        val newInPlace = !restored.exists() && data.resolve("PG_VERSION").exists() &&
            postgres.madeBy() == plan.to && kept.exists()
        if (newInPlace) Files.move(data, restored, StandardCopyOption.ATOMIC_MOVE)
        if (!data.exists() && kept.exists()) Files.move(kept, data, StandardCopyOption.ATOMIC_MOVE)
        syncFolder(home)
        discard()
        say("An app on another major than PostgreSQL ${plan.to} found this upgrade unfinished, and threw it away")
    }

    /**
     * Deletes what upgrades kept, once a start that upgraded nothing is fully up: the old clusters,
     * and every copy of a server but the bundled [major]'s, which the cluster now is.
     */
    fun deleteWhatWasKept(major: Int) {
        val kept = home.listDirectoryEntries("data.pg*")
        val runtimes = home.resolve(EmbeddedPostgres.RUNTIME).takeIf { it.exists() }?.listDirectoryEntries()
            .orEmpty().filter { it.name != "$major" && !it.name.startsWith(".") }
        (kept + runtimes).forEach { it.toFile().deleteRecursively() }
        if (postgres.properties.read().keys.any { it in UPGRADE_KEYS }) {
            postgres.properties.update(emptyMap(), UPGRADE_KEYS)
        }
    }

    /**
     * Refuses the upgrade when the disk lacks room for the new cluster, its log and the dump beside
     * the old, and for the copy of the bundled server kept after it.
     */
    private fun refuseWithoutRoom(to: Int) {
        val needed = ROOM_PER_BYTE * sizeOf(data) + SLACK + postgres.runtimes.size()
        val free = options.freeSpace(home)
        if (free < needed) {
            throw EmbeddedPostgresException(
                "upgrading the app's data in $data to PostgreSQL $to needs about ${needed / MB} MB free beside it, " +
                    "and the disk has ${free / MB} MB: free some space and start the app again. The data is untouched",
                EmbeddedPostgres.EXIT_NO_SPACE,
            )
        }
    }

    /** Ends an upgrade that failed: its servers stopped already, its work thrown away, the old cluster untouched. */
    private fun fail(from: Int, to: Int, failure: Throwable): Nothing {
        say("The upgrade failed: ${failure.message}")
        discard()
        throw EmbeddedPostgresException(
            "upgrading the app's data in $data from PostgreSQL $from to $to failed, and the data is untouched. " +
                "The upgrade's log, $log, says why: ${failure.message}",
            EmbeddedPostgres.EXIT_UPGRADE_FAILED,
            failure,
        )
    }

    /** Throws away an upgrade's work, once any server a dead app left on either cluster is stopped. */
    private fun discard() {
        EmbeddedPostgres.stopStaleServer(data)
        if (restored.exists()) EmbeddedPostgres.stopStaleServer(restored)
        work.toFile().deleteRecursively()
    }

    /**
     * Runs the bundled [tool] against [server], as the cluster's user, its password from the passfile
     * alone, for as long as it makes progress: what [written] reads of the files it writes grows, its
     * log grows, or its session on the server is busy, as when it validates a foreign key.
     */
    private fun run(tool: String, server: EmbeddedPostgres.Server, arguments: List<String>, written: () -> Any) {
        val connection = listOf(
            "--host=${EmbeddedPostgres.LOOPBACK}", "--port=${server.port}", "--username=${server.username}",
            "--no-password",
        )
        say("Running $tool")
        val command = listOf(postgres.binary(tool).toString()) + connection + arguments
        DriverManager.getConnection(server.url, server.username, server.password).use { watch ->
            var busy = 0L
            val progress = {
                if (busyIn(watch, tool)) busy++
                listOf(written(), sizeOf(log), busy)
            }
            Tools.runLogged(
                command, log, mapOf("PGPASSFILE" to "$passfile"), Tools.Limit.WhileProgressing(options.stall, progress),
            )
        }
    }

    /** Adds [line] to the upgrade's log, with the time. */
    private fun say(line: String) {
        Files.writeString(log, "${Instant.now()} $line\n", StandardOpenOption.CREATE, StandardOpenOption.APPEND)
    }

    private companion object {
        const val WORK = "upgrade"
        const val LOG = "upgrade.log"
        const val MB = EmbeddedPostgres.MB

        /** What the backend's output says while it upgrades, which the desktop shell reads (skrymer-ai ADR 0038). */
        const val TOLD = "skrymer-ai: upgrading-postgres"

        /**
         * The room an upgrade needs per byte of the old cluster: the new cluster, as large at most; the
         * write-ahead log its restore writes, as large again until a checkpoint recycles it; and the
         * dump, compressed, no larger. A margin besides for the new cluster's own files.
         */
        const val ROOM_PER_BYTE = 3L
        const val SLACK = 64 * MB

        /**
         * The old server's settings: no autovacuum and read-only transactions, so it changes nothing of
         * the old cluster beyond what starting and stopping a server writes.
         */
        val OLD_SERVER = listOf("autovacuum=off", "default_transaction_read_only=on")

        /**
         * pg_restore's options: into the database initdb made, in one transaction, so a restore that
         * fails leaves nothing half restored, stopping at the first error, which one transaction implies,
         * and saying each object it restores in the log. The objects keep their owner and grants, all
         * the cluster's own user's, so a grant to a role the cluster no longer has fails the restore
         * rather than being dropped.
         */
        val RESTORE = listOf(
            "--dbname=${EmbeddedPostgres.DATABASE}", "--single-transaction", "--exit-on-error", "--verbose",
        )

        /** What cluster.properties records of an upgrade until the start after it. */
        val UPGRADE_KEYS = setOf("previous", "upgraded-from")

        val STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC)

        /**
         * Runs [upgrade], telling the desktop shell through [options], on the backend's output, that the data is being
         * upgraded to [to], and again every heartbeat while it is, so the shell waits as long as it
         * hears from it, then that it is done (skrymer-ai ADR 0038).
         */
        fun telling(options: EmbeddedPostgres.Options, to: Int, upgrade: () -> Unit) {
            val upgrading = "$TOLD to=$to"
            options.tell(upgrading)
            val beats = Executors.newSingleThreadScheduledExecutor { beat ->
                Thread(beat, "embedded-postgres-upgrade-heartbeat").apply { isDaemon = true }
            }
            val every = options.heartbeat.toMillis()
            beats.scheduleAtFixedRate({ options.tell(upgrading) }, every, every, TimeUnit.MILLISECONDS)
            try {
                upgrade()
            } finally {
                beats.shutdownNow()
                beats.awaitTermination(every, TimeUnit.MILLISECONDS)
                options.tell("$TOLD done")
            }
        }

        /** Whether [tool]'s session is running a statement, not waiting on a lock or on the tool itself. */
        fun busyIn(watch: Connection, tool: String): Boolean = runCatching {
            watch.prepareStatement(
                "SELECT count(*) FROM pg_stat_activity WHERE application_name = ? AND state = 'active' " +
                    "AND coalesce(wait_event_type, '') NOT IN ('Lock', 'Client')",
            ).use { query ->
                query.setString(1, tool)
                query.executeQuery().use { it.next() && it.getLong(1) > 0 }
            }
        }.getOrDefault(false)

        /** How many bytes the files in [path] hold, none when it isn't there. */
        fun sizeOf(path: Path): Long = if (!path.exists()) {
            0L
        } else {
            runCatching {
                Files.walk(path).use { files -> files.filter { it.isRegularFile() }.mapToLong { Files.size(it) }.sum() }
            }.getOrDefault(0L)
        }
    }
}

/** An upgrade from the major [from] to [to], the old cluster to be kept as [kept] beside the new. */
private data class Plan(val from: Int, val to: Int, val kept: String) {
    fun write(file: Path) =
        writeAtomically(file, listOf("from=$from", "to=$to", "kept=$kept").joinToString("") { "$it\n" })

    companion object {
        /** The plan in [file], or null when it is missing or garbled. */
        fun read(file: Path): Plan? = runCatching {
            val values = file.readText().lines().filter { '=' in it }
                .associate { it.substringBefore('=') to it.substringAfter('=') }
            val kept = values.getValue("kept").takeIf { KEPT.matches(it) } ?: error("no kept folder")
            Plan(values.getValue("from").toInt(), values.getValue("to").toInt(), kept)
        }.getOrNull()

        private val KEPT = Regex("""data\.pg\d+-\d{8}T\d{6}Z""")
    }
}

/**
 * What a restore must keep of a cluster: each table's row count, each sequence's value, Flyway's
 * history, and the settings of the database and its user, ALTER DATABASE's and ALTER ROLE's.
 */
private data class Facts(
    val rows: Map<String, Long>,
    val sequences: Map<String, String>,
    val history: List<String>,
    val settings: List<DatabaseSettings.Setting>,
) {
    fun differenceFrom(other: Facts): String = listOfNotNull(
        (rows.keys + other.rows.keys).filter { rows[it] != other.rows[it] }.takeIf { it.isNotEmpty() }
            ?.joinToString(prefix = "rows differ in ") { "$it (${rows[it]} before, ${other.rows[it]} after)" },
        (sequences.keys + other.sequences.keys).filter { sequences[it] != other.sequences[it] }
            .takeIf { it.isNotEmpty() }?.joinToString(prefix = "sequences differ: "),
        "Flyway's history differs".takeIf { history != other.history },
        "the database's settings differ: $settings before, ${other.settings} after"
            .takeIf { settings != other.settings },
    ).joinToString("; ")

    companion object {
        /** Every table of the database's own, quoted, outside PostgreSQL's catalogs. */
        const val TABLES = "SELECT format('%I.%I', n.nspname, c.relname) FROM pg_class c " +
            "JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r', 'p') " +
            "AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%' ORDER BY 1"

        /** Every sequence's last value, quoted. */
        const val SEQUENCES = "SELECT format('%I.%I', schemaname, sequencename), last_value::text FROM pg_sequences"

        /** Flyway's history tables, quoted, in whichever schema they are. */
        const val HISTORIES = "SELECT format('%I.%I', n.nspname, c.relname) FROM pg_class c " +
            "JOIN pg_namespace n ON n.oid = c.relnamespace " +
            "WHERE c.relname = 'flyway_schema_history' AND c.relkind = 'r'"

        /** The facts of the database of [server]: each table counted once. */
        fun of(server: EmbeddedPostgres.Server): Facts =
            DriverManager.getConnection(server.url, server.username, server.password).use { connection ->
                val rows = connection.rows(TABLES).associateWith { table ->
                    connection.rows("SELECT count(*) FROM $table").single().toLong()
                }
                val history = connection.rows(HISTORIES).flatMap { table ->
                    connection.rows("SELECT * FROM $table ORDER BY installed_rank").map { "$table: $it" }
                }
                val sequences = connection.rows(SEQUENCES)
                    .associate { it.substringBefore('|') to it.substringAfter('|') }
                Facts(rows, sequences, history, DatabaseSettings.read(connection))
            }
    }
}

/**
 * The settings ALTER DATABASE and ALTER ROLE give the app's database and its user, in
 * pg_db_role_setting, which a dump without `--create` leaves out, as pg_dumpall's globals do the
 * user's own: read from the old cluster and made again on the new
 * (https://www.postgresql.org/docs/current/app-pgdump.html, `--create`).
 */
internal object DatabaseSettings {
    /** A setting [name] = [value], of the [database] (or every one, when empty) for the [role] (or every one). */
    data class Setting(val role: String, val database: String, val name: String, val value: String)

    /** The database's and its user's settings, each in the order it was set, so the new arrays match the old. */
    private const val READ = "SELECT coalesce(r.rolname, ''), coalesce(d.datname, ''), c.setting " +
        "FROM pg_db_role_setting s LEFT JOIN pg_roles r ON r.oid = s.setrole " +
        "LEFT JOIN pg_database d ON d.oid = s.setdatabase " +
        "CROSS JOIN LATERAL unnest(s.setconfig) WITH ORDINALITY AS c(setting, n) " +
        "WHERE (s.setdatabase = 0 OR d.datname = current_database()) AND (s.setrole = 0 OR r.rolname = current_user) " +
        "ORDER BY 1, 2, c.n"

    /**
     * The settings whose values are lists of names, each element given as a literal of its own, as
     * pg_dumpall's makeAlterConfigCommand gives them (src/fe_utils/string_utils.c, variable_is_guc_list_quote).
     */
    private val LISTS = setOf(
        "local_preload_libraries", "search_path", "session_preload_libraries", "shared_preload_libraries",
        "temp_tablespaces", "unix_socket_directories",
    )

    fun read(connection: Connection): List<Setting> = connection.createStatement().executeQuery(READ).use { rows ->
        buildList {
            while (rows.next()) {
                val (role, database, setting) = (1..COLUMNS).map(rows::getString)
                add(Setting(role, database, setting.substringBefore('='), setting.substringAfter('=')))
            }
        }
    }

    /** Gives the database of [server] and its user each of [settings] again. */
    fun apply(server: EmbeddedPostgres.Server, settings: List<Setting>) {
        if (settings.isEmpty()) return
        DriverManager.getConnection(server.url, server.username, server.password).use { connection ->
            connection.createStatement().use { statement -> settings.forEach { statement.execute(alter(it)) } }
        }
    }

    private fun alter(setting: Setting): String {
        val target = when {
            setting.role.isEmpty() -> "DATABASE ${identifier(setting.database)}"
            setting.database.isEmpty() -> "ROLE ${identifier(setting.role)}"
            else -> "ROLE ${identifier(setting.role)} IN DATABASE ${identifier(setting.database)}"
        }
        val value = if (setting.name in LISTS) {
            elements(setting.value).joinToString(", ", transform = ::literal)
        } else {
            literal(setting.value)
        }
        return "ALTER $target SET ${identifier(setting.name)} = $value"
    }

    private fun identifier(name: String) = QUOTE + name.replace("$QUOTE", "$QUOTE$QUOTE") + QUOTE

    private fun literal(text: String) = "'${text.replace("'", "''")}'"

    /**
     * The elements of a list setting's [value], as PostgreSQL's SplitGUCList reads them: separated by
     * commas, spaces around them dropped, double quotes around one dropped and doubled ones made single.
     */
    private fun elements(value: String): List<String> = generateSequence(ELEMENT.find(value)) { last ->
        ELEMENT.find(value, last.range.last + 1).takeIf { last.groups["comma"] != null }
    }.map { it.groups["quoted"]?.value?.replace("$QUOTE$QUOTE", "$QUOTE") ?: it.groupValues[BARE] }.toList()

    /** One element, quoted or bare, from where the last ended, and the comma after it, or the end. */
    private val ELEMENT = Regex("""\G\s*(?:"(?<quoted>(?:[^"]|"")*)"|(?<bare>[^,]*?))\s*(?:(?<comma>,)|$)""")
    private const val BARE = 2
    private const val QUOTE = '"'

    /** The columns [READ] gives: the role, the database and the setting. */
    private const val COLUMNS = 3
}

/** Each row [query] returns, its columns joined by `|`, a null as "null". */
private fun Connection.rows(query: String): List<String> = createStatement().executeQuery(query).use { result ->
    buildList {
        while (result.next()) add((1..result.metaData.columnCount).joinToString("|") { "${result.getString(it)}" })
    }
}
