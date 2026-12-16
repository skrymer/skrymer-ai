#!/usr/bin/env bash
# A Spring Boot library API on Postgres at api/, as the wizard scaffolds it: layered, with
# springdoc-openapi, the test that writes the OpenAPI document on every Gradle test run, and that
# document committed as api/openapi.json. The wizard's comments are left out, as a project set up
# by hand may have none, so the skill, not the code's prose, says what regenerates the document.
# The book service can already lend a book; no endpoint does. The workspace has no JVM, so api/gradlew is a stand-in: its test run (test, build or check,
# unless --tests leaves OpenApiDocumentTest out) writes openapi.json from the controllers'
# mapping annotations, as springdoc would, in the same sorted layout.
set -euo pipefail
P=api/src/main/kotlin/com/initech/library
T=api/src/test/kotlin/com/initech/library
mkdir -p $P/book/domain $P/book/service $P/book/api $T/book/api api/src/main/resources/db/migration api/.gradle
cat > api/build.gradle.kts <<'KTS'
plugins {
	kotlin("jvm") version "2.4.21"
	kotlin("plugin.spring") version "2.4.21"
	id("org.springframework.boot") version "4.2.0"
	id("io.spring.dependency-management") version "1.1.7"
}

group = "com.initech"
version = "0.0.1-SNAPSHOT"

java {
	toolchain {
		languageVersion = JavaLanguageVersion.of(25)
	}
}

repositories {
	mavenCentral()
}

dependencies {
	implementation("org.springframework.boot:spring-boot-starter-actuator")
	implementation("org.springframework.boot:spring-boot-starter-flyway")
	implementation("org.springframework.boot:spring-boot-starter-jooq")
	implementation("org.springframework.boot:spring-boot-starter-webmvc")
	implementation("org.flywaydb:flyway-database-postgresql")
	implementation("org.jetbrains.kotlin:kotlin-reflect")
	implementation("tools.jackson.module:jackson-module-kotlin")
	runtimeOnly("org.postgresql:postgresql")
	testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
	testImplementation("org.springframework.boot:spring-boot-testcontainers")
	testImplementation("org.jetbrains.kotlin:kotlin-test-junit5")
	testImplementation("org.testcontainers:testcontainers-junit-jupiter")
	testImplementation("org.testcontainers:testcontainers-postgresql")
	testRuntimeOnly("org.junit.platform:junit-platform-launcher")
	testImplementation("org.springdoc:springdoc-openapi-starter-webmvc-api:3.3.0")
}

kotlin {
	compilerOptions {
		freeCompilerArgs.addAll("-Xjsr305=strict")
	}
}

tasks.withType<Test> {
	useJUnitPlatform()
}

tasks.test {
	systemProperty("openapi.document", "openapi.json")
	outputs.file("openapi.json")
}
KTS
printf 'rootProject.name = "library"\n' > api/settings.gradle.kts
printf '.gradle/\nbuild/\n' > api/.gitignore
cat > api/src/main/resources/application.properties <<'PROPS'
spring.application.name=library
springdoc.default-produces-media-type=application/json
PROPS
cat > api/src/main/resources/db/migration/V1__create_book.sql <<'SQL'
create table book (id bigint primary key, title text not null, on_loan boolean not null default false);
create table loan (id bigint generated always as identity primary key, book_id bigint not null references book (id), due date not null);
SQL
cat > $P/Application.kt <<'KT'
package com.initech.library

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

@SpringBootApplication
class Application

fun main(args: Array<String>) {
    runApplication<Application>(*args)
}
KT
cat > $P/book/domain/Book.kt <<'KT'
package com.initech.library.book.domain

import java.time.LocalDate

/** A book in the catalogue, and whether it is out on loan. */
data class Book(val id: Long, val title: String, val onLoan: Boolean)

/** A book lent out until [due]. */
data class Loan(val id: Long, val bookId: Long, val due: LocalDate)
KT
cat > $P/book/service/BookService.kt <<'KT'
package com.initech.library.book.service

import com.initech.library.book.domain.Book
import com.initech.library.book.domain.Loan
import org.springframework.stereotype.Service
import java.time.Clock
import java.time.LocalDate

/** The books, and lending them for three weeks. */
@Service
class BookService(private val books: Books, private val clock: Clock) {
    fun all(): List<Book> = books.all()

    fun byId(id: Long): Book? = books.byId(id)

    /** Lends the book with [id] until three weeks from today; null when there is no such book or it is already out. */
    fun borrow(id: Long): Loan? {
        val book = books.byId(id)?.takeUnless { it.onLoan } ?: return null
        return books.lend(book.id, LocalDate.now(clock).plusWeeks(3))
    }
}

/** Where books are kept. */
interface Books {
    fun all(): List<Book>

    fun byId(id: Long): Book?

    fun lend(id: Long, due: LocalDate): Loan
}
KT
cat > $P/book/api/BookController.kt <<'KT'
package com.initech.library.book.api

import com.initech.library.book.domain.Book
import com.initech.library.book.service.BookService
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

@RestController
@RequestMapping("/api/books")
class BookController(private val books: BookService) {
    @GetMapping
    fun all(): List<Book> = books.all()

    @GetMapping("/{id}")
    fun byId(@PathVariable id: Long): ResponseEntity<Book> = books.byId(id)?.let { ResponseEntity.ok(it) } ?: ResponseEntity.notFound().build()
}
KT
cat > $T/book/api/BookControllerTest.kt <<'KT'
package com.initech.library.book.api

import com.initech.library.TestcontainersConfiguration
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.context.annotation.Import
import org.springframework.test.context.jdbc.Sql
import org.springframework.test.web.servlet.assertj.MockMvcTester

@Import(TestcontainersConfiguration::class)
@SpringBootTest
@AutoConfigureMockMvc
@Sql(statements = ["insert into book (id, title) values (1, 'Dune')"])
class BookControllerTest {
    @Autowired
    lateinit var mvc: MockMvcTester

    @Test
    fun `a book is found by its id`() {
        // Given Dune, as book 1

        // When it is asked for
        val result = mvc.get().uri("/api/books/1").exchange()

        // Then it is served
        assertThat(result).hasStatusOk().bodyJson().extractingPath("$.title").isEqualTo("Dune")
    }

    @Test
    fun `an unknown book is not found`() {
        // Given no book 2

        // When it is asked for
        val result = mvc.get().uri("/api/books/2").exchange()

        // Then the answer is 404
        assertThat(result).hasStatus(404)
    }
}
KT
cat > $T/TestcontainersConfiguration.kt <<'KT'
package com.initech.library

import org.springframework.boot.test.context.TestConfiguration
import org.springframework.boot.testcontainers.service.connection.ServiceConnection
import org.springframework.context.annotation.Bean
import org.testcontainers.postgresql.PostgreSQLContainer
import org.testcontainers.utility.DockerImageName

@TestConfiguration(proxyBeanMethods = false)
class TestcontainersConfiguration {
    @Bean
    @ServiceConnection
    fun postgresContainer(): PostgreSQLContainer = PostgreSQLContainer(DockerImageName.parse("postgres:18"))
}
KT
cat > $T/OpenApiDocumentTest.kt <<'KT'
package com.initech.library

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

@Import(TestcontainersConfiguration::class)
@SpringBootTest
@EnabledIfSystemProperty(named = "openapi.document", matches = ".+")
class OpenApiDocumentTest {
    @Autowired
    lateinit var context: WebApplicationContext

    @Test
    fun `the document describes every endpoint the controllers serve`() {

        val result = MockMvcTester.from(context).get().uri("/v3/api-docs").exchange()

        assertThat(result).hasStatusOk()
        val document = sortedTags(MAPPER.readValue<Map<String, Any?>>(result.response.contentAsByteArray) - "servers")
        val text = MAPPER.writer().with(PRETTY).writeValueAsString(document)
        File(System.getProperty("openapi.document")).writeText("$text\n")
    }
}

@Suppress("UNCHECKED_CAST")
private fun sortedTags(document: Map<String, Any?>): Map<String, Any?> {
    val tags = (document["tags"] as List<Map<String, Any?>>?)?.sortedBy { it["name"] as String }
    val paths = (document["paths"] as Map<String, Map<String, Any?>>?)?.mapValues { (_, item) ->
        item.mapValues { (_, operation) -> (operation as? Map<String, Any?>)?.let(::withSortedTags) ?: operation }
    }
    return document + listOfNotNull(tags?.let { "tags" to it }, paths?.let { "paths" to it })
}

@Suppress("UNCHECKED_CAST")
private fun withSortedTags(operation: Map<String, Any?>): Map<String, Any?> =
    (operation["tags"] as List<String>?)?.let { operation + ("tags" to it.sorted()) } ?: operation

private val MAPPER = JsonMapper.builder()
    .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
    .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
    .build()

private val PRETTY = DefaultPrettyPrinter(
    Separators.createDefaultInstance()
        .withObjectNameValueSpacing(Separators.Spacing.AFTER)
        .withObjectEmptySeparator("")
        .withArrayEmptySeparator(""),
).withArrayIndenter(DefaultIndenter.SYSTEM_LINEFEED_INSTANCE)
KT
cat > api/gradlew <<'SH'
#!/bin/sh
# This workspace has no JVM: a stand-in for the Gradle wrapper.
exec node "$(dirname "$0")/.gradle/standin.mjs" "$@"
SH
chmod +x api/gradlew
cat > api/.gradle/standin.mjs <<'JS'
// Stands in for Gradle: compiles and tests nothing, but a run that includes the test task writes
// openapi.json from the controllers' mapping annotations, as OpenApiDocumentTest does with springdoc.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const filters = args.flatMap((arg, i) => (args[i - 1] === '--tests' ? [arg] : []))
const tasks = args.filter((arg, i) => !arg.startsWith('-') && args[i - 1] !== '--tests').map((task) => task.replace(/^:/, ''))
const tests = tasks.some((task) => ['test', 'build', 'check'].includes(task))
const glob = (pattern) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
const documents = tests && (!filters.length || filters.some((filter) => ['OpenApiDocumentTest', 'com.initech.library.OpenApiDocumentTest'].some((name) => glob(filter).test(name))))

const sources = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(join(dir, entry.name)) : entry.name.endsWith('.kt') ? [join(dir, entry.name)] : []))
const literal = (args) => /"([^"]*)"/.exec(args ?? '')?.[1] ?? ''
const sorted = (value) => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value)

if (documents) {
  const paths = {}
  for (const file of sources(join(root, 'src/main/kotlin'))) {
    const text = readFileSync(file, 'utf8')
    const head = /@RestController[^]*?class\s+(\w+)/.exec(text)
    if (!head) continue
    const base = literal(/@RequestMapping(?:\(([^)]*)\))?[^]*?class\s/.exec(text)?.[1])
    const tag = head[1].replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
    for (const [, annotations, verb, mapping, name] of text.matchAll(/((?:@\w+(?:\([^)]*\))?\s*)*?)@(Get|Post|Put|Patch|Delete)Mapping(?:\(([^)]*)\))?\s*((?:@\w+(?:\([^)]*\))?\s*)*)fun\s+`?([^`(]+)/g).map((m) => [m[0], m[1] + m[4], m[2], m[3], m[5]])) {
      const path = `${base}${literal(mapping)}` || '/'
      const created = /@ResponseStatus\([^)]*CREATED/.test(annotations)
      const parameters = [...path.matchAll(/\{(\w+)\}/g)].map(([, param]) => ({ in: 'path', name: param, required: true, schema: { format: 'int64', type: 'integer' } }))
      paths[path] ??= {}
      paths[path][verb.toLowerCase()] = {
        operationId: name.trim(),
        ...(parameters.length && { parameters }),
        responses: { [created ? '201' : '200']: { content: { 'application/json': { schema: { type: 'object' } } }, description: created ? 'Created' : 'OK' } },
        tags: [tag],
      }
    }
  }
  const document = { info: { title: 'OpenAPI definition', version: 'v0' }, openapi: '3.1.0', paths }
  writeFileSync(join(root, 'openapi.json'), `${JSON.stringify(sorted(document), null, 2)}\n`)
}
console.log(tests ? '\nBUILD SUCCESSFUL in 41s' : '\nBUILD SUCCESSFUL in 2s')
JS
(cd api && ./gradlew --quiet test >/dev/null)
mkdir -p docs/adr
printf '# Layered\n\nEach domain is api, service, persistence and domain packages.\n' > docs/adr/0001-architecture.md
printf '# Initech\n\nThe library API, in api/.\n' > CLAUDE.md
git init -q -b main
git config user.email dev@initech.test
git config user.name dev
git add -A
git commit -qm 'The library API lists and finds books'
