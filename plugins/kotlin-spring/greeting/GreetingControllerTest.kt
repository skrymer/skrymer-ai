package {{package}}.greeting.api

import {{package}}.localapi.localCaller
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.test.web.servlet.assertj.MockMvcTester

/** The example endpoint, `GET /api/greetings`, which the UI and scripts call (skrymer-ai ADR 0036). */
@SpringBootTest
@AutoConfigureMockMvc
class GreetingControllerTest {
    @Autowired
    lateinit var mvc: MockMvcTester

    @Test
    fun `the endpoint greets the name it is given`() {
        // Given a name

        // When the UI asks for its greeting
        val result = mvc.get().uri("/api/greetings").param("name", "Ada").with(localCaller()).exchange()

        // Then the greeting comes back
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().isLenientlyEqualTo("""{"message":"Hello, Ada!"}""")
    }

    @Test
    fun `the endpoint greets the world when no name is given`() {
        // Given no name

        // When the UI asks for a greeting
        val result = mvc.get().uri("/api/greetings").with(localCaller()).exchange()

        // Then the world is greeted
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().isLenientlyEqualTo("""{"message":"Hello, world!"}""")
    }
}
