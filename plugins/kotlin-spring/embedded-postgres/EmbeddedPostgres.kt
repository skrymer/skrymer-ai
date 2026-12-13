package {{package}}.database

import java.net.InetAddress
import java.net.ServerSocket
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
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
 * [home] holds the cluster (`data`), its `password`, the settings initdb made it with
 * (`cluster.properties`) and the server's log of its current run (`postgres.log`). The server's port
 * is one of [ports], and its process is handed to [spawned] the moment it exists, before it is
 * ready, so the JVM's exit can stop a server that is still starting.
 */
class EmbeddedPostgres(
    private val binaries: Path,
    private val home: Path,
    private val ports: () -> Int = { freePort() },
    private val spawned: (ProcessHandle) -> Unit = {},
) {
    val data: Path = home.resolve("data")
    private val passwordFile = home.resolve("password")
    private val log = home.resolve("postgres.log")

    /**
     * Starts the server, making the cluster first when there is none, and returns it once it accepts
     * connections. A port something else bound between being picked and the server binding it is
     * given up for a fresh one, a few times.
     */
    fun start(): Server {
        val postgres = binary("postgres")
        val bundled = majorOf(postgres)
        Files.createDirectories(home)
        if (data.resolve("PG_VERSION").exists()) refuseAnotherMajor(bundled) else initialize()
        stopStaleServer()
        val password = readPassword()
        repeat(PORT_ATTEMPTS) {
            val port = ports()
            val process = ProcessBuilder(
                postgres.toString(), "-D", data.toString(), "-p", port.toString(),
                "-c", "listen_addresses=$LOOPBACK", "-c", "unix_socket_directories=",
            ).redirectErrorStream(true).redirectOutput(log.toFile()).start()
            spawned(process.toHandle())
            if (awaitReady(process)) return Server(process, port, password)
        }
        throw EmbeddedPostgresException(
            "PostgreSQL found each of the $PORT_ATTEMPTS ports it was given taken. Its log, $log, ends:\n${logTail()}",
        )
    }

    /** The cluster's password, read before the server starts, so a missing one starts no server. */
    private fun readPassword(): String =
        runCatching { passwordFile.readText().trim() }.getOrNull()?.takeIf { it.isNotEmpty() }
            ?: throw EmbeddedPostgresException(
                "the app's data in $data has no password in $passwordFile, so nothing can connect to it",
            )

    /** The binary [name] in the bundle, refused when it is missing or can't be run. */
    private fun binary(name: String): Path {
        val file = binaries.resolve("bin").resolve(name)
        if (!Files.isExecutable(file)) {
            throw EmbeddedPostgresException(
                "the bundled PostgreSQL has no runnable $file: " +
                    "reinstall the app, or run it through Gradle, which downloads it",
            )
        }
        return file
    }

    /** The major version [postgres] is, from `postgres --version`, such as 18 of "postgres (PostgreSQL) 18.7". */
    private fun majorOf(postgres: Path): String {
        val output = outputOf(listOf(postgres.toString(), "--version"))
        return VERSION.find(output)?.groupValues?.get(1)
            ?: throw EmbeddedPostgresException("$postgres --version answered: ${output.trim()}, which names no version")
    }

    /**
     * Refuses a cluster made by another major version: its files are that major's format, which
     * this server can't read. Bringing it to the bundled major is pg_upgrade's work (#251's next PR).
     */
    private fun refuseAnotherMajor(bundled: String) {
        val made = data.resolve("PG_VERSION").readText().trim()
        if (made != bundled) {
            throw EmbeddedPostgresException(
                "the app's data in $data was made by PostgreSQL $made, but this version of the app runs PostgreSQL " +
                    "$bundled, which can't read it: run the version of the app that made it",
                EXIT_ANOTHER_MAJOR,
            )
        }
    }

    /**
     * Makes the cluster with the settings in [INITDB], into a folder beside `data` that is moved into
     * place once initdb has finished, so a cluster initdb left half made is never taken for one. Its
     * password is the one in [passwordFile], generated only when there is none, so a password is
     * never lost. A `data` folder holding files but no cluster is refused before anything is touched.
     */
    private fun initialize() {
        refuseWhatIsNoCluster()
        Files.list(home).use { entries ->
            entries.filter { it.fileName.toString().startsWith(UNFINISHED) }
                .forEach { it.toFile().deleteRecursively() }
        }
        Files.deleteIfExists(data)
        if (runCatching { passwordFile.readText() }.getOrDefault("").isBlank()) {
            Files.deleteIfExists(passwordFile)
            val ownerOnly = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))
            Files.createFile(passwordFile, ownerOnly)
            Files.writeString(passwordFile, generatedPassword())
        }
        val unfinished = home.resolve("$UNFINISHED${System.nanoTime()}")
        outputOf(listOf(binary("initdb").toString(), "-D", unfinished.toString(), "--pwfile=$passwordFile") + INITDB)
        Files.move(unfinished, data, StandardCopyOption.ATOMIC_MOVE)
        Files.writeString(
            home.resolve("cluster.properties"),
            "# The settings initdb made the cluster in data/ with (skrymer-ai ADR 0037).\n" +
                "initdb=${INITDB.joinToString(" ")}\n",
        )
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
     * Stops a server left running on the cluster by an app that died without stopping it: its pid is
     * in postmaster.pid, alive, a `postgres` on this folder, and its parent no longer the app's Java.
     * One whose parent is a running Java is another app's, which is refused rather than stopped. A pid
     * that is gone, or now another program's, leaves a stale file, which is deleted.
     */
    private fun stopStaleServer() {
        val lock = data.resolve("postmaster.pid")
        val pid = lock.takeIf { it.exists() }?.readLines()?.firstOrNull()?.trim()?.toLongOrNull() ?: return
        val stale = ProcessHandle.of(pid).filter { it.isAlive && isServerOf(it) }.orElse(null)
        if (stale == null) {
            Files.deleteIfExists(lock)
            return
        }
        val parent = stale.parent().filter { it.isAlive }.flatMap { it.info().command() }.orElse("")
        if (parent.endsWith("/java")) {
            throw EmbeddedPostgresException("another running app's PostgreSQL (pid $pid) has the data in $data open")
        }
        stop(stale)
    }

    private fun isServerOf(process: ProcessHandle): Boolean {
        val info = process.info()
        // A binary replaced since it started, as an update replaces the app's, reads "… (deleted)" in /proc.
        return info.command().map { it.removeSuffix(DELETED).endsWith("/postgres") }.orElse(false) &&
            info.arguments().map { data.toString() in it }.orElse(false)
    }

    /**
     * Waits until [process] says in postmaster.pid that it takes connections, true then, false when it
     * exits because its port was taken, failing with its log if it exits otherwise.
     */
    private fun awaitReady(process: Process): Boolean {
        val deadline = System.nanoTime() + START_TIMEOUT.toNanos()
        val lock = data.resolve("postmaster.pid")
        while (System.nanoTime() < deadline) {
            if (!process.isAlive) {
                if (PORT_TAKEN in logTail()) return false
                throw EmbeddedPostgresException(
                    "PostgreSQL exited (${process.exitValue()}) before it was ready. " +
                        "Its log, $log, ends:\n${logTail()}",
                )
            }
            val lines = if (lock.exists()) runCatching { lock.readLines() }.getOrDefault(emptyList()) else emptyList()
            val ours = lines.size > STATUS_LINE && lines[0].trim() == process.pid().toString()
            if (ours && lines[STATUS_LINE].trim() == READY) return true
            Thread.sleep(POLL.toMillis())
        }
        stop(process.toHandle())
        throw EmbeddedPostgresException(
            "PostgreSQL wasn't ready within ${START_TIMEOUT.toSeconds()}s. Its log, $log, ends:\n${logTail()}",
        )
    }

    private fun logTail() =
        runCatching { log.readLines().takeLast(LOG_LINES).joinToString("\n") }.getOrDefault("(no log)")

    /** A running server: the process, the loopback port it listens on and the password it takes. */
    class Server(private val process: Process, val port: Int, val password: String) {
        val pid: Long get() = process.pid()
        val url: String get() = "jdbc:postgresql://$LOOPBACK:$port/$DATABASE"
        val username: String get() = USER
        val isRunning: Boolean get() = process.isAlive

        /** Stops the server with a fast shutdown: open sessions are ended, and the cluster is left consistent. */
        fun stop() = EmbeddedPostgres.stop(process.toHandle())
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

        /** The exit code of a backend whose data another major version of PostgreSQL made (EX_CONFIG). */
        const val EXIT_ANOTHER_MAJOR = 78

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

        /** What the server logs when its port is taken (in the C locale), and how many ports it tries. */
        private const val PORT_TAKEN = "Address already in use"
        private const val PORT_ATTEMPTS = 3

        /** postmaster.pid's line saying the server's status, counting from 0. */
        private const val STATUS_LINE = 7
        private const val LOG_LINES = 20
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
        }

        /** What [command] printed, its output and errors together, failing with it when it exits other than 0. */
        private fun outputOf(command: List<String>): String {
            val process = ProcessBuilder(command).redirectErrorStream(true).start()
            val output = process.inputStream.bufferedReader().readText()
            if (process.waitFor() != 0) {
                throw EmbeddedPostgresException("${command.first()} failed (${process.exitValue()}):\n${output.trim()}")
            }
            return output
        }
    }
}

/** Why the app's database couldn't start, ending the backend with an [exitCode] the desktop shell explains. */
class EmbeddedPostgresException(
    message: String,
    private val exitCode: Int = EmbeddedPostgres.EXIT_UNAVAILABLE,
) : RuntimeException(message), ExitCodeGenerator {
    override fun getExitCode() = exitCode
}
