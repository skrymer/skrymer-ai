package {{package}}.localapi

import io.modelcontextprotocol.client.McpClient
import io.modelcontextprotocol.client.McpSyncClient
import io.modelcontextprotocol.client.transport.HttpClientStreamableHttpTransport
import io.modelcontextprotocol.client.transport.McpHttpClientTransportAuthorizationException
import java.net.http.HttpRequest
import java.time.Duration
import org.springframework.http.HttpHeaders

/**
 * An MCP client of the backend's `/mcp` endpoint on the loopback [port], as an agent such as Claude
 * Code connects to it (skrymer-ai ADR 0036): the MCP Java SDK's streamable HTTP transport, with
 * [token] as its bearer credential, none when null, [origin] as its Origin when given, and [endpoint]
 * the path MCP is served at. Close it after use; `initialize()` connects it.
 */
fun localMcpClient(port: Int, token: String?, origin: String? = null, endpoint: String = "/mcp"): McpSyncClient {
    // Every request the transport sends starts from a copy of this one.
    val request = HttpRequest.newBuilder()
    if (token != null) request.header(HttpHeaders.AUTHORIZATION, "Bearer $token")
    if (origin != null) request.header(HttpHeaders.ORIGIN, origin)
    val transport = HttpClientStreamableHttpTransport.builder("http://127.0.0.1:$port")
        .endpoint(endpoint)
        .requestBuilder(request)
        .build()
    return McpClient.sync(transport).requestTimeout(Duration.ofSeconds(10)).build()
}

/** The HTTP status the MCP endpoint refused [call] with, as the client saw it; null when it went through. */
fun refusedStatus(call: () -> Unit): Int? =
    try {
        call()
        null
    } catch (failure: Exception) {
        generateSequence<Throwable>(failure) { it.cause }
            .filterIsInstance<McpHttpClientTransportAuthorizationException>()
            .firstOrNull()?.responseInfo?.statusCode()
            ?: throw failure
    }
