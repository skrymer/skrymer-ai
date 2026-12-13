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

        // When a second start on the same data folder is made
        val second = runCatching { start() }.exceptionOrNull() as EmbeddedPostgresException

        // Then it is refused with the code of data in use, naming the folder, and the first still serves
        assertThat(second.exitCode).isEqualTo(EmbeddedPostgres.EXIT_IN_USE)
        assertThat(second.message).contains("another running app", "$home")
        assertThat(connect(first).use { it.isValid(1) }).isTrue()
        // And the first still holds the folder's lock, which another process can't take
        val other = locker()
        assertThat(other.waitFor(LOCKER_SECONDS, TimeUnit.SECONDS)).isTrue()
        assertThat(other.exitValue()).isEqualTo(1)
    }

    @Test
    fun `a data folder another process holds is refused before anything in it is touched`() {
        // Given another process holding the data folder's lock, as a second backend would
        Files.createDirectories(home)
        val other = locker()
        assertThat(other.inputReader().readLine()).isEqualTo("locked")

        // When the app starts on it
        val refused = runCatching { start() }.exceptionOrNull() as EmbeddedPostgresException

        // Then it is refused with the code of data in use, and no cluster was made
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_IN_USE)
        assertThat(refused.message).contains("another running app", "$home")
        assertThat(home.resolve("data")).doesNotExist()
        other.destroyForcibly().waitFor()
    }

    @Test
    fun `a disk without room for the copy of the server is refused as no space, leaving no half copy`() {
        // Given a fresh cluster folder, on a disk with almost nothing free
        val options = EmbeddedPostgres.Options(freeSpace = { ONE_MB })

        // When the app starts on it
        val refused = runCatching { EmbeddedPostgres(binaries, home, options = options).start().also { started += it } }
            .exceptionOrNull() as EmbeddedPostgresException

        // Then it is refused with the code of no space, saying what it needs, and nothing of a copy is left
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_NO_SPACE)
        assertThat(refused.message).contains("MB free", "has 1 MB")
        assertThat(home.resolve("runtime").toFile().list().orEmpty()).isEmpty()
    }

    @Test
    fun `an initdb that hangs is stopped once its time is up, with what it started, and the start fails saying so`() {
        // Given a bundled initdb that hangs
        val copy = home.resolveSibling("${home.fileName}-binaries")
        assertThat(ProcessBuilder("cp", "-al", binaries.toString(), copy.toString()).start().waitFor()).isZero()
        val initdb = copy.resolve("bin/initdb")
        val pid = home.resolveSibling("${home.fileName}-sleep.pid")
        Files.delete(initdb)
        initdb.writeText("#!/bin/sh\nsleep 600 & echo \$! > $pid; wait\n")
        initdb.toFile().setExecutable(true)
        val options = EmbeddedPostgres.Options(initdbLimit = java.time.Duration.ofSeconds(1))

        // When the app starts on a fresh folder
        val refused = runCatching { EmbeddedPostgres(copy, home, options = options).start() }.exceptionOrNull()
            as EmbeddedPostgresException

        // Then it fails with the code of no database, saying initdb didn't finish in time, and what it started is gone
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_UNAVAILABLE)
        assertThat(refused.message).contains("initdb didn't finish within 1s")
        assertThat(ProcessHandle.of(pid.readText().trim().toLong()).map { it.isAlive }.orElse(false)).isFalse()
    }

    @Test
    fun `a cluster a newer major made, as a downgraded app finds it, is refused, untouched, with its own exit code`() {
        // Given a cluster PG_VERSION says a major newer than the bundled one made
        start().stop()
        val bundled = home.resolve("data/PG_VERSION").readText().trim().toInt()
        home.resolve("data/PG_VERSION").writeText("${bundled + 1}\n")

        // When the app starts it
        val refused = runCatching { start() }.exceptionOrNull() as EmbeddedPostgresException

        // Then it is refused, naming both majors, with the exit code the shell explains, and the data is left as it was
        assertThat(refused.message).contains("made by PostgreSQL ${bundled + 1}", "runs PostgreSQL $bundled")
        assertThat(refused.exitCode).isEqualTo(EmbeddedPostgres.EXIT_ANOTHER_MAJOR)
        assertThat(home.resolve("data/PG_VERSION").readText()).isEqualTo("${bundled + 1}\n")
        assertThat(home.resolve("upgrade")).doesNotExist()
    }

    @Test
    fun `a kept server of an earlier minor release is replaced by the bundled one, which last wrote the cluster`() {
        // Given a cluster whose kept server says it is an earlier minor release of the bundled major
        start().stop()
        val runtime = home.resolve("runtime").toFile().listFiles()!!.single().toPath()
        val kept = runtime.resolve("bin/postgres")
        Files.delete(kept)
        kept.writeText("#!/bin/sh\necho 'postgres (PostgreSQL) ${runtime.fileName}.0'\n")
        kept.toFile().setExecutable(true)

        // When the app starts again
        start()

        // Then the kept server is the bundled one again, and nothing of the one it replaced is left
        val version = { postgres: Path ->
            ProcessBuilder(postgres.toString(), "--version").start().inputStream.bufferedReader().readText()
        }
        assertThat(version(kept)).isEqualTo(version(binaries.resolve("bin/postgres")))
        assertThat(home.resolve("runtime").toFile().list()).containsExactly(runtime.fileName.toString())
    }

    @Test
    fun `the bundled server is kept under runtime, once, copied whole before it is moved in, for a later upgrade`() {
        // Given a fresh cluster folder, and a copy of the runtime an earlier start left half done
        val major = binaries.resolve("bin/postgres").let { postgres ->
            Regex("""\(PostgreSQL\) (\d+)""").find(
                ProcessBuilder(postgres.toString(), "--version").start().inputStream.bufferedReader().readText(),
            )!!.groupValues[1]
        }
        val halfDone = home.resolve("runtime/.$major-1")
        Files.createDirectories(halfDone.resolve("bin"))

        // When the app starts, stops and starts again
        start().stop()
        val runtime = home.resolve("runtime/$major")
        val copied = Files.getAttribute(runtime.resolve("bin/postgres"), "unix:ino")
        start()

        // Then the runtime is the server with its libraries and share, the server alone of the binaries, which runs
        assertThat(runtime.resolve("bin/postgres")).isExecutable()
        assertThat(runtime.resolve("bin").toFile().list()).containsExactly("postgres")
        assertThat(runtime.resolve("lib/libicudata.so.72")).exists()
        assertThat(runtime.resolve("share/postgres.bki")).exists()
        val version = ProcessBuilder(runtime.resolve("bin/postgres").toString(), "--version").start()
        assertThat(version.inputStream.bufferedReader().readText()).contains("(PostgreSQL) $major")
        // And the half-done copy is gone, the second start kept the first's copy, and cluster.properties records it
        assertThat(home.resolve("runtime").toFile().list()).containsExactly(major)
        assertThat(Files.getAttribute(runtime.resolve("bin/postgres"), "unix:ino")).isEqualTo(copied)
        assertThat(home.resolve("cluster.properties").readText()).contains("major=$major", "runtime=runtime/$major")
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

    /** Another JVM trying to take the data folder's lock: it exits 1 when it can't, and holds it when it can. */
    private fun locker(): Process {
        val source = home.resolveSibling("${home.fileName}-locker").resolve("Locker.java")
        Files.createDirectories(source.parent)
        Files.writeString(source, LOCKER)
        val java = ProcessHandle.current().info().command().orElseThrow()
        return ProcessBuilder(java, source.toString(), home.resolve("lock").toString()).start()
            .also { orphans += it.pid() }
    }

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
        const val ONE_MB = 1L shl 20
        const val LOCKER_SECONDS = 60L

        /** A program that holds the lock on the file it is given until it is killed, as another backend would. */
        const val LOCKER = """
            import java.nio.channels.FileChannel;
            import java.nio.file.Path;
            import java.nio.file.StandardOpenOption;

            public class Locker {
                public static void main(String[] args) throws Exception {
                    var channel = FileChannel.open(
                        Path.of(args[0]), StandardOpenOption.CREATE, StandardOpenOption.WRITE);
                    if (channel.tryLock() == null) System.exit(1);
                    System.out.println("locked");
                    System.out.flush();
                    Thread.sleep(600_000);
                }
            }
        """
        const val DATA_DIR = "app.data-dir"
        const val DEFAULT_DATA_DIR = "build/test-data/default"
    }
}
