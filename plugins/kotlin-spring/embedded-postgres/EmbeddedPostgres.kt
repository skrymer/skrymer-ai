package {{package}}.database

import java.lang.ProcessBuilder.Redirect
import java.net.InetAddress
import java.net.ServerSocket
import java.io.IOException
import java.nio.channels.FileChannel
import java.nio.file.FileSystemException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.PosixFilePermissions
import java.security.SecureRandom
import java.time.Duration
import java.util.Base64
import java.util.concurrent.TimeUnit
import kotlin.io.path.exists
import kotlin.io.path.readLines
import kotlin.io.path.readText
import org.springframework.boot.ExitCodeGenerator

/**
 * The PostgreSQL cluster the app keeps its data in, in [home], run from the bundled [binaries]
 * (skrymer-ai ADR 0037). `postgres` is the app's own child process, started directly and never
 * through `pg_ctl`, which would leave a server of its own that outlives the app. It listens on
 * 127.0.0.1 alone, on a free port, with no Unix socket, and every connection needs the password
 * generated when the cluster was made, kept in a file only the user reads.
 *
 * [home] holds the cluster (`data`), its `password`, the settings initdb made it with and the major
 * it is (`cluster.properties`), the server's log of its current run (`postgres.log`), a copy of the
 * bundled server in `runtime/<major>`, which a later version of the app, on a newer major, reads the
 * cluster with to upgrade it ([ClusterUpgrade], skrymer-ai ADR 0038), and the `lock` one backend at a
 * time holds while it runs on them, and, while a restore swaps a database in, its `restore-swap`
 * marker ([AppDatabase], skrymer-ai ADR 0039). The server's port is one of [ports], and each process is handed
 * to [spawned] the moment it exists, before it is ready, so the JVM's exit can stop a server that is
 * still starting. The tests tune the rest through [options].
 */
class EmbeddedPostgres(
    private val binaries: Path,
    internal val home: Path,
    private val ports: () -> Int = { freePort() },
    private val spawned: (ProcessHandle) -> Unit = {},
    internal val options: Options = Options(),
) {
    val data: Path = home.resolve("data")
    private val passwordFile = home.resolve("password")
    private val log = home.resolve("postgres.log")
    internal val properties = ClusterProperties(home.resolve("cluster.properties"))
    internal val runtimes = Runtimes(binaries, home, properties, options.freeSpace)

    /**
     * What a start may be tuned with, the tests' alone but [tell]: the disk's [freeSpace]; the
     * [checkpoint] told of each stage an upgrade reaches, which the tests stop it at; where the
     * upgrade's lines for the desktop shell go, [tell], the backend's output, every [heartbeat]
     * while it upgrades; how long pg_dump and pg_restore may make no progress, [stall], and how long
     * initdb may take, [initdbLimit], before they are stopped.
     */
    data class Options(
        val freeSpace: (Path) -> Long = { Files.getFileStore(it).usableSpace },
        val checkpoint: (UpgradeStage, Server?) -> Unit = { _, _ -> },
        val tell: (String) -> Unit = { line -> println(line).also { System.out.flush() } },
        val heartbeat: Duration = HEARTBEAT,
        val stall: Duration = STALL,
        val initdbLimit: Duration = INITDB_LIMIT,
    )

    /**
     * Starts the server, making the cluster first when there is none, and upgrading it first when an
     * older major made it, and returns it once it accepts connections, holding [home]'s lock until it
     * stops. A port something else bound between being picked and the server binding it is given up
     * for a fresh one, a few times. A restore's swap an app died in is finished on it before it is
     * returned ([AppDatabase.finishInterruptedSwap]). Once the app is fully up ([Server.ready]), a
     * start that upgraded nothing deletes what an earlier upgrade kept.
     */
    fun start(): Server {
        val postgres = binary("postgres")
        val version = Tools.outputOf(listOf(postgres.toString(), "--version")).trim()
        val bundled = VERSION.find(version)?.groupValues?.get(1)?.toInt()
            ?: throw EmbeddedPostgresException("$postgres --version answered: $version, which names no version")
        Files.createDirectories(home)
        val lock = lock()
        return runCatching {
            val upgrade = ClusterUpgrade(this, home)
            var upgraded = upgrade.finishInterrupted(bundled)
            if (data.resolve("PG_VERSION").exists()) {
                val made = madeBy()
                if (made == null || made > bundled) refuseAnotherMajor(made, bundled)
                if (made < bundled) {
                    upgrade.upgrade(made, bundled)
                    upgraded = true
                }
            } else {
                initialize(bundled)
            }
            runtimes.keep(bundled, version)
            stopStaleServer(data)
            spawn(postgres, data, log, readPassword()).also { server ->
                server.holds(lock) { if (!upgraded) upgrade.deleteWhatWasKept(bundled) }
                runCatching { AppDatabase(this, server).finishInterruptedSwap() }
                    .onFailure { failure -> server.stop().also { throw failure } }
            }
        }.onFailure { lock.close() }.getOrThrow()
    }

    /**
     * Takes [home]'s lock, which one backend at a time holds while it runs on the data, so a second,
     * of another app or of this one, never touches the data the first runs on: refused, it says so.
     * The operating system lets go of it when the backend exits, however it ends. A start in this JVM
     * on data it holds already is refused before any channel to the file is opened: closing one would
     * let go of the JVM's lock on it, as POSIX locks are the process's
     * (https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/nio/channels/FileLock.html).
     */
    private fun lock(): AutoCloseable {
        val inUse = EmbeddedPostgresException(
            "another running app has the app's data in $home open: close it, then start this one again. " +
                "The data is untouched",
            EXIT_IN_USE,
        )
        if (!HELD.add(home)) throw inUse
        val channel = FileChannel.open(home.resolve(LOCK), StandardOpenOption.CREATE, StandardOpenOption.WRITE)
        val release = AutoCloseable {
            channel.close()
            HELD.remove(home)
        }
        if (channel.tryLock() == null) {
            release.close()
            throw inUse
        }
        return release
    }

    /** The major PG_VERSION says made the cluster in [data], or null when it names none, as before PostgreSQL 10's. */
    internal fun madeBy(cluster: Path = data): Int? = cluster.resolve("PG_VERSION").readText().trim().toIntOrNull()

    /**
     * Spawns [postgres] on the cluster in [cluster], its output in [output], appended to it when
     * [append], with the [settings] given beside the loopback's, and returns it once it is ready.
     */
    internal fun spawn(
        postgres: Path,
        cluster: Path,
        output: Path,
        password: String,
        settings: List<String> = emptyList(),
        append: Boolean = false,
    ): Server {
        repeat(PORT_ATTEMPTS) {
            val port = ports()
            val from = if (output.exists()) Files.size(output) else 0L
            val process = ProcessBuilder(
                listOf(
                    postgres.toString(), "-D", cluster.toString(), "-p", port.toString(),
                    "-c", "listen_addresses=$LOOPBACK", "-c", "unix_socket_directories=",
                ) + settings.flatMap { listOf("-c", it) },
            ).redirectErrorStream(true)
                .redirectOutput(if (append) Redirect.appendTo(output.toFile()) else Redirect.to(output.toFile()))
                .start()
            spawned(process.toHandle())
            if (awaitReady(process, cluster, output, if (append) from else 0L)) {
                return Server(process, port, password)
            }
        }
        throw EmbeddedPostgresException(
            "PostgreSQL found each of the $PORT_ATTEMPTS ports it was given taken. Its log, $output, ends:\n" +
                Tools.tail(output),
        )
    }

    /** The cluster's password, read before the server starts, so a missing one starts no server. */
    internal fun readPassword(): String =
        runCatching { passwordFile.readText().trim() }.getOrNull()?.takeIf { it.isNotEmpty() }
            ?: throw EmbeddedPostgresException(
                "the app's data in $data has no password in $passwordFile, so nothing can connect to it",
            )

    /** The binary [name] in the bundle, refused when it is missing or can't be run. */
    internal fun binary(name: String): Path {
        val file = binaries.resolve("bin").resolve(name)
        if (!Files.isExecutable(file)) {
            throw EmbeddedPostgresException(
                "the bundled PostgreSQL has no runnable $file: " +
                    "reinstall the app, or run it through Gradle, which downloads it",
            )
        }
        return file
    }

    /**
     * Runs the bundled [tool] against [server] as [user], whose password reaches it from [passfile]
     * alone, never its command line, its output added to [output], for as long as it makes progress
     * (skrymer-ai ADR 0038): what [written] reads of the files it writes grows, [output] grows, or its
     * session on the server is busy, as when it validates a foreign key. One that makes none for
     * [Options.stall] is stopped; one that exits other than 0 fails with [ToolFailed].
     */
    internal fun runTool(
        tool: String,
        server: Server,
        user: String,
        passfile: Path,
        output: Path,
        arguments: List<String>,
        environment: Map<String, String> = emptyMap(),
        written: () -> Any,
    ) {
        val connection = listOf("--host=$LOOPBACK", "--port=${server.port}", "--username=$user", "--no-password")
        val command = listOf(binary(tool).toString()) + connection + arguments
        java.sql.DriverManager.getConnection(server.url, server.username, server.password).use { watch ->
            var busy = 0L
            val progress = {
                if (Tools.busyIn(watch, tool)) busy++
                listOf(written(), Tools.sizeOf(output), busy)
            }
            Tools.runLogged(
                command,
                output,
                environment + ("PGPASSFILE" to "$passfile"),
                Tools.Limit.WhileProgressing(options.stall, progress),
            )
        }
    }

    /**
     * Refuses a cluster made by a newer major version than the [bundled] one, as an app downgraded
     * finds its data, or by one PG_VERSION doesn't name: its files are that major's format, which this
     * server can't read, and only an older cluster can be upgraded.
     */
    private fun refuseAnotherMajor(made: Int?, bundled: Int): Nothing {
        val which = made?.let { "PostgreSQL $it" } ?: "a PostgreSQL older than 10"
        throw EmbeddedPostgresException(
            "the app's data in $data was made by $which, but this version of the app runs PostgreSQL $bundled, " +
                "which can't read it: run the version of the app that made it. The data is untouched",
            EXIT_ANOTHER_MAJOR,
        )
    }

    /**
     * Makes the cluster with the settings in [INITDB], into a folder beside `data` that is moved into
     * place once initdb has finished, so a cluster initdb left half made is never taken for one. Its
     * password is the one in [passwordFile], generated only when there is none, so a password is
     * never lost. A `data` folder holding files but no cluster is refused before anything is touched.
     */
    private fun initialize(major: Int) {
        refuseWhatIsNoCluster()
        Files.list(home).use { entries ->
            entries.filter { it.fileName.toString().startsWith(UNFINISHED) }
                .forEach { it.toFile().deleteRecursively() }
        }
        Files.deleteIfExists(data)
        if (runCatching { passwordFile.readText() }.getOrDefault("").isBlank()) {
            writeSecret(passwordFile, generatedPassword())
        }
        makeCluster(data, INITDB, log)
        properties.write(mapOf("initdb" to INITDB.joinToString(" "), "major" to "$major"))
    }

    /**
     * Makes a cluster in [cluster] with initdb's [settings] and the cluster's password, into a folder
     * beside it that is moved into place once initdb has finished, its output added to [output].
     * initdb that hasn't finished within [Options.initdbLimit] is stopped.
     */
    internal fun makeCluster(cluster: Path, settings: List<String>, output: Path) {
        val unfinished = cluster.resolveSibling("$UNFINISHED${System.nanoTime()}")
        val command = listOf(binary("initdb").toString(), "-D", unfinished.toString(), "--pwfile=$passwordFile") +
            settings
        Tools.runLogged(command, output, limit = Tools.Limit.Within(options.initdbLimit))
        Files.move(unfinished, cluster, StandardCopyOption.ATOMIC_MOVE)
    }

    /** Refuses a `data` folder holding files but no PG_VERSION: whatever they are, they aren't the app's to delete. */
    private fun refuseWhatIsNoCluster() {
        val holds = Files.isDirectory(data) && Files.list(data).use { it.findAny().isPresent }
        if (holds || (data.exists() && !Files.isDirectory(data))) {
            throw EmbeddedPostgresException(
                "$data holds files but no PostgreSQL cluster (it has no PG_VERSION), so the app leaves it alone: " +
                    "move what is in it elsewhere",
            )
        }
    }

    /**
     * A running server: the process, the loopback port it listens on and the password it takes. The
     * app's own holds the lock on its data until it stops.
     */
    class Server internal constructor(private val process: Process, val port: Int, val password: String) {
        val pid: Long get() = process.pid()
        val url: String get() = "jdbc:postgresql://$LOOPBACK:$port/$DATABASE"
        val username: String get() = USER
        val isRunning: Boolean get() = process.isAlive
        private var lock: AutoCloseable? = null
        private var whenReady: () -> Unit = {}

        internal fun holds(lock: AutoCloseable, whenReady: () -> Unit) {
            this.lock = lock
            this.whenReady = whenReady
        }

        /**
         * Tells the server the app is fully up on it, its migrations run, which [EmbeddedPostgresContext]
         * does on Spring's ApplicationReadyEvent: once it is, what an earlier upgrade kept is deleted.
         */
        @Synchronized
        fun ready() {
            val action = whenReady
            whenReady = {}
            // The app is up and stays so: what couldn't be deleted is tried again on the next start.
            runCatching(action).onFailure {
                System.err.println("skrymer-ai: what an upgrade kept couldn't be deleted, so the next start tries: $it")
            }
        }

        /** Stops the server with a fast shutdown: open sessions are ended, and the cluster is left consistent. */
        @Synchronized
        fun stop() {
            EmbeddedPostgres.stop(process.toHandle())
            lock?.close()
            lock = null
        }
    }

    companion object {
        /** The address the server listens on, and the only one. */
        const val LOOPBACK = "127.0.0.1"

        /** The superuser initdb makes, whom the app connects as: the cluster is the app's alone. */
        const val USER = "app"

        /** The database initdb makes for applications' use, which the app keeps its data in. */
        const val DATABASE = "postgres"

        /** The exit code of a backend that couldn't start its database (sysexits.h's EX_UNAVAILABLE). */
        const val EXIT_UNAVAILABLE = 69

        /**
         * The exit code of a backend whose data a major version of PostgreSQL made that it can neither
         * read nor upgrade: a newer one, or an older one with no copy of its server left (EX_CONFIG).
         */
        const val EXIT_ANOTHER_MAJOR = 78

        /** The exit code of a backend whose upgrade of its data failed, the data untouched (EX_SOFTWARE). */
        const val EXIT_UPGRADE_FAILED = 70

        /**
         * The exit code of a backend with too little disk space free to upgrade its data, or to keep a
         * copy of its server (EX_TEMPFAIL).
         */
        const val EXIT_NO_SPACE = 75

        /**
         * The exit code of a backend whose data another running backend holds: sysexits.h has no code
         * for a resource in use, and EX_CANTCREAT's "can't create" is nearest: the lock can't be made its.
         */
        const val EXIT_IN_USE = 73

        /** The file whose lock one backend at a time holds while it runs on the data. */
        private const val LOCK = "lock"

        /** The data folders this JVM holds the lock of. */
        private val HELD: MutableSet<Path> = java.util.concurrent.ConcurrentHashMap.newKeySet()

        /** The folder of the copies of the server kept per major. */
        internal const val RUNTIME = "runtime"

        /**
         * initdb's settings, explicit rather than the machine's: UTF-8, PostgreSQL's builtin C.UTF-8
         * collation, which sorts by code point and never changes with the OS's locale data, the C
         * locale for messages and formats, data checksums, and SCRAM for every connection.
         */
        val INITDB = listOf(
            "--username=$USER", "--auth=scram-sha-256", "--encoding=UTF8", "--locale=C",
            "--locale-provider=builtin", "--builtin-locale=C.UTF-8", "--data-checksums", "--no-instructions",
        )

        private val VERSION = Regex("""\(PostgreSQL\) (\d+)""")
        private const val UNFINISHED = "initdb-"
        private const val DELETED = " (deleted)"
        private const val READY = "ready"
        internal const val MB = 1L shl 20

        /** What the server logs when its port is taken (in the C locale), and how many ports it tries. */
        private const val PORT_TAKEN = "Address already in use"
        private const val PORT_ATTEMPTS = 3

        /** postmaster.pid's line saying the server's status, counting from 0. */
        private const val STATUS_LINE = 7
        private const val PASSWORD_BYTES = 32
        private val POLL = Duration.ofMillis(20)

        /**
         * How long the server may take to accept connections: crash recovery after a power cut replays the
         * log. Shorter than the desktop shell's two-minute wait for health, so a slow start ends in this
         * backend's own failure, with the server's log, not the shell's.
         */
        private val START_TIMEOUT = Duration.ofSeconds(90)

        /**
         * How long a fast shutdown, then an immediate one, may take before the next step: their sum, after
         * Spring's 20s graceful phase, or after [Clusters.CONTEXT_CLOSE] at the JVM's exit, stays inside
         * the desktop shell's 50s before it kills the backend's process group (skrymer-ai ADR 0037).
         */
        val FAST_SHUTDOWN: Duration = Duration.ofSeconds(15)

        /**
         * How often the backend says, while it upgrades the data, that it still does, which the desktop
         * shell waits on for as long as it hears it, up to three of these (skrymer-ai ADR 0038).
         */
        val HEARTBEAT: Duration = Duration.ofSeconds(10)

        /**
         * How long pg_dump and pg_restore may make no progress, writing nothing and running no statement,
         * before they are taken for hung and stopped; and how long initdb, whose work is the same for any
         * data, may take (skrymer-ai ADR 0038).
         */
        val STALL: Duration = Duration.ofMinutes(3)
        val INITDB_LIMIT: Duration = Duration.ofMinutes(3)
        val IMMEDIATE_SHUTDOWN: Duration = Duration.ofSeconds(5)

        private fun generatedPassword(): String {
            val bytes = ByteArray(PASSWORD_BYTES).also(SecureRandom()::nextBytes)
            return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        }

        private fun freePort() = ServerSocket(0, 1, InetAddress.getByName(LOOPBACK)).use { it.localPort }

        /**
         * Stops the server [process]: SIGINT, its fast shutdown, then SIGQUIT, its immediate one, which
         * the next start recovers from, then SIGKILL. Java's destroy sends SIGTERM, a smart shutdown that
         * waits for every session to end, so the signals go through kill(1)
         * (https://www.postgresql.org/docs/current/server-shutdown.html).
         */
        internal fun stop(process: ProcessHandle) {
            for ((signal, wait) in listOf("INT" to FAST_SHUTDOWN, "QUIT" to IMMEDIATE_SHUTDOWN)) {
                if (!process.isAlive) return
                ProcessBuilder("kill", "-$signal", process.pid().toString()).start().waitFor()
                runCatching { process.onExit().get(wait.toMillis(), TimeUnit.MILLISECONDS) }
            }
            process.destroyForcibly()
            runCatching { process.onExit().get(IMMEDIATE_SHUTDOWN.toMillis(), TimeUnit.MILLISECONDS) }
        }

        /**
         * Stops a server left running on the cluster in [cluster] by an app that died without stopping it:
         * its pid is in postmaster.pid, alive, and a `postgres` on this folder. Called with the data's
         * lock held, so no running app's server is on it: a running app holds the lock until its server
         * stops. A pid that is gone, or now another program's, leaves a stale file, which is deleted.
         */
        internal fun stopStaleServer(cluster: Path) {
            val lock = cluster.resolve("postmaster.pid")
            val pid = lock.takeIf { it.exists() }?.readLines()?.firstOrNull()?.trim()?.toLongOrNull() ?: return
            val stale = ProcessHandle.of(pid).filter { it.isAlive && isServerOf(it, cluster) }.orElse(null)
            if (stale == null) Files.deleteIfExists(lock) else stop(stale)
        }

        private fun isServerOf(process: ProcessHandle, cluster: Path): Boolean {
            val info = process.info()
            // A binary replaced since it started, as an update replaces the app's, reads "… (deleted)" in /proc.
            return info.command().map { it.removeSuffix(DELETED).endsWith("/postgres") }.orElse(false) &&
                info.arguments().map { cluster.toString() in it }.orElse(false)
        }

        /**
         * Waits until [process] says in [cluster]'s postmaster.pid that it takes connections, true then;
         * false when it exits because its port was taken, as what its log, [output], got past its first
         * [from] bytes says, since an upgrade's servers share one log; failing with the log's end if it
         * exits otherwise.
         */
        private fun awaitReady(process: Process, cluster: Path, output: Path, from: Long): Boolean {
            val deadline = System.nanoTime() + START_TIMEOUT.toNanos()
            val lock = cluster.resolve("postmaster.pid")
            while (System.nanoTime() < deadline) {
                if (!process.isAlive) {
                    if (PORT_TAKEN in Tools.since(output, from)) return false
                    throw EmbeddedPostgresException(
                        "PostgreSQL exited (${process.exitValue()}) before it was ready. " +
                            "Its log, $output, ends:\n${Tools.tail(output)}",
                    )
                }
                val lines = runCatching { lock.readLines() }.getOrDefault(emptyList())
                val ours = lines.size > STATUS_LINE && lines[0].trim() == process.pid().toString()
                if (ours && lines[STATUS_LINE].trim() == READY) return true
                Thread.sleep(POLL.toMillis())
            }
            stop(process.toHandle())
            throw EmbeddedPostgresException(
                "PostgreSQL wasn't ready within ${START_TIMEOUT.toSeconds()}s. Its log, $output, ends:\n" +
                    Tools.tail(output),
            )
        }
    }
}

/**
 * cluster.properties in [file]: the settings initdb made the cluster with, the major it is, the copy
 * of its server kept for a later major (skrymer-ai ADR 0037, ADR 0038), and, after an upgrade, the
 * major it came from and the name its old cluster is kept under, as `key=value` lines. It is written
 * whole, through a file moved over it, so it is never half written.
 */
internal class ClusterProperties(private val file: Path) {
    fun read(): Map<String, String> =
        if (!file.exists()) {
            emptyMap()
        } else {
            file.readLines().filter { '=' in it && !it.startsWith("#") }
                .associate { it.substringBefore('=').trim() to it.substringAfter('=').trim() }
        }

    /** The settings initdb made the cluster with, as recorded, else today's. */
    fun initdb(): List<String> =
        read()["initdb"]?.split(" ")?.filter { it.isNotBlank() }?.takeIf { it.isNotEmpty() } ?: EmbeddedPostgres.INITDB

    fun write(values: Map<String, String>) = writeAtomically(
        file,
        "# The settings initdb made the cluster in data/ with, the major it is, the copy of its server a\n" +
            "# later major upgrades it with, and what an upgrade kept (skrymer-ai ADR 0037, ADR 0038).\n" +
            values.entries.joinToString("") { (key, value) -> "$key=$value\n" },
    )

    /** Records [changes] and drops the keys [removed], keeping the rest and the initdb settings. */
    fun update(changes: Map<String, String>, removed: Set<String> = emptySet()) =
        write(mapOf("initdb" to initdb().joinToString(" ")) + read() + changes - removed)
}

/**
 * The copies of the server kept per major in [home]'s `runtime`, from the bundled [binaries]: the
 * server, its libraries and share, and their licences, which is all reading a cluster takes, so the
 * version of the app on the next major can still start this one's server to upgrade the cluster
 * (skrymer-ai ADR 0038). [properties] records the copy the cluster's major runs from; a copy is
 * refused when [freeSpace] has too little room for it.
 */
internal class Runtimes(
    private val binaries: Path,
    home: Path,
    private val properties: ClusterProperties,
    private val freeSpace: (Path) -> Long,
) {
    private val folder = home.resolve(EmbeddedPostgres.RUNTIME)

    /**
     * Keeps a copy of the bundled server of [major], whose `postgres --version` is [version], unless
     * one of the same release is there: an update to a later minor replaces it, so the next major's
     * upgrade reads the cluster with the server that last wrote it. It is copied into a folder beside
     * it, each file synced, and moved into place, so a copy a crash cut short is never taken for one;
     * such a copy, and one replaced, is deleted.
     */
    fun keep(major: Int, version: String) {
        Files.createDirectories(folder)
        Files.list(folder).use { entries -> entries.filter { it.fileName.toString().startsWith(".") }.toList() }
            .forEach { it.toFile().deleteRecursively() }
        val kept = folder.resolve("$major")
        if (!kept.exists() || versionOf(kept) != version) replace(kept, major)
        val runtime = "${EmbeddedPostgres.RUNTIME}/$major"
        val recorded = properties.read()
        if (recorded["runtime"] != runtime || recorded["major"] != "$major") {
            properties.update(mapOf("major" to "$major", "runtime" to runtime))
        }
    }

    /** How large a copy of the bundled server is, in bytes. */
    fun size(): Long = PARTS.map(binaries::resolve).filter { it.exists() }.sumOf { part ->
        Files.walk(part).use { files -> files.filter { Files.isRegularFile(it) }.mapToLong { Files.size(it) }.sum() }
    }

    /** Copies the bundled server of [major] into [kept], in place of any copy there, refused without room for it. */
    private fun replace(kept: Path, major: Int) {
        val needed = size()
        if (freeSpace(folder) < needed) throw noSpace(major, needed)
        val staged = folder.resolve(".$major-${System.nanoTime()}")
        try {
            PARTS.map(binaries::resolve).filter { it.exists() }.forEach { copy(it, staged) }
        } catch (failure: IOException) {
            staged.toFile().deleteRecursively()
            throw if (failure is FileSystemException && failure.reason == NO_SPACE) {
                noSpace(major, needed)
            } else {
                EmbeddedPostgresException("the app couldn't keep a copy of its PostgreSQL in $folder: $failure")
            }
        }
        val replaced = folder.resolve(".$major-replaced-${System.nanoTime()}")
        if (kept.exists()) Files.move(kept, replaced, StandardCopyOption.ATOMIC_MOVE)
        Files.move(staged, kept, StandardCopyOption.ATOMIC_MOVE)
        syncFolder(folder)
        replaced.toFile().deleteRecursively()
    }

    private fun noSpace(major: Int, needed: Long) = EmbeddedPostgresException(
        "keeping a copy of PostgreSQL $major in $folder, which a later version of the app upgrades the data with, " +
            "needs about ${needed / EmbeddedPostgres.MB + 1} MB free, and the disk has " +
            "${freeSpace(folder) / EmbeddedPostgres.MB} MB: free some space and start the app again",
        EmbeddedPostgres.EXIT_NO_SPACE,
    )

    /** Copies [source], a file or a folder of the binaries, to the same place under [staged], synced. */
    private fun copy(source: Path, staged: Path) = Files.walk(source).use { files ->
        files.forEach { file ->
            val target = staged.resolve(binaries.relativize(file).toString())
            if (Files.isDirectory(file)) {
                Files.createDirectories(target)
            } else {
                Files.createDirectories(target.parent)
                Files.copy(file, target, StandardCopyOption.COPY_ATTRIBUTES)
                FileChannel.open(target, StandardOpenOption.READ).use { it.force(true) }
            }
        }
    }

    private companion object {
        val PARTS = listOf("bin/postgres", "lib", "share", "LICENSE", "COPYRIGHT")

        /** What Linux's ENOSPC reads as in a FileSystemException's reason. */
        const val NO_SPACE = "No space left on device"

        /** What the server in [binaries] says `postgres --version` is, such as "postgres (PostgreSQL) 18.7". */
        fun versionOf(binaries: Path): String? = runCatching {
            Tools.outputOf(listOf(binaries.resolve("bin/postgres").toString(), "--version")).trim()
        }.getOrNull()
    }
}

/** Runs the bundled tools, each within a limit, and reads the logs they and the server write. */
internal object Tools {
    private const val LOG_LINES = 20
    private val WATCH = Duration.ofSeconds(1)
    private val KILLED = Duration.ofSeconds(5)

    /** How long a tool may run: [Within] a fixed time, or as long as it makes progress ([WhileProgressing]). */
    sealed interface Limit {
        /** Stopped once it has run for [time]. */
        data class Within(val time: Duration) : Limit

        /** Stopped once what [progress] reads, checked every second, has stayed the same for [stall]. */
        class WhileProgressing(val stall: Duration, val progress: () -> Any) : Limit
    }

    /**
     * Runs [command], its output and errors appended to [output], with [environment] besides the
     * JVM's, failing with the end of [output] when it exits other than 0, or when it outruns [limit],
     * when it and everything it started are killed first.
     */
    fun runLogged(command: List<String>, output: Path, environment: Map<String, String> = emptyMap(), limit: Limit) {
        val process = ProcessBuilder(command).redirectErrorStream(true)
            .redirectOutput(Redirect.appendTo(output.toFile()))
            .also { it.environment().putAll(environment) }
            .start()
        val name = Path.of(command.first()).fileName
        val outran = outran(process, limit)
        if (outran != null) {
            kill(process)
            throw EmbeddedPostgresException(
                "$name $outran, so it was stopped. Its log, $output, ends:\n${tail(output)}",
            )
        }
        if (process.exitValue() != 0) {
            throw ToolFailed("$name failed (${process.exitValue()}). Its log, $output, ends:\n${tail(output)}")
        }
    }

    /** Whether [tool]'s session is running a statement, not waiting on a lock or on the tool itself. */
    fun busyIn(watch: java.sql.Connection, tool: String): Boolean = runCatching {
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
            Files.walk(path).use { files ->
                files.filter { Files.isRegularFile(it) }.mapToLong { Files.size(it) }.sum()
            }
        }.getOrDefault(0L)
    }

    /** Waits for [process] to exit, null once it has, or how it outran [limit] when it did first. */
    private fun outran(process: Process, limit: Limit): String? {
        val started = System.nanoTime()
        var seen = (limit as? Limit.WhileProgressing)?.progress?.invoke()
        var progressed = started
        var outran: String? = null
        while (outran == null && !process.waitFor(WATCH.toMillis(), TimeUnit.MILLISECONDS)) {
            val now = System.nanoTime()
            outran = when (limit) {
                is Limit.Within ->
                    "didn't finish within ${limit.time.toSeconds()}s".takeIf { now - started > limit.time.toNanos() }
                is Limit.WhileProgressing -> {
                    val progress = limit.progress()
                    if (progress != seen) {
                        seen = progress
                        progressed = now
                    }
                    "made no progress for ${limit.stall.toSeconds()}s"
                        .takeIf { now - progressed > limit.stall.toNanos() }
                }
            }
        }
        return outran
    }

    /** Kills [process] and every process it started, which a shell script's tool leaves running otherwise. */
    private fun kill(process: Process) {
        val all = process.descendants().toList() + process.toHandle()
        all.forEach { it.destroyForcibly() }
        all.forEach { runCatching { it.onExit().get(KILLED.toMillis(), TimeUnit.MILLISECONDS) } }
    }

    /** What [command] printed, its output and errors together, failing with it when it exits other than 0. */
    fun outputOf(command: List<String>): String {
        val process = ProcessBuilder(command).redirectErrorStream(true).start()
        val output = process.inputStream.bufferedReader().readText()
        if (process.waitFor() != 0) {
            throw EmbeddedPostgresException("${command.first()} failed (${process.exitValue()}):\n${output.trim()}")
        }
        return output
    }

    /** What [output] has had written to it past its first [from] bytes: this server's own lines of a shared log. */
    fun since(output: Path, from: Long): String = runCatching {
        Files.newInputStream(output).use { it.skipNBytes(from); it.readAllBytes().decodeToString() }
    }.getOrDefault("")

    fun tail(output: Path) =
        runCatching { output.readLines().takeLast(LOG_LINES).joinToString("\n") }.getOrDefault("(no log)")
}

/** Syncs the folder [folder], so the renames in it are on the disk before what follows them. */
internal fun syncFolder(folder: Path) {
    FileChannel.open(folder, StandardOpenOption.READ).use { it.force(true) }
}

/**
 * Writes [text] to [file] through a file beside it, synced, then moved over it, the folder synced
 * after, so the file is whole on the disk, never half written nor empty, whenever the machine stops.
 */
internal fun writeAtomically(file: Path, text: String) {
    val staged = file.resolveSibling("${file.fileName}.new")
    FileChannel.open(
        staged, StandardOpenOption.CREATE, StandardOpenOption.WRITE, StandardOpenOption.TRUNCATE_EXISTING,
    ).use { channel ->
        channel.write(java.nio.ByteBuffer.wrap(text.toByteArray()))
        channel.force(true)
    }
    Files.move(staged, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    syncFolder(file.parent)
}

/**
 * Writes [text] to [file], made anew, only the user reading it, and synced, as the cluster's password
 * and the upgrade's passfile are: a cluster made with a password the disk then lost is one nothing opens.
 */
internal fun writeSecret(file: Path, text: String) {
    Files.deleteIfExists(file)
    val ownerOnly = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))
    FileChannel.open(file, setOf(StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE), ownerOnly).use { channel ->
        channel.write(java.nio.ByteBuffer.wrap(text.toByteArray()))
        channel.force(true)
    }
}

/** Why the app's database couldn't start, ending the backend with an [exitCode] the desktop shell explains. */
open class EmbeddedPostgresException(
    message: String,
    private val exitCode: Int = EmbeddedPostgres.EXIT_UNAVAILABLE,
    cause: Throwable? = null,
) : RuntimeException(message, cause), ExitCodeGenerator {
    override fun getExitCode() = exitCode
}

/** A bundled tool that ran and exited other than 0, as pg_restore does on an archive it can't restore. */
class ToolFailed(message: String) : EmbeddedPostgresException(message)
