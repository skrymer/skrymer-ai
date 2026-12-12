package {{package}}.greeting.domain

/**
 * A greeting: the example domain, pure Kotlin, which the REST endpoint reaches through the service,
 * as an MCP tool does too when the app serves MCP (skrymer-ai ADR 0036). Replace it with the app's own.
 */
data class Greeting(val message: String) {
    companion object {
        /** The greeting for [name], trimmed; a blank name greets the world. */
        fun of(name: String): Greeting = Greeting("Hello, ${name.trim().ifEmpty { "world" }}!")
    }
}
