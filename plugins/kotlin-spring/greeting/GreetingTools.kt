package {{package}}.greeting.api

import {{package}}.greeting.domain.Greeting
import {{package}}.greeting.service.Greetings
import org.springframework.ai.mcp.annotation.McpTool
import org.springframework.ai.mcp.annotation.McpToolParam
import org.springframework.stereotype.Component

/**
 * The example's MCP tools, for AI agents at `/mcp` (skrymer-ai ADR 0036): an inbound adapter beside
 * GreetingController, calling the same service, so the two answer alike. A tool's description is
 * what the agent reads to choose it.
 */
@Component
class GreetingTools(private val greetings: Greetings) {
    @McpTool(
        name = "greet",
        description = "Greets a person by name; a blank name greets the world.",
        annotations = McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false, openWorldHint = false),
    )
    fun greet(
        @McpToolParam(description = "The name of the person to greet", required = false) name: String?,
    ): Greeting = greetings.greet(name.orEmpty())
}
