package {{package}}.database

import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.nio.file.Files
import java.nio.file.Path
import java.sql.DriverManager
import java.sql.SQLException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.io.path.exists
import kotlin.io.path.readText
import kotlin.io.path.writeText
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test

/**
 * The app's PostgreSQL (skrymer-ai ADR 0037), on the binaries the app ships, which Gradle's test task
 * downloads and names in APP_POSTGRES_BINARIES: never a container. Each test makes a cluster of its
 * own in the run's data folder, which Gradle names in app.data-dir.
 */
class EmbeddedPostgresTest {
    private val binaries = Path.of(
        System.getenv("APP_POSTGRES_BINARIES") ?: error("run the tests through Gradle, which names the binaries"),
    )
    private val home = Path.of(System.getProperty(DATA_DIR, DEFAULT_DATA_DIR), "embedded-postgres-${UUID.randomUUID()}")
        .toAbsolutePath()
    private val started = mutableListOf<EmbeddedPostgres.Server>()
    private val orphans = mutableListOf<Long>()

    @AfterEach
    fun stopEverything() {
        started.forEach { it.stop() }
        orphans.forEach { pid -> ProcessHandle.of(pid).ifPresent(EmbeddedPostgres::stop) }
    }

    private fun start(at: Path = home) = EmbeddedPostgres(binaries, at).start().also { started += it }

    @Test
    fun `it listens on the loopback address alone, as a child of the app, and a fast shutdown stops it`() {
        // Given a fresh cluster folder

        // When the server starts, and is stopped
        val server = start()
        val settings = connect(server).use { connection ->
            listOf("listen_addresses", "unix_socket_directories").map { name ->
                connection.createStatement().executeQuery("SELECT current_setting('$name')")
                    .use { it.next(); it.getString(1) }
            }
        }
        val parent = ProcessHandle.of(server.pid).flatMap { it.parent() }.map { it.pid() }.orElse(null)
        server.stop()

        // Then it listened on 127.0.0.1 with no Unix socket, as this JVM's own child, and stopped cleanly
        assertThat(settings).containsExactly("127.0.0.1", "")
        assertThat(parent).isEqualTo(ProcessHandle.current().pid())
        assertThat(server.isRunning).isFalse()
        assertThat(home.resolve("data/postmaster.pid")).doesNotExist()
        assertThat(home.resolve("postgres.log").readText()).contains("database system is shut down")
    }

    @Test
    fun `no other address of the machine reaches it`() {
        // Given an address of the machine's other than the loopback
        val other = NetworkInterface.networkInterfaces().toList().filter { it.isUp && !it.isLoopback }
            .flatMap { it.inetAddresses().toList() }.firstOrNull { it is Inet4Address }
        assumeTrue(other != null, "the machine has no address but the loopback")

        // When the server runs, and a connection is tried at that address on its port
        val server = start()
        val reached = runCatching { Socket().use { it.connect(InetSocketAddress(other, server.port), CONNECT_MS) } }

        // Then it is refused
        assertThat(reached.isFailure).isTrue()
    }

    @Test
    fun `the cluster is made with the settings recorded, and a password only the user reads that connections need`() {
        // Given a fresh cluster folder

        // When the server starts on it
        val server = start()
        val made = connect(server).use { connection ->
            connection.createStatement().executeQuery(
                "SELECT pg_encoding_to_char(encoding), datlocprovider, datlocale, current_setting('data_checksums') " +
                    "FROM pg_database WHERE datname = current_database()",
            ).use { row -> row.next(); (1..4).map { row.getString(it) } }
        }

        // Then it is UTF-8 on the builtin C.UTF-8 collation with checksums, as recorded, the password the user's alone
        assertThat(made).containsExactly("UTF8", "b", "C.UTF-8", "on")
        assertThat(home.resolve("cluster.properties").readText()).contains(EmbeddedPostgres.INITDB.joinToString(" "))
        assertThat(Files.getPosixFilePermissions(home.resolve("password")).map { it.name })
            .containsExactlyInAnyOrder("OWNER_READ", "OWNER_WRITE")
        // And a wrong password is refused
        assertThatThrownBy { DriverManager.getConnection(server.url, server.username, "not-the-password") }
            .isInstanceOf(SQLException::class.java).hasMessageContaining("password authentication failed")
    }

    @Test
    fun `the password is on no process's command line`() {
        // Given a running server, with a session open
        val server = start()
        connect(server).use {
            // When the command lines of the server and of every process it started are read
            val processes = ProcessHandle.of(server.pid).map { listOf(it) + it.descendants().toList() }.orElseThrow()
            val lines = processes.map { Files.readString(Path.of("/proc/${it.pid()}/cmdline")).replace('\u0000', ' ') }

            // Then none holds the password
            assertThat(lines).hasSizeGreaterThan(1).noneMatch { server.password in it }
        }
    }

    @Test
    fun `a server an app left running when it died is stopped, and the cluster started again`() {
        // Given a cluster whose server an app left running, its parent gone, as a crash leaves it
        start().stop()
        val orphan = ProcessBuilder(
            "sh", "-c", ORPHANED,
            binaries.resolve("bin/postgres").toString(), home.resolve("data").toString(), freePort().toString(),
        ).start().also { it.waitFor() }
        val left = awaitLock().also { orphans += it }

        // When the app starts it again
        val server = start()

        // Then the server left behind is gone, and the new one serves
        assertThat(orphan.exitValue()).isZero()
        assertThat(ProcessHandle.of(left).map { it.isAlive }.orElse(false)).isFalse()
        assertThat(connect(server).use { it.isValid(1) }).isTrue()
    }

    @Test
    fun `a server left running from binaries since replaced, as an update replaces them, is still found and stopped`() {
        // Given a cluster whose orphaned server runs from a copy of the binaries, its postgres then deleted
        start().stop()
        val copy = home.resolveSibling("${home.fileName}-binaries")
        ProcessBuilder("cp", "-al", binaries.toString(), copy.toString()).start().waitFor()
        ProcessBuilder(
            "sh", "-c", ORPHANED,
            copy.resolve("bin/postgres").toString(), home.resolve("data").toString(), freePort().toString(),
        ).start().waitFor()
        val left = awaitLock().also { orphans += it }
        Files.delete(copy.resolve("bin/postgres"))

        // When the app starts it again
        val server = start()

        // Then the server left behind is gone, and the new one serves
        assertThat(ProcessHandle.of(left).map { it.isAlive }.orElse(false)).isFalse()
        assertThat(connect(server).use { it.isValid(1) }).isTrue()
    }

    @Test
    fun `a lock file a dead server left is deleted, and the cluster starts`() {
        // Given a cluster with a postmaster.pid naming a process that is gone
        start().stop()
        val gone = ProcessBuilder("true").start().also { it.waitFor() }.pid()
        home.resolve("data/postmaster.pid").writeText("$gone\n${home.resolve("data")}\n")

        // When the app starts it
        val server = start()

        // Then it serves
        assertThat(connect(server).use { it.isValid(1) }).isTrue()
    }

    @Test
    fun `a cluster another running app serves is refused, not stopped`() {
        // Given a server this JVM, a running app, serves
        val first = start()

        // When a second app starts on the same cluster
        val second = runCatching { start() }

        // Then it is refused, and the first still serves
        assertThat(second.exceptionOrNull()).isInstanceOf(EmbeddedPostgresException::class.java)
            .hasMessageContaining("another running app's PostgreSQL (pid ${first.pid})")
        assertThat(connect(first).use { it.isValid(1) }).isTrue()
    }

    @Test
    fun `a cluster another major version made is refused, with an exit code of its own`() {
        // Given a cluster PG_VERSION says PostgreSQL 17 made
        start().stop()
        home.resolve("data/PG_VERSION").writeText("17\n")

        // When the app starts it
        val refused = runCatching { start() }.exceptionOrNull() as EmbeddedPostgresException

        // Then it is refused, naming both majors, with the exit code the shell explains
        assertThat(refused.message).contains("made by PostgreSQL 17", "runs PostgreSQL 18")
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_ANOTHER_MAJOR)
    }

    @Test
    fun `a server that won't start fails with the end of its log, and binaries that aren't there with what to do`() {
        // Given a cluster whose configuration the server refuses, and a folder with no binaries
        start().stop()
        Files.writeString(home.resolve("data/postgresql.auto.conf"), "shared_buffers = 'lots'\n")
        val nowhere = Files.createTempDirectory("no-postgres")

        // When each is started
        val refused = runCatching { start() }.exceptionOrNull() as EmbeddedPostgresException
        val missing = runCatching { EmbeddedPostgres(nowhere, home).start() }.exceptionOrNull()
            as EmbeddedPostgresException

        // Then the first names the server's complaint, the second the missing binary, both with the code of no database
        assertThat(refused.message).contains("before it was ready", "shared_buffers")
        assertThat(missing.message).contains("has no runnable $nowhere/bin/postgres")
        assertThat(listOf(refused.exitCode, missing.exitCode)).containsOnly(EmbeddedPostgres.EXIT_UNAVAILABLE)
    }

    @Test
    fun `files in the data folder that are no cluster are refused, naming the folder, and the password is kept`() {
        // Given a data folder holding a file but no PG_VERSION, beside a password
        Files.createDirectories(home.resolve("data"))
        home.resolve("data/notes.txt").writeText("mine")
        home.resolve("password").writeText("kept-password")

        // When the app starts on it
        val refused = runCatching { start() }.exceptionOrNull() as EmbeddedPostgresException

        // Then it is refused with the code of no database, naming the folder, its files and the password untouched
        assertThat(refused.message).contains("${home.resolve("data")}", "no PostgreSQL cluster")
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_UNAVAILABLE)
        assertThat(home.resolve("data/notes.txt").readText()).isEqualTo("mine")
        assertThat(home.resolve("password").readText()).isEqualTo("kept-password")
    }

    @Test
    fun `a password there before the cluster is made is the cluster's, never generated again`() {
        // Given a folder with a password but no cluster, as an initdb that failed leaves it
        Files.createDirectories(home)
        home.resolve("password").writeText("kept-password")

        // When the app starts on it
        val server = start()

        // Then the cluster is made with that password, which connects
        assertThat(server.password).isEqualTo("kept-password")
        assertThat(connect(server).use { it.isValid(1) }).isTrue()
    }

    @Test
    fun `a port taken between picking it and binding it is given up for a fresh one`() {
        // Given a port something else takes once it was picked, then a free one
        ServerSocket(0, 1, InetAddress.getByName(EmbeddedPostgres.LOOPBACK)).use { taken ->
            val ports = ArrayDeque(listOf(taken.localPort, freePort()))

            // When the server starts on the ports in turn
            val server = EmbeddedPostgres(binaries, home, ports = ports::removeFirst).start().also { started += it }

            // Then it serves on the fresh port
            assertThat(server.port).isNotEqualTo(taken.localPort)
            assertThat(connect(server).use { it.isValid(1) }).isTrue()
        }
    }

    @Test
    fun `the server is handed on as soon as it is spawned, before it is ready, so an exit can stop it as it starts`() {
        // Given a record of each process handed on, and whether the server was ready then
        val handed = mutableListOf<Pair<ProcessHandle, Boolean>>()
        val lock = home.resolve("data/postmaster.pid")
        val ready = { lock.exists() && lock.readText().lines().getOrNull(READY_LINE)?.trim() == "ready" }

        // When the server starts
        val server = EmbeddedPostgres(binaries, home, spawned = { handed += it to ready() }).start()
            .also { started += it }

        // Then the server itself was handed on, running but not yet ready
        assertThat(handed).hasSize(1)
        assertThat(handed[0].first.pid()).isEqualTo(server.pid)
        assertThat(handed[0].second).isFalse()
    }

    private fun freePort() = ServerSocket(0).use { it.localPort }

    private fun connect(server: EmbeddedPostgres.Server) =
        DriverManager.getConnection(server.url, server.username, server.password)

    /** The pid in the cluster's postmaster.pid once the server there says it is ready. */
    private fun awaitLock(): Long {
        val lock = home.resolve("data/postmaster.pid")
        repeat(LOCK_POLLS) {
            val lines = if (lock.exists()) lock.readText().lines() else emptyList()
            if (lines.size > READY_LINE && lines[READY_LINE].trim() == "ready") return lines[0].trim().toLong()
            TimeUnit.MILLISECONDS.sleep(POLL_MS)
        }
        error("the orphaned server never got ready")
    }

    private companion object {
        /** A server started in the background of a shell that exits at once, its parent gone, as a crash leaves it. */
        const val ORPHANED =
            """"$0" -D "$1" -p "$2" -c listen_addresses=127.0.0.1 -c unix_socket_directories= >/dev/null 2>&1 &"""
        const val CONNECT_MS = 1_000
        const val LOCK_POLLS = 500
        const val POLL_MS = 20L
        const val READY_LINE = 7
        const val DATA_DIR = "app.data-dir"
        const val DEFAULT_DATA_DIR = "build/test-data/default"
    }
}
