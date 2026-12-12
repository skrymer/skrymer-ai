package {{package}}.localapi

import {{package}}.Application
import io.modelcontextprotocol.server.McpSyncServer
import java.io.InputStream
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource
import kotlin.time.measureTime
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.builder.SpringApplicationBuilder
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.http.HttpHeaders
import tools.jackson.databind.json.JsonMapper

/**
 * The sessions agents hold on `/mcp` (skrymer-ai ADR 0036): regenerating the API key closes them,
 * streams and all, and so does quitting the app, before the web server's graceful shutdown waits for
 * the requests still open, which an agent's stream would hold for the whole shutdown phase.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class McpSessionsTest {
    @LocalServerPort
    var port = 0

    @Autowired
    lateinit var keys: ApiKeys

    @Autowired
    lateinit var server: McpSyncServer

    @Test
    fun `regenerating the API key closes an agent's open stream, and refuses its next request`() {
        // Given an agent's session on the key generated, with its stream open
        val session = McpSession.open(port, keys.generate().key)
        val stream = session.listen(server)

        // When the user regenerates the key
        keys.generate()

        // Then the stream ends, and the agent's next request, with the old key, is refused as unauthorised
        assertThat(stream.endsWithin(STREAM_ENDS)).isTrue()
        assertThat(session.ping()).isEqualTo(UNAUTHORIZED)
    }

    @Test
    fun `quitting with an agent's stream open stops the app in seconds, not the shutdown phase`() {
        // Given the app running on its own, and an agent's session on it with its stream open
        val app = SpringApplicationBuilder(Application::class.java)
            .run("--server.port=0", "--app.data-dir=build/test-data/mcp-${UUID.randomUUID()}")
        val port = app.environment.getRequiredProperty("local.server.port", Int::class.java)
        val session = McpSession.open(port, app.getBean(ApiKeys::class.java).generate().key)
        val stream = session.listen(app.getBean(McpSyncServer::class.java))

        // When the app is closed, as the shell's SIGTERM closes it
        val took = measureTime { app.close() }

        // Then it stopped well within the 20s shutdown phase, its stream ended by the server
        assertThat(took).isLessThan(QUIT_TAKES)
        assertThat(stream.endsWithin(STREAM_ENDS)).isTrue()
    }
}

/** A session on `/mcp` at the loopback [port], opened with [key], as an agent holds one, over plain HTTP. */
private class McpSession(val port: Int, val key: String, val id: String, val version: String) {
    /**
     * The session's stream for the server's own messages, its GET, once open. The server sends no
     * headers until its first message, so [server] tells every session its tools changed until this
     * one's stream carries it.
     */
    fun listen(server: McpSyncServer): McpStream {
        val response = http.sendAsync(request().header(HttpHeaders.ACCEPT, EVENT_STREAM).GET().build(), BODY)
        val deadline = TimeSource.Monotonic.markNow() + STREAM_ENDS
        while (!response.isDone && deadline.hasNotPassedNow()) {
            server.notifyToolsListChanged()
            Thread.sleep(NOTIFY_EVERY_MS)
        }
        assertThat(response.getNow(null)?.statusCode()).describedAs("the stream's status").isEqualTo(OK)
        return McpStream(response.join().body())
    }

    /** The status a ping in this session is answered with. */
    fun ping(): Int = post(request(), """{"jsonrpc":"2.0","id":2,"method":"ping"}""").statusCode()

    private fun request() = HttpRequest.newBuilder(endpoint(port))
        .header(HttpHeaders.AUTHORIZATION, "Bearer $key")
        .header("Mcp-Session-Id", id)
        .header("MCP-Protocol-Version", version)

    companion object {
        private val http: HttpClient = HttpClient.newHttpClient()
        private val json = JsonMapper()

        /** A session [key] opens: initialize, at the version the server answers, then the client's acknowledgement. */
        fun open(port: Int, key: String): McpSession {
            val initialize = """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":""" +
                """"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}"""
            val start = HttpRequest.newBuilder(endpoint(port)).header(HttpHeaders.AUTHORIZATION, "Bearer $key")
            val opened = post(start, initialize)
            assertThat(opened.statusCode()).isEqualTo(OK)
            val id = opened.headers().firstValue("Mcp-Session-Id").orElseThrow()
            val version = json.readTree(opened.body().readAllBytes())["result"]["protocolVersion"].asString()
            val session = McpSession(port, key, id, version)
            val initialized = post(session.request(), """{"jsonrpc":"2.0","method":"notifications/initialized"}""")
            assertThat(initialized.statusCode()).isEqualTo(ACCEPTED)
            return session
        }

        private fun post(request: HttpRequest.Builder, body: String): HttpResponse<InputStream> = http.send(
            request.header(HttpHeaders.CONTENT_TYPE, "application/json")
                .header(HttpHeaders.ACCEPT, "application/json, $EVENT_STREAM")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build(),
            BODY,
        )

        private fun endpoint(port: Int) = URI.create("http://127.0.0.1:$port/mcp")
    }
}

/** An open stream of server-sent events, read to its end on a thread of its own. */
private class McpStream(body: InputStream) {
    private val ended = CompletableFuture.runAsync { body.use { while (it.read() != -1) Unit } }

    /** Whether the server ended the stream within [timeout]. */
    fun endsWithin(timeout: kotlin.time.Duration): Boolean =
        runCatching { ended.get(timeout.inWholeMilliseconds, TimeUnit.MILLISECONDS) }.isSuccess
}

private val BODY = HttpResponse.BodyHandlers.ofInputStream()
private val STREAM_ENDS = 5.seconds
private val QUIT_TAKES = 10.seconds
private const val NOTIFY_EVERY_MS = 100L
private const val EVENT_STREAM = "text/event-stream"
private const val OK = 200
private const val ACCEPTED = 202
private const val UNAUTHORIZED = 401
