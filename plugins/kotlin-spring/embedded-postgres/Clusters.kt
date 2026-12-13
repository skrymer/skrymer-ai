package {{package}}.database

import java.nio.file.Path
import java.time.Duration
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import org.springframework.beans.factory.DisposableBean

/**
 * The PostgreSQL servers a JVM runs, one per cluster folder, shared by every context on it, as a test
 * run's contexts share one: each context holds a [Lease], and the server stops when the last is let
 * go. At the JVM's exit, [jvm] alone stops what is still running: it gives the contexts that took a
 * lease [CONTEXT_CLOSE] to close, each stopping its server after its data source, in Spring's order,
 * then stops every server still running, whether started or still starting, so none outlives the app.
 */
internal class Clusters {
    private val running = mutableMapOf<Path, Shared>()

    /** Every server process spawned and not yet exited, taken without the lock, which a start holds while it waits. */
    private val spawned = ConcurrentHashMap.newKeySet<ProcessHandle>()

    /** The leases contexts have taken and not yet let go of. */
    private val claims = AtomicInteger()

    /** A lease on the server of the cluster in [home], started from [binaries] when none runs. */
    @Synchronized
    fun lease(binaries: Path, home: Path): Lease {
        val shared = running[home]?.takeIf { it.server.isRunning }
            ?: EmbeddedPostgres(binaries, home, spawned = ::track).let { Shared(it, it.start()) }
                .also { running[home] = it }
        shared.leases++
        return Lease(this, shared, home)
    }

    private fun track(process: ProcessHandle) {
        spawned += process
        process.onExit().thenRun { spawned -= process }
    }

    fun claim() {
        claims.incrementAndGet()
    }

    fun release(home: Path, shared: Shared, claimed: Boolean) {
        synchronized(this) {
            shared.leases--
            if (shared.leases == 0) {
                running.remove(home, shared)
                shared.server.stop()
            }
        }
        // Counted down once the server has stopped, so the exit never stops it under the context.
        if (claimed) claims.decrementAndGet()
    }

    /**
     * What the JVM's exit does: waits up to [wait] for every lease a context took to be let go of,
     * then stops every server still running, together.
     */
    fun stopAtExit(wait: Duration = CONTEXT_CLOSE) {
        val deadline = System.nanoTime() + wait.toNanos()
        while (claims.get() > 0 && System.nanoTime() < deadline) Thread.sleep(POLL.toMillis())
        spawned.toList().parallelStream().forEach(EmbeddedPostgres::stop)
    }

    class Shared(val postgres: EmbeddedPostgres, val server: EmbeddedPostgres.Server) {
        var leases = 0
    }

    companion object {
        /**
         * How long the exit waits for the contexts to close: Spring's 20s graceful phase
         * (spring.lifecycle.timeout-per-shutdown-phase) and the rest of the close (skrymer-ai ADR 0037).
         */
        val CONTEXT_CLOSE: Duration = Duration.ofSeconds(25)
        private val POLL = Duration.ofMillis(20)

        /** This JVM's servers, stopped by its shutdown hook. */
        val jvm = Clusters().also { clusters ->
            Runtime.getRuntime().addShutdownHook(Thread({ clusters.stopAtExit() }, "embedded-postgres-shutdown"))
        }
    }
}

/** A context's hold on its PostgreSQL server, let go when the context is destroyed. */
class Lease internal constructor(
    private val clusters: Clusters,
    private val shared: Clusters.Shared,
    private val home: Path,
) : DisposableBean {
    private var claimed = false
    private var released = false

    val server: EmbeddedPostgres.Server get() = shared.server

    /** The app's database on the server, as backup and restore use it (skrymer-ai ADR 0039). */
    val database: AppDatabase get() = AppDatabase(shared.postgres, shared.server)

    /** Marks the lease a context's, which lets go of it when it closes, in Spring's order. */
    @Synchronized
    internal fun claim() {
        if (claimed || released) return
        claimed = true
        clusters.claim()
    }

    @Synchronized
    override fun destroy() {
        if (released) return
        released = true
        clusters.release(home, shared, claimed)
    }

    override fun toString() = "the PostgreSQL server on port ${shared.server.port}"
}
