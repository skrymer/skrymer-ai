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
import reactor.core.publisher.Mono

/**
 * MCP's transport, Spring AI's streamable HTTP one serving `/mcp`, with the sessions agents open on
 * it closed when they must be (skrymer-ai ADR 0036):
 * - when the API key is regenerated ([ApiKeyRegenerated]): an agent's next request with the old key
 *   is refused, as every request with it is, and its open stream ends now rather than whenever it
 *   next writes;
 * - as the app stops, before the web server's graceful shutdown waits for the requests still open.
 *   Spring AI gives the STREAMABLE transport no lifecycle, so an agent's open stream would hold the
 *   app's quit for the whole shutdown phase. The default phase stops before the graceful shutdown's.
 *
 * The MCP server runs on this, the primary transport, and so hands it the factory that starts each
 * session, which it wraps to keep the sessions it starts; Spring AI's provider still serves `/mcp`.
 * The sessions are held weakly, so one the provider drops on its own, deleted by its agent, is let go.
 */
@Component
@Primary
class McpTransport(private val provider: WebMvcStreamableServerTransportProvider) :
    McpStreamableServerTransportProvider by provider,
    SmartLifecycle {
    private val sessions: MutableSet<McpStreamableServerSession> =
        Collections.synchronizedSet(Collections.newSetFromMap(WeakHashMap()))

    @Volatile
    private var running = false

    override fun setSessionFactory(factory: McpStreamableServerSession.Factory) =
        provider.setSessionFactory { request -> factory.startSession(request).also { sessions.add(it.session()) } }

    /** Closes every session open now, ending its streams; the agents behind them reconnect with the new key. */
    @EventListener(ApiKeyRegenerated::class)
    fun closeSessions() {
        val open = synchronized(sessions) { sessions.toList().also { sessions.clear() } }
        open.forEach { it.closeGracefully().onErrorComplete().block() }
    }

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
