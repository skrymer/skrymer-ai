package {{package}}.localapi

import io.modelcontextprotocol.spec.McpSchema
import io.modelcontextprotocol.spec.McpStreamableServerSession
import java.lang.ref.Reference
import java.lang.ref.WeakReference
import java.time.Duration
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Timeout
import reactor.core.publisher.Mono

/**
 * The sessions MCP's transport holds weakly, which the garbage collector may clear at any moment:
 * closing them, as a new API key does, takes whatever is left, never failing on one cleared midway,
 * and starts each close without awaiting it, so one that blocks or fails never holds the caller.
 */
class OpenSessionsTest {
    @Test
    fun `taking the sessions just after the collector clears the only one is never an error`() {
        // Given sessions held, each round only one, which nothing else holds, as one its agent deleted
        val sessions = OpenSessions()

        // When the collector clears it, and the sessions are taken at once, before it has tidied up after it
        val rounds = List(ROUNDS) {
            collect(addUnheld(sessions))
            // Still counted though cleared: the window in which toList() reached for an element that wasn't there
            val inWindow = sessions.counted() == 1
            inWindow to runCatching { sessions.takeAll() }
        }

        // Then every take succeeded, with nothing left to hand over
        val taken = rounds.map { (_, take) -> take }
        assertThat(taken.mapNotNull { it.exceptionOrNull() }).isEmpty()
        assertThat(taken.map { it.getOrNull() }).containsOnly(emptyList())
        // And at least one take came in that window, else this run proved nothing about it: skipped, not passed
        assumeTrue(rounds.any { (inWindow, _) -> inWindow }) {
            "no round took the sessions while a cleared one was still counted, so the race was never reached"
        }
    }

    @Test
    fun `a session still held is handed over, once, beside one the collector cleared`() {
        // Given a session held, as one its agent keeps open, and another that nothing holds, since cleared
        val sessions = OpenSessions()
        val open = session()
        sessions.add(open)
        collect(addUnheld(sessions))

        // When the sessions are taken twice
        val first = sessions.takeAll()
        val second = sessions.takeAll()

        // Then the first take hands over the held one alone, and the second has nothing left
        assertThat(first).containsExactly(open)
        assertThat(second).isEmpty()
    }

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    fun `closing the sessions holds the caller on none, though one's close blocks and another's throws`() {
        // Given a session whose close blocks its thread, as the SDK's waits on a write stuck under its lock,
        // one whose close throws, and another
        val sessions = OpenSessions()
        val release = CountDownLatch(1)
        val closed = CountDownLatch(1)
        val stuck = session { Mono.fromRunnable { release.await() } }
        val failing = session { error("the session's close failed") }
        val other = session { Mono.fromRunnable { closed.countDown() } }
        listOf(stuck, failing, other).forEach(sessions::add)

        try {
            // When they are closed
            sessions.closeAll()

            // Then closing returned, and the other closes
            assertThat(closed.await(CLOSED_WITHIN.inWholeMilliseconds, TimeUnit.MILLISECONDS)).isTrue()
        } finally {
            release.countDown()
        }
        // Each was held throughout, so the collector never took one from the sessions
        Reference.reachabilityFence(listOf(stuck, failing, other))
    }

    /** A session the server might start, closing as [closes] says, else as the SDK does. */
    private fun session(closes: (() -> Mono<Void>)? = null) = object : McpStreamableServerSession(
        UUID.randomUUID().toString(),
        McpSchema.ClientCapabilities.builder().build(),
        McpSchema.Implementation.builder("agent", "1").build(),
        Duration.ofSeconds(1),
        emptyMap(),
        emptyMap(),
    ) {
        override fun closeGracefully(): Mono<Void> = closes?.invoke() ?: super.closeGracefully()
    }

    /**
     * Adds a session that nothing else holds once this returns, and a reference that tells when the
     * collector has cleared it: made here, so no local of the test's own holds it.
     */
    private fun addUnheld(sessions: OpenSessions): WeakReference<*> {
        val session = session()
        sessions.add(session)
        return WeakReference(session)
    }

    /**
     * Allocates until the collector has cleared [cleared]: a young collection, cheaper than a full one.
     * Should the session have reached the old generation, which a young collection leaves alone, it
     * asks for full collections once allocating has gone on a while: the one place a test needs them.
     */
    @Suppress("ExplicitGarbageCollectionCall")
    private fun collect(cleared: WeakReference<*>) {
        val started = TimeSource.Monotonic.markNow()
        while (cleared.get() != null) {
            check(started.elapsedNow() < COLLECTED_WITHIN) { "the collector never cleared the session" }
            if (started.elapsedNow() < YOUNG_FOR) garbage = ByteArray(GARBAGE_BYTES) else System.gc()
        }
    }

    private companion object {
        /** Where each allocation goes, so the compiler can't drop it as unused. */
        @Volatile
        var garbage = ByteArray(0)
    }
}

// toList() threw in about half the rounds (43 to 61 in 100, measured): all 20 missing it is about one run in 100,000.
private const val ROUNDS = 20
private const val GARBAGE_BYTES = 1 shl 16
private val YOUNG_FOR = 1.seconds
private val COLLECTED_WITHIN = 10.seconds
private val CLOSED_WITHIN = 5.seconds
