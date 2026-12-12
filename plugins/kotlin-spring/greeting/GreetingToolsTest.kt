package {{package}}.greeting.api

import {{package}}.localapi.ApiKeys
import {{package}}.localapi.localMcpClient
import io.modelcontextprotocol.spec.McpSchema.CallToolRequest
import io.modelcontextprotocol.spec.McpSchema.TextContent
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import tools.jackson.databind.json.JsonMapper

/**
 * The example's MCP tool, `greet`, as an agent calls it through a real MCP client over the backend's
 * socket, with the API key (skrymer-ai ADR 0036): it is listed, and answers what the REST endpoint
 * answers, since both call the same service.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class GreetingToolsTest {
    @LocalServerPort
    var port = 0

    @Autowired
    lateinit var keys: ApiKeys

    private val json = JsonMapper()

    @Test
    fun `an agent with the API key lists the greet tool and calls it, getting what the REST endpoint answers`() {
        // Given a key generated, and a client connected with it
        val key = keys.generate().key
        localMcpClient(port, key).use { client ->
            client.initialize()

            // When the agent lists the tools, and calls greet for a name
            val tools = client.listTools().tools()
            val result = client.callTool(CallToolRequest("greet", mapOf("name" to "Ada")))

            // Then greet is listed, read-only, and its answer is the REST endpoint's for the same name
            val greet = tools.single { it.name() == "greet" }
            assertThat(greet.annotations().readOnlyHint()).isTrue()
            assertThat(result.isError()).isNotEqualTo(true)
            val text = (result.content().single() as TextContent).text()
            assertThat(json.readTree(text)).isEqualTo(json.readTree(rest("/api/greetings?name=Ada", key)))
        }
    }

    /** What the REST endpoint at [path] answers a script with [key]. */
    private fun rest(path: String, key: String): String {
        val request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:$port$path"))
            .header("Authorization", "Bearer $key")
            .build()
        val response = HttpClient.newHttpClient().use { it.send(request, HttpResponse.BodyHandlers.ofString()) }
        assertThat(response.statusCode()).isEqualTo(200)
        return response.body()
    }
}
