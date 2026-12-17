package {{package}}.greeting.api

{{imports}}

/** The example endpoint, `GET /api/greetings`, which the UI calls through the client generated from openapi.json. */
{{context}}@SpringBootTest
{{mockMvc}}class GreetingControllerTest {
    @Autowired
    lateinit var {{field}}

    @Test
    fun `the endpoint greets the name it is given`() {
        // Given a name

        // When the UI asks for its greeting
        val result = {{mvc}}.get().uri("/api/greetings").param("name", "Ada"){{caller}}.exchange()

        // Then the greeting comes back
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().isLenientlyEqualTo("""{"message":"Hello, Ada!"}""")
    }

    @Test
    fun `the endpoint greets the world when no name is given`() {
        // Given no name

        // When the UI asks for a greeting
        val result = {{mvc}}.get().uri("/api/greetings"){{caller}}.exchange()

        // Then the world is greeted
        assertThat(result).hasStatusOk()
        assertThat(result).bodyJson().isLenientlyEqualTo("""{"message":"Hello, world!"}""")
    }
}
