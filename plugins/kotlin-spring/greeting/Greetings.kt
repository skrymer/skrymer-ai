package {{package}}.greeting.service

import {{package}}.greeting.domain.Greeting
import org.springframework.stereotype.Service

/**
 * Greets: the one use case behind the inbound adapters, the REST controller and, when the app serves
 * MCP, the MCP tool, so an agent and the UI get the same answer (skrymer-ai ADR 0036).
 */
@Service
class Greetings {
    fun greet(name: String): Greeting = Greeting.of(name)
}
