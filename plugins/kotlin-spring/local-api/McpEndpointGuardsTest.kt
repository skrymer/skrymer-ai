package {{package}}.localapi

import java.net.Socket
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort

/**
 * The guards on the MCP endpoint, `/mcp`, through a real MCP client over the backend's socket
 * (skrymer-ai ADR 0036): the local API's Host and Origin checks, and the API key alone, since an
 * agent is an external caller. Neither of the shell's tokens reaches it: the shell has no use for
 * MCP, and the renderer's calls never leave `/api`.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class McpEndpointGuardsTest {
    @LocalServerPort
    var port = 0

    @Autowired
    lateinit var keys: ApiKeys

    @Value("\${spring.application.name}")
    lateinit var appName: String

    @Test
    fun `an agent with the API key connects`() {
        // Given a key generated, as the user does in Settings ▸ API key…
        val key = keys.generate().key

        // When an MCP client connects with it, sending no Origin
        val result = localMcpClient(port, key).use { it.initialize() }

        // Then the server answers its handshake, by the app's name
        assertThat(result.serverInfo().name()).isEqualTo(appName)
    }

    @Test
    fun `an agent with no credential, or a wrong key, is refused as unauthorised`() {
        // Given a key generated, and clients without credentials and with a wrong key
        keys.generate()
        val tokens = listOf(null, "api_${"x".repeat(43)}")

        // When each connects
        val statuses = tokens.map { token -> refusedStatus { localMcpClient(port, token).use { it.initialize() } } }

        // Then each is refused with 401
        assertThat(statuses).containsOnly(UNAUTHORIZED)
    }

    @Test
    fun `neither the UI's token nor the shell's own reaches MCP`() {
        // Given the tokens the shell passes the backend, which the test context holds

        // When an MCP client connects with each
        val statuses = listOf(TEST_UI_TOKEN, TEST_SHELL_TOKEN).map { token ->
            refusedStatus { localMcpClient(port, token).use { it.initialize() } }
        }

        // Then each is forbidden
        assertThat(statuses).containsOnly(FORBIDDEN)
    }

    @Test
    fun `an agent sending a foreign origin is refused, though it has the key`() {
        // Given a key generated, and a page on another site, and an opaque origin
        val key = keys.generate().key
        val origins = listOf("https://attacker.example", "null")

        // When an MCP client connects with the key from each
        val statuses = origins.map { origin ->
            refusedStatus { localMcpClient(port, key, origin).use { it.initialize() } }
        }

        // Then each is forbidden
        assertThat(statuses).containsOnly(FORBIDDEN)
    }

    @Test
    fun `a request for a foreign host is refused as misdirected, though it has the key`() {
        // Given a key generated, and an initialize request a rebound DNS name sent
        val key = keys.generate().key

        // When it is sent to the backend's socket naming that host, which an HTTP client won't set, so by hand
        val status = statusOfInitialize(host = "attacker.example:$port", key = key)

        // Then it is refused as misdirected
        assertThat(status).isEqualTo(MISDIRECTED)
    }

    /** The status `/mcp` answers an initialize request with [key] naming [host], written on a socket of its own. */
    private fun statusOfInitialize(host: String, key: String): Int {
        val body = """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25",""" +
            """"capabilities":{},"clientInfo":{"name":"test","version":"1"}}}"""
        Socket("127.0.0.1", port).use { socket ->
            val head = listOf(
                "POST /mcp HTTP/1.1",
                "Host: $host",
                "Authorization: Bearer $key",
                "Content-Type: application/json",
                "Accept: application/json, text/event-stream",
                "Content-Length: ${body.toByteArray().size}",
                "Connection: close",
            )
            // A backend that never answers fails the test in seconds, rather than hanging it.
            socket.soTimeout = SOCKET_TIMEOUT_MS
            socket.getOutputStream().write((head.joinToString(CRLF, postfix = CRLF + CRLF) + body).toByteArray())
            val statusLine = socket.getInputStream().bufferedReader().readLine()
            assertThat(statusLine).describedAs("the backend's status line").isNotNull()
            return statusLine.split(' ')[1].toInt()
        }
    }
}

/**
 * The guards on MCP served at another path than `/mcp`: the API key alone still reaches it, since the
 * local API's rule follows Spring AI's endpoint property rather than naming the path.
 */
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = ["spring.ai.mcp.server.streamable-http.mcp-endpoint=$MOVED_ENDPOINT"],
)
class McpEndpointMovedTest {
    @LocalServerPort
    var port = 0

    @Autowired
    lateinit var keys: ApiKeys

    @Test
    fun `MCP at another path still takes the API key alone, refusing the UI's token and the shell's`() {
        // Given MCP served at another path, and a key generated
        val key = keys.generate().key

        // When an MCP client connects there with the key, and with each of the shell's tokens
        val withKey = refusedStatus { localMcpClient(port, key, endpoint = MOVED_ENDPOINT).use { it.initialize() } }
        val withTokens = listOf(TEST_UI_TOKEN, TEST_SHELL_TOKEN).map { token ->
            refusedStatus { localMcpClient(port, token, endpoint = MOVED_ENDPOINT).use { it.initialize() } }
        }

        // Then the key connects, and each token is forbidden
        assertThat(withKey).isNull()
        assertThat(withTokens).containsOnly(FORBIDDEN)
    }
}

private const val MOVED_ENDPOINT = "/agents/mcp"
private const val SOCKET_TIMEOUT_MS = 10_000
private const val CRLF = "\r\n"
private const val MISDIRECTED = 421
private const val FORBIDDEN = 403
private const val UNAUTHORIZED = 401
