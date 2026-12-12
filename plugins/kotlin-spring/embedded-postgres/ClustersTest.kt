package {{package}}.database

import java.nio.file.Path
import java.time.Duration
import java.util.UUID
import kotlin.concurrent.thread
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

/**
 * The servers a JVM runs (skrymer-ai ADR 0037), each on a [Clusters] of its own, so stopping them at
 * exit leaves the servers the other tests' contexts share alone.
 */
class ClustersTest {
    private val binaries = Path.of(
        System.getenv("APP_POSTGRES_BINARIES") ?: error("run the tests through Gradle, which names the binaries"),
    )

    private fun home() =
        Path.of(System.getProperty(DATA_DIR, DEFAULT_DATA_DIR), "clusters-${UUID.randomUUID()}").toAbsolutePath()

    @Test
    fun `at exit every server still running is stopped, a context's among them, once its time to close has run out`() {
        // Given a server a context holds, and one whose context never took it, as a context that failed leaves it
        val clusters = Clusters()
        val held = clusters.lease(binaries, home()).also { it.claim() }
        val untaken = clusters.lease(binaries, home())

        // When the JVM exits, and the context never closes
        clusters.stopAtExit(Duration.ZERO)

        // Then both servers have stopped
        assertThat(listOf(held, untaken).map { it.server.isRunning }).containsOnly(false)
    }

    @Test
    fun `at exit a context closing in time stops its server itself, in its own order, and the exit waits no longer`() {
        // Given a server a context holds
        val clusters = Clusters()
        val held = clusters.lease(binaries, home()).also { it.claim() }

        // When the JVM exits, and the context closes a moment later, well within its time
        val closing = thread { Thread.sleep(CLOSES_AFTER.toMillis()); held.destroy() }
        val began = System.nanoTime()
        clusters.stopAtExit(Duration.ofSeconds(WAIT_SECONDS))
        val waited = Duration.ofNanos(System.nanoTime() - began)
        closing.join()

        // Then the server has stopped, and the exit went on as soon as the context had closed
        assertThat(held.server.isRunning).isFalse()
        assertThat(waited).isLessThan(Duration.ofSeconds(WAIT_SECONDS))
    }

    private companion object {
        const val DATA_DIR = "app.data-dir"
        const val DEFAULT_DATA_DIR = "build/test-data/default"
        const val WAIT_SECONDS = 20L
        val CLOSES_AFTER: Duration = Duration.ofMillis(200)
    }
}
