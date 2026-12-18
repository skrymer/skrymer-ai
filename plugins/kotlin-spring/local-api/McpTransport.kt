package {{package}}.localapi

import io.modelcontextprotocol.spec.McpStreamableServerSession
import io.modelcontextprotocol.spec.McpStreamableServerTransportProvider
import java.util.Collections
import java.util.WeakHashMap
import org.springframework.ai.mcp.server.webmvc.transport.WebMvcStreamableServerTransportProvider
import org.springframework.context.SmartLifecycle
import org.springframework.context.annotation.Primary
import org.springframework.context.event.EventListener
import org.springframework.stereotype.Component
import org.slf4j.LoggerFactory
import reactor.core.publisher.Mono
import reactor.core.scheduler.Schedulers

/**
 * MCP's transport, Spring AI's streamable HTTP one serving `/mcp`, with the sessions agents open on
 * it closed when they must be (skrymer-ai ADR 0036):
 * - when the API key is regenerated ([ApiKeyRegenerated]): an agent's next request with the old key
 *   is refused, as every request with it is, and its open stream's close starts now rather than
 *   waiting for it to next write;
 * - as the app stops, before the web server's graceful shutdown waits for the requests still open.
 *   Spring AI gives the STREAMABLE transport no lifecycle, so an agent's open stream would hold the
 *   app's quit for the whole shutdown phase. The default phase stops before the graceful shutdown's.
 *
 * The MCP server runs on this, the primary transport, and so hands it the factory that starts each
 * session, which it wraps to keep the sessions it starts ([OpenSessions]); Spring AI's provider still
 * serves `/mcp`.
 */
@Component
@Primary
class McpTransport(private val provider: WebMvcStreamableServerTransportProvider) :
    McpStreamableServerTransportProvider by provider,
    SmartLifecycle {
    private val sessions = OpenSessions()

    @Volatile
    private var running = false

    override fun setSessionFactory(factory: McpStreamableServerSession.Factory) =
        provider.setSessionFactory { request -> factory.startSession(request).also { sessions.add(it.session()) } }

    /** Closes every session open now, ending its streams; the agents behind them reconnect with the new key. */
    @EventListener(ApiKeyRegenerated::class)
    fun closeSessions() = sessions.closeAll()

    override fun closeGracefully(): Mono<Void> = provider.closeGracefully().doOnSuccess { sessions.clear() }

    override fun start() {
        running = true
    }

    /** Closes the transport, and every session's streams with it; requests from then on are answered 503. */
    override fun stop() {
        if (running) {
            running = false
            closeGracefully().block()
        }
    }

    override fun isRunning() = running

    override fun getPhase() = SmartLifecycle.DEFAULT_PHASE

    /** Skipped when a context is paused, as the tests' cached ones are: a closed transport never reopens. */
    override fun isPauseable() = false
}

/**
 * The sessions [McpTransport] has started, held weakly, so one the provider drops on its own, deleted
 * by its agent, is let go. The garbage collector may clear one at any moment, even between counting
 * the sessions and walking them: a WeakHashMap "may behave as though an unknown thread is silently
 * removing entries" (https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/WeakHashMap.html).
 */
internal class OpenSessions {
    private val held: MutableSet<McpStreamableServerSession> =
        Collections.synchronizedSet(Collections.newSetFromMap(WeakHashMap()))

    fun add(session: McpStreamableServerSession) {
        held.add(session)
    }

    /** How many sessions WeakHashMap counts now, which includes one the collector cleared but hasn't queued yet. */
    fun counted(): Int = held.size

    /**
     * Every session still held, each let go. Copied by a loop, which asks `hasNext()` before each
     * `next()`, and WeakHashMap's `hasNext()` holds the key it found. Kotlin's `toList()` takes a lone
     * session with `iterator().next()` once `size` says 1, but `size` still counts an entry the
     * collector cleared and hasn't queued yet, so `next()` threw NoSuchElementException (skrymer-ai #341).
     */
    fun takeAll(): List<McpStreamableServerSession> = synchronized(held) {
        buildList { for (session in held) add(session) }.also { held.clear() }
    }

    /**
     * Starts closing every session still held, each on a boundedElastic worker, and doesn't await the
     * closes, as Spring AI's provider closes a session it evicts. Until a session's close runs, its
     * old stream can still carry what the server pushes, though every new request needs the new key.
     * The SDK closes a session's stream under the lock its writes hold, so awaiting would let one
     * stuck writing to an agent that stopped reading hold the caller, the request that regenerated the
     * key, and every session after it. Such a close holds its worker until the write gives up, one
     * worker per stuck session, which is accepted: no timeout would free it, since the SDK's lock isn't
     * interruptible. A close that fails is logged.
     */
    fun closeAll() {
        for (session in takeAll()) {
            Mono.defer { session.closeGracefully() }
                .subscribeOn(Schedulers.boundedElastic())
                .subscribe({}, { failure -> log.warn("MCP session {} didn't close", session.id, failure) })
        }
    }

    fun clear() = held.clear()

    private companion object {
        val log = LoggerFactory.getLogger(OpenSessions::class.java)
    }
}
