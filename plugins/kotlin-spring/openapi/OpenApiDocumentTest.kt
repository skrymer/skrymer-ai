package {{package}}

{{imports}}

/**
 * Writes the OpenAPI document springdoc-openapi generates from the controllers to openapi.json, which is
 * committed (skrymer-ai ADR 0040). The build's test task names the file, so every Gradle test run writes
 * it; other runners, the IDE's and pitest's, skip it. It has the annotations of the app's other tests, so
 * it shares their context. Its keys and tags are sorted and the server URL dropped, so the file changes
 * only with the API.
 */
{{context}}@SpringBootTest
{{mockMvc}}@EnabledIfSystemProperty(named = "openapi.document", matches = ".+")
class OpenApiDocumentTest {
    @Autowired
    lateinit var {{field}}

    @Test
    fun `the document describes every endpoint the controllers serve`() {
        // Given the app's controllers, as springdoc-openapi reads them

        // When their document is asked for
        val result = {{mvc}}.get().uri("/v3/api-docs"){{caller}}.exchange()

        // Then it is served, and written sorted to the file the build names
        assertThat(result).hasStatusOk()
        val document = sortedTags(MAPPER.readValue<Map<String, Any?>>(result.response.contentAsByteArray) - "servers")
        val text = MAPPER.writer().with(PRETTY).writeValueAsString(document)
        File(System.getProperty("openapi.document")).writeText("$text\n")
    }
}

/**
 * [document] with its tags sorted, its own by name and each operation's: springdoc lists them in the order
 * it finds the controllers, which carries no meaning. Every other list keeps its order, which does.
 */
@Suppress("UNCHECKED_CAST")
private fun sortedTags(document: Map<String, Any?>): Map<String, Any?> {
    val tags = (document["tags"] as List<Map<String, Any?>>?)?.sortedBy { it["name"] as String }
    val paths = (document["paths"] as Map<String, Map<String, Any?>>?)?.mapValues { (_, item) ->
        item.mapValues { (_, operation) -> (operation as? Map<String, Any?>)?.let(::withSortedTags) ?: operation }
    }
    return document + listOfNotNull(tags?.let { "tags" to it }, paths?.let { "paths" to it })
}

/** [operation] with its tags sorted. */
@Suppress("UNCHECKED_CAST")
private fun withSortedTags(operation: Map<String, Any?>): Map<String, Any?> =
    (operation["tags"] as List<String>?)?.let { operation + ("tags" to it.sorted()) } ?: operation

/** Reads decimals exactly, and writes each object's keys sorted. */
private val MAPPER = JsonMapper.builder()
    .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
    .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
    .build()

/** Each key and each array element on a line of its own, as JSON.stringify(document, null, 2) writes them. */
private val PRETTY = DefaultPrettyPrinter(
    Separators.createDefaultInstance()
        .withObjectNameValueSpacing(Separators.Spacing.AFTER)
        .withObjectEmptySeparator("")
        .withArrayEmptySeparator(""),
).withArrayIndenter(DefaultIndenter.SYSTEM_LINEFEED_INSTANCE)
