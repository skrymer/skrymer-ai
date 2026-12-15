# OpenAPI: the document, generated from the controllers

A REST API is described by one OpenAPI document, `openapi.json` in the root, which springdoc-openapi
generates from the controllers and their types (skrymer-ai ADR 0040). It is committed, and the
frontend generates its client, query options and mocks from it, so it is the API's contract. This
page covers the build and the test that write it, for a project set up by hand, and how to read and
shape it.

## The build

Setup names this as a step by hand for a Spring REST backend without it. The block below is what the
wizard writes. Put the dependency in the build's own `dependencies` block, and use the
`-webflux-api` starter on WebFlux. springdoc is a test dependency, so the app's jar ships none of it.
On Spring Boot 3 it is springdoc's 2.8 line, and the test imports Jackson 2's `com.fasterxml.jackson`
for `tools.jackson`. The block is Kotlin DSL: a Groovy `build.gradle` translates it.

```kotlin
dependencies {
	testImplementation("org.springdoc:springdoc-openapi-starter-webmvc-api:3.3.0")
}

// The REST API's OpenAPI document, which springdoc-openapi, on the tests' classpath alone, generates from the
// controllers: each test run writes it to openapi.json, which is committed with the change. The check and CI
// regenerate it and fail on a difference (skrymer-ai ADR 0040).
tasks.test {
	systemProperty("openapi.document", "openapi.json")
	outputs.file("openapi.json")
}
```

`application.properties` names the responses JSON:

```properties
# The OpenAPI document the tests generate, committed as openapi.json (skrymer-ai ADR 0040), says the responses
# are JSON rather than */*. springdoc is on the tests' classpath alone, so the running app serves no document.
springdoc.default-produces-media-type=application/json
```

## The test that writes it

The test runs in the app's package, `src/test/kotlin/<app package>/OpenApiDocumentTest.kt`, and starts the
context the app's other tests start, by having their annotations. This is the wizard's for an app in
`com.acme.shop` on PostgreSQL, whose context test runs on a Testcontainers database. On a database the
app runs itself there is no `@Import`. A desktop backend's test has `@AutoConfigureMockMvc` and an
autowired `MockMvcTester`, as its endpoints' tests do, and its request goes `.with(localCaller())`.

```kotlin
package com.acme.shop

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.condition.EnabledIfSystemProperty
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.context.annotation.Import
import org.springframework.test.web.servlet.assertj.MockMvcTester
import org.springframework.web.context.WebApplicationContext
import tools.jackson.core.util.DefaultIndenter
import tools.jackson.core.util.DefaultPrettyPrinter
import tools.jackson.core.util.Separators
import tools.jackson.databind.DeserializationFeature
import tools.jackson.databind.SerializationFeature
import tools.jackson.databind.json.JsonMapper
import tools.jackson.module.kotlin.readValue
import java.io.File

/**
 * Writes the OpenAPI document springdoc-openapi generates from the controllers to openapi.json, which is
 * committed (skrymer-ai ADR 0040). The build's test task names the file, so every Gradle test run writes
 * it; other runners, the IDE's and pitest's, skip it. It has the annotations of the app's other tests, so
 * it shares their context. Its keys and tags are sorted and the server URL dropped, so the file changes
 * only with the API.
 */
@Import(TestcontainersConfiguration::class)
@SpringBootTest
@EnabledIfSystemProperty(named = "openapi.document", matches = ".+")
class OpenApiDocumentTest {
    @Autowired
    lateinit var context: WebApplicationContext

    @Test
    fun `the document describes every endpoint the controllers serve`() {
        // Given the app's controllers, as springdoc-openapi reads them

        // When their document is asked for
        val result = MockMvcTester.from(context).get().uri("/v3/api-docs").exchange()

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
```

The keys and the tags are sorted, each on a line of its own, and the server URL is dropped, so two runs
write the same bytes and a diff shows only what changed in the API.

## Reading and shaping it

- **Review the document's diff with the endpoint.** A new path, a changed schema or a field that
  turned nullable is a change to the contract the frontend is generated from.
- **Shape it from the code.** Nullability and required fields come from the Kotlin types, and the
  operation id from the method name, so name the method for what it does. Add `@Operation` or
  `@Schema` only where the code can't say it, such as a description. Spring AI, on a desktop backend,
  puts their `swagger-annotations-jakarta` on the main classpath already. Elsewhere add
  `compileOnly("io.swagger.core.v3:swagger-annotations:3.0.0")`, springdoc's own version, so the jar
  ships no copy.
- **Never edit `openapi.json` by hand,** and never describe the API anywhere else. Change the
  controller or its types, then run `./gradlew test`.
