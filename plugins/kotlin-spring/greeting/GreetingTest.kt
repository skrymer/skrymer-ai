package {{package}}.greeting.domain

import kotlin.test.Test
import kotlin.test.assertEquals

/** The example domain's one rule: whom a greeting greets (skrymer-ai ADR 0036). */
class GreetingTest {
    @Test
    fun `a greeting greets the name given, trimmed`() {
        // Given a name with spaces around it
        val name = "  Ada "

        // When it is greeted
        val greeting = Greeting.of(name)

        // Then the greeting names it without them
        assertEquals("Hello, Ada!", greeting.message)
    }

    @Test
    fun `a blank name greets the world`() {
        // Given no name, and one of spaces alone
        val names = listOf("", "   ")

        // When each is greeted
        val messages = names.map { Greeting.of(it).message }

        // Then each greets the world
        assertEquals(listOf("Hello, world!", "Hello, world!"), messages)
    }
}
