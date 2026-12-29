import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, matchesGlob } from 'node:path'
import { fileURLToPath } from 'node:url'
import { escapeRegex, isTddGated } from '../core/scripts/config.mjs'
import { lacking, needsOf, readAnswers } from '../core/scripts/new.mjs'
import imported, { INITIALIZR_DEPENDENCIES, OPENAPI_PROPERTIES, POSTGRESQL_BINARIES, PREVIOUS_POSTGRESQL_BINARIES, initializrUrl, jooqBuild, openApiBuild, PERFORMANCE_BLOCK, withContextComment, withDefaults, withPinnedImage, withWorkflowBuild } from './skrymer-ai.pack.mjs'
import { withPart } from '../core/scripts/parts.mjs'
import { GRADLE_RETRIES } from '../core/scripts/gradle-retries.mjs'
import { committed as committedStep, regenerationStep } from '../core/scripts/regeneration.mjs'

/** The pack, its steps given what the planner gives them beside the answers: core's withPart. */
const pack = { ...imported, create: { ...imported.create, steps: (answers, context = {}) => imported.create.steps(answers, { withPart, ...context }) } }

const { targets, mutants, survivors } = pack.mutation

/** A pitest `mutations.xml` holding [mutations], each written as pitest writes one. */
const report = (...mutations) => `<?xml version="1.0" encoding="UTF-8"?>
<mutations partial="true">
${mutations.join('\n')}
</mutations>
`

const mutation = ({ detected = 'false', status = 'SURVIVED', sourceFile = 'Order.kt', mutatedClass = 'acme.shop.Order', line = 12, mutator = 'org.pitest.mutationtest.engine.gregor.mutators.ConditionalsBoundaryMutator', description = 'changed conditional boundary', quote = "'" }) =>
  `<mutation detected=${quote}${detected}${quote} status=${quote}${status}${quote} numberOfTestsRun=${quote}1${quote}><sourceFile>${sourceFile}</sourceFile><mutatedClass>${mutatedClass}</mutatedClass><mutatedMethod>&lt;init&gt;</mutatedMethod><methodDescription>()V</methodDescription><lineNumber>${line}</lineNumber><mutator>${mutator}</mutator><indexes><index>7</index></indexes><blocks><block>1</block></blocks><killingTest/><description>${description}</description></mutation>`

const sources = {
  'src/main/kotlin/acme/shop/Order.kt': 'package acme.shop\n\nclass Order\n',
  'src/main/kotlin/acme/Totals.kt': 'package acme.billing\n\ndata class Total(val sum: Int)\nobject Rounding\n\nfun round(x: Int) = x\n',
}
const read = (file) => sources[file]

test('a type annotated on its own line of code is a pitest target', () => {
  // Given a value class and a component, each with its annotation in front of it
  const text = 'package acme.shop\n\n@JvmInline value class Money(val cents: Long)\n\n@Component("till") internal class Till\n'

  // When the file's targets are worked out
  const found = targets(['src/main/kotlin/acme/shop/Money.kt'], () => text)

  // Then both types are named
  assert.deepEqual(found, ['acme.shop.Money', 'acme.shop.Money$*', 'acme.shop.MoneyKt', 'acme.shop.Till', 'acme.shop.Till$*'])
})

test('a pitest report counts its mutants, and one cut short by a killed run is refused', () => {
  // Given a whole report of two mutants, an empty one, and one that ends halfway
  const whole = report(mutation({ line: 12 }), mutation({ line: 13 }))

  // When they are counted
  const counted = [whole, '<mutations partial="true"/>\n'].map((xml) => mutants(xml, [], read).length)

  // Then the whole ones give their number, and the cut one an error
  assert.deepEqual(counted, [2, 0])
  assert.throws(() => mutants(whole.slice(0, -20), [], read), /cut short/)
})

test('pitest survivors are the mutants no test detected', () => {
  // Given a report with one survivor, one uncovered mutant, and two mutants a test detected
  const xml = report(
    mutation({ line: 12 }),
    mutation({ status: 'NO_COVERAGE', line: 20, mutator: 'org.pitest.mutationtest.engine.gregor.mutators.VoidMethodCallMutator', description: 'removed call to acme/shop/Log::write' }),
    mutation({ detected: 'true', status: 'KILLED', line: 30 }),
    mutation({ detected: 'true', status: 'TIMED_OUT', line: 31 })
  )

  // When the survivors are parsed
  const found = survivors(xml, Object.keys(sources), read)

  // Then only the two undetected mutants come back, each keyed to its source file and line
  assert.deepEqual(found, [
    { file: 'src/main/kotlin/acme/shop/Order.kt', line: 12, mutator: 'ConditionalsBoundary', replacement: 'changed conditional boundary', status: 'SURVIVED' },
    { file: 'src/main/kotlin/acme/shop/Order.kt', line: 20, mutator: 'VoidMethodCall', replacement: 'removed call to acme/shop/Log::write', status: 'NO_COVERAGE' },
  ])
})

test('a pitest survivor of a call over several lines ends where its brackets close, and one with none that close on its line', () => {
  // Given a call over three lines, and a line whose string holds a bracket nothing closes
  const text = `package acme.shop\n\nval a = send(\n  to(1),\n  2,\n)\nval b = "("\n${'\n'.repeat(40)}`
  const xml = report(...[3, 7].map((line) => mutation({ sourceFile: 'Call.kt', mutatedClass: 'acme.shop.CallKt', line })))

  // When the survivors are parsed
  const found = survivors(xml, ['src/main/kotlin/Call.kt'], () => text)

  // Then only the call has an end past its line
  assert.deepEqual(found.map(({ line, end }) => [line, end]), [[3, 6], [7, undefined]])
})

test('a pitest survivor resolves to the scoped file whose package declares it, whatever its directory', () => {
  // Given a survivor in a file whose directory doesn't follow its package, with a nested class and an entity in the text
  const xml = report(mutation({ sourceFile: 'Totals.kt', mutatedClass: 'acme.billing.Total$Companion', line: 3, description: 'replaced Int return with 0 for acme/billing/Total::&lt;init&gt;' }))

  // When the survivors are parsed
  const [found] = survivors(xml, Object.keys(sources), read)

  // Then the file is the scoped one that declares that package, and the entity is decoded
  assert.equal(found.file, 'src/main/kotlin/acme/Totals.kt')
  assert.equal(found.replacement, 'replaced Int return with 0 for acme/billing/Total::<init>')
})

test('a pitest survivor outside the scoped files is named by its package path', () => {
  // Given a survivor in a class no scoped file declares, written with double-quoted attributes
  const xml = report(mutation({ sourceFile: 'Elsewhere.kt', mutatedClass: 'acme.other.Elsewhere', quote: '"' }))

  // When the survivors are parsed
  const [found] = survivors(xml, Object.keys(sources), read)

  // Then the file is the class's package path, so the row still says where to look
  assert.equal(found.file, 'acme/other/Elsewhere.kt')
})

test('a mutator with a variant suffix keeps the variant', () => {
  // Given a survivor from a mutator pitest names with a variant after the class name
  const xml = report(mutation({ mutator: 'org.pitest.mutationtest.engine.gregor.mutators.RemoveConditionalMutator_EQUAL_ELSE', description: 'removed conditional - replaced equality check with false' }))

  // When the survivors are parsed
  const [found] = survivors(xml, Object.keys(sources), read)

  // Then the mutator reads as the short name plus its variant
  assert.equal(found.mutator, 'RemoveConditional_EQUAL_ELSE')
})

test('pitest targets name each declared type, its nested types and the file facade', () => {
  // Given a scoped file declaring a data class and an object, in a package its directory doesn't follow
  const files = ['src/main/kotlin/acme/Totals.kt']

  // When the targets are computed
  const found = targets(files, read)

  // Then each type comes with its nested-type glob, and the facade covers the top-level function
  assert.deepEqual(found, ['acme.billing.Rounding', 'acme.billing.Rounding$*', 'acme.billing.Total', 'acme.billing.Total$*', 'acme.billing.TotalsKt'])
})

test('the pitest mutants are every one in the report, those that never ran marked with why', () => {
  // Given a report with a survivor, two detected mutants, and two pitest calls detected though no test saw them
  const xml = report(mutation({}), ...['KILLED', 'TIMED_OUT', 'RUN_ERROR', 'NON_VIABLE'].map((status) => mutation({ detected: 'true', status })))

  // When its mutants are read
  const found = pack.mutation.mutants(xml, [], read)

  // Then the last two carry what became of them, and the enclosing <mutations> element is none
  assert.deepEqual(found.map(({ lost }) => lost), [undefined, undefined, undefined, 'crashed', 'failed to compile'])
})

test('each rule of each variant’s starter architecture test fails with a message naming its remedy', () => {
  for (const { name: variant, template } of pack.architectures) {
    // Given the variant's starter Konsist test
    const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), template), 'utf8')

    // When its rules and their messages are counted
    const rules = text.match(/@Test\b/g) ?? []
    const messages = [...text.matchAll(/\.assertFalse\(additionalMessage = ([A-Z_]+)\)|\bfail\("\$([A-Z_]+) /g)].map(([, name, other]) => name ?? other)
    const definition = (name) => text.split(/\n\s*(?:const )?val /).find((part) => part.startsWith(`${name} =`)) ?? ''

    // Then there are rules, each asserts with its own message, and each message says what to do instead
    assert.ok(rules.length > 0, variant)
    assert.equal(new Set(messages).size, rules.length, variant)
    for (const name of messages) assert.match(definition(name), /\b(?:Move|Take|Call|Map|Load|Build|Listen|Publish)\b/, `${variant} ${name}`)
  }
})

test('the pack declares its Dockerfile template, its .dockerignore and its app service', () => {
  // Given the pack's container declaration and a build naming toolchain 25
  const { dockerfile, dockerignore, service } = pack.container
  const build = { 'build.gradle.kts': 'kotlin { jvmToolchain(25) }\n' }

  // When the Dockerfile is rendered for that build and for one naming no toolchain
  const [on25, bare] = [(file) => build[file], () => null].map((read) => dockerfile(read, []))

  // Then each runs on its build's JRE, the default 21, and the app service is the backend on Spring Boot's port
  assert.match(on25, /^FROM eclipse-temurin:25-jre$/m)
  assert.match(bare, /^FROM eclipse-temurin:21-jre$/m)
  assert.ok(dockerignore.split('\n').includes('**/build/'))
  assert.deepEqual([service.name, service.port, service.healthcheck.test[0]], ['backend', 8080, 'CMD-SHELL'])
})

test('the image’s Gradle step reads a module cache CI passes in, read-only, and retries a download through a rate limit', () => {
  // Given the pack's container declaration
  const { dockerfile, service } = pack.container

  // When the Dockerfile is rendered
  const text = dockerfile(() => null, [])
  const step = /^RUN (?:.*\\\n)*?.*bootJar.*$/m.exec(text)?.[0] ?? ''

  // Then an empty stage stands in for the cache, so a build given none runs as before
  assert.match(text, /^FROM scratch AS gradle-ro-cache$/m)
  assert.ok(text.indexOf('AS gradle-ro-cache') < text.indexOf('AS build'))
  // And the Gradle step mounts it where Gradle's read-only cache looks, using it only when it holds a cache
  assert.match(step, /--mount=type=bind,from=gradle-ro-cache,target=\/gradle-ro-cache\/modules-2 \\/)
  assert.doesNotMatch(step, /from=gradle-ro-cache[^\\]*\brw\b/)
  assert.match(step, /if \[ -d \/gradle-ro-cache\/modules-2\/files-2\.1 \]; then export GRADLE_RO_DEP_CACHE=\/gradle-ro-cache; fi/)
  // And the build retries a refused download as the runner's does
  assert.match(step, /bootJar --no-daemon -Dorg\.gradle\.internal\.repository\.max\.tentatives=6 -Dorg\.gradle\.internal\.repository\.initial\.backoff=2000/)
  // And the service passes the stage the runner's module cache, in CI and from compose's variable
  const context = service.buildContexts['gradle-ro-cache']
  assert.deepEqual([context.ci, context.env], ['${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2', 'GRADLE_RO_CACHE'])
  assert.match(context.todo, /gradle-ro-cache/)
})

test('each dependency service declares its marker, pinned image, health check, volume and connection settings', () => {
  // Given the pack's dependency services
  const { dependencies } = pack.container

  // When each is read
  const names = dependencies.map(({ name }) => name)

  // Then the six services are there, each complete, its image pinned to a version and its data in a volume, and an embedded PostgreSQL and SQLite run in the app
  assert.deepEqual(names, ['embedded-postgres', 'postgres', 'mysql', 'mariadb', 'sqlite', 'mongodb', 'kafka', 'redis'])
  assert.deepEqual(dependencies.filter(({ embedded }) => embedded).map(({ name }) => name), ['embedded-postgres', 'sqlite'])
  for (const { name, marker, image, healthcheck, volume, connection, local } of dependencies.filter(({ embedded }) => !embedded)) {
    assert.ok(marker instanceof RegExp, name)
    assert.match(image, /^[\w./-]+:\d+(?:\.\d+)*$/, name)
    assert.equal(healthcheck.test[0], 'CMD-SHELL', name)
    assert.match(volume, /^\//, name)
    assert.ok(Object.keys(connection).length > 0, name)
    assert.ok(Number.isInteger(local.port), name)
  }
})

test('each dashboard query asks for a metric Micrometer emits, and the dashboard covers heap, GC, threads, rate, errors and latency', () => {
  // Given the pack's dashboard and the metric families a Spring Boot app emitted at /actuator/prometheus
  const here = dirname(fileURLToPath(import.meta.url))
  const [dashboard] = pack.container.service.metrics.dashboards
  const families = readFileSync(join(here, 'container/grafana/micrometer-families.txt'), 'utf8')
    .split('\n')
    .flatMap((line) => {
      const [, name, type] = /^# TYPE (\S+) (\S+)$/.exec(line) ?? []
      if (!name) return []
      const series = { histogram: ['_bucket', '_count', '_sum'], summary: ['_count', '_sum'] }[type] ?? ['']
      return series.map((suffix) => `${name}${suffix}`)
    })

  // When each panel's queries are read for the metric names they select
  const panels = JSON.parse(dashboard.content).panels
  const queries = panels.flatMap(({ targets }) => targets.map(({ expr }) => expr))
  const names = queries.flatMap((expr) => [...expr.matchAll(/\b([a-z_][a-z0-9_]*)\{/g)].map(([, name]) => name))

  // Then every query selects at least one metric, each one emitted, and the panels cover what the epic names
  assert.equal(dashboard.name, 'jvm-http.json')
  for (const expr of queries) assert.match(expr, /\b[a-z_][a-z0-9_]*\{/, expr)
  for (const name of names) assert.ok(families.includes(name), name)
  for (const metric of ['jvm_memory_used_bytes', 'jvm_gc_pause_seconds_sum', 'jvm_threads_live_threads', 'http_server_requests_seconds_count', 'http_server_requests_seconds_bucket']) assert.ok(names.includes(metric), metric)
  assert.ok(queries.some((expr) => expr.includes('histogram_quantile(0.95')) && queries.some((expr) => expr.includes('histogram_quantile(0.99')))
  assert.ok(queries.some((expr) => expr.includes('outcome="SERVER_ERROR"')))
})

/** The parts of Initializr's build.gradle.kts the wizard edits, as Initializr writes them. */
const INITIALIZR_BUILD = `plugins {
\tkotlin("jvm") version "2.4.21"
\tid("org.springframework.boot") version "4.2.0"
\tid("io.spring.dependency-management") version "1.1.7"
}

dependencies {
\ttestImplementation("org.springframework.boot:spring-boot-testcontainers")
}
`

/** The app the build edits are made for. */
const SHOP = { database: 'postgres', pkg: 'com.example.shop' }

test('the wizard asks which database, PostgreSQL first, and needs a JDK, Docker and curl', () => {
  // Given the kotlin-spring pack's create hook
  const { questions, needs } = pack.create

  // When the wizard reads its question and needs
  const database = questions.find(({ key }) => key === 'database')

  // Then it offers the three relational databases, recommending PostgreSQL, and those the app runs itself only to a stack allowing them, SQLite first; and it names what the build runs on
  assert.deepEqual(database.options.filter(({ restricted }) => !restricted).map(({ value }) => value), ['postgres', 'mysql', 'mariadb'])
  assert.deepEqual(database.options.filter(({ restricted }) => restricted).map(({ value }) => value), ['sqlite', 'embedded-postgres'])
  assert.match(database.options[0].why, /default/)
  assert.match(database.options.find(({ value }) => value === 'sqlite').why, /default/)
  assert.deepEqual(needs.map(({ command }) => command), ['curl', 'java', 'docker'])
})

test('a container database needs Docker running, not only installed, before the wizard does any work, as its tests and the OpenAPI document start their database in it', async () => {
  // Given the stack's Docker need, on a machine with docker installed whose daemon answers docker info only when it runs
  const docker = pack.create.needs.find(({ command }) => command === 'docker')
  const machine = (running) => ({ has: () => true, gitEmail: () => 'a@b.c', isReady: (command, args) => !(command === 'docker' && args.join(' ') === 'info') || running })

  // When the machine is judged with the daemon stopped and running
  const stopped = await lacking([docker], machine(false))
  const started = await lacking([docker], machine(true))

  // Then a stopped daemon is named, with how to start it, and a running one passes
  assert.deepEqual(stopped, ['docker: start the Docker daemon (or Docker Desktop): docker info must answer, as the tests run their database in it'])
  assert.deepEqual(started, [])
})

for (const [database, driver] of [['postgres', 'postgresql'], ['mysql', 'mysql'], ['mariadb', 'mariadb']]) {
  test(`a backend on ${database} is generated with its driver, Flyway, Testcontainers and DevTools, then edited in place`, () => {
    // Given answers for a backend called my-shop in the group dev.skrymer on the database
    const answers = { name: 'my-shop', stacks: ['kotlin-spring'], database, group: 'dev.skrymer' }

    // When the wizard plans it
    const steps = pack.create.steps(answers)
    const query = new URL(steps[0].run.at(-1)).searchParams

    // Then Initializr generates a Kotlin Gradle project in the group on Java 25 with the database's driver and DevTools, and the edits name its files in the group's package
    assert.ok(INITIALIZR_DEPENDENCIES.includes('devtools'))
    assert.ok(INITIALIZR_DEPENDENCIES.includes('jooq'))
    assert.equal(query.get('groupId'), 'dev.skrymer')
    assert.equal(query.get('packageName'), 'dev.skrymer.myshop')
    assert.equal(query.get('type'), 'gradle-project-kotlin')
    assert.equal(query.get('javaVersion'), '25')
    assert.deepEqual(query.get('dependencies').split(','), [...INITIALIZR_DEPENDENCIES, driver])
    assert.deepEqual(steps.filter((step) => step.edit).map((step) => step.edit), [
      'build.gradle.kts',
      'src/main/kotlin/dev/skrymer/myshop/Application.kt',
      'src/test/kotlin/dev/skrymer/myshop/ApplicationTests.kt',
      'src/test/kotlin/dev/skrymer/myshop/TestcontainersConfiguration.kt',
      'build.gradle.kts',
      'src/main/resources/application.properties',
    ])
    assert.deepEqual(steps.at(-1).run, ['./gradlew', '--quiet', 'detekt'])
    assert.ok(steps.some((step) => step.run?.includes('compose.yaml')), "Initializr's compose file is removed for setup's")
  })
}

test('the package follows the group and the name, each segment made a Java one by the same rule', () => {
  // Given a hyphenated group with a digit-led segment, an app named for a Java keyword, and one starting with a digit
  const answers = [
    { name: 'new', stacks: ['kotlin-spring'], database: 'postgres', group: 'io.github.sonni-n' },
    { name: '2shop', stacks: ['kotlin-spring'], database: 'postgres', group: 'com.42x' },
  ]

  // When the wizard plans each
  const queries = answers.map((each) => new URL(pack.create.steps(each)[0].run.at(-1)).searchParams)
  const apps = answers.map((each) => pack.create.steps(each).find((step) => step.edit?.endsWith('/Application.kt')).edit)

  // Then Initializr gets the group as it is, and a package with dashes dropped, a leading digit after _ and a keyword before one, where the edits look
  assert.deepEqual(queries.map((query) => [query.get('groupId'), query.get('packageName')]), [
    ['io.github.sonni-n', 'io.github.sonnin.new_'],
    ['com.42x', 'com._42x._2shop'],
  ])
  assert.deepEqual(apps, ['src/main/kotlin/io/github/sonnin/new_/Application.kt', 'src/main/kotlin/com/_42x/_2shop/Application.kt'])
})

/** The question that asks for the project's group. */
const groupQuestion = () => pack.create.questions.find(({ key }) => key === 'group')

test('the group starts as the GitHub login under io.github, in lowercase, or com.example without one', () => {
  // Given the group question
  const { default: start, header } = groupQuestion()

  // When its default is made for plain, capitalised, dashed and digit-led logins, and for none
  const defaults = ['skrymer', 'Skrymer', 'sonni-n', '42ship', ''].map((login) => start({ login }))

  // Then each is the login's own Maven Central namespace, lowercased, and a valid group
  assert.match(header, /groupId/)
  assert.deepEqual(defaults, ['io.github.skrymer', 'io.github.skrymer', 'io.github.sonni-n', 'io.github.42ship', 'com.example'])
  assert.deepEqual(defaults.map(groupQuestion().check), defaults.map(() => undefined))
})

test('the group must be a lowercase Maven groupId, each refusal saying why', () => {
  // Given the group question's check
  const { check } = groupQuestion()

  // When good and bad groups are checked
  const good = ['dev.skrymer', 'com.example', 'io.github.sonni-n', 'com.my-domain', 'a', '_x.y2', 'com.42x', 'dev.class']
  const reasons = Object.fromEntries(['', 'Dev.Skrymer', 'dev..skrymer', 'dev.skrymer.', 'dev.--', 'dev.sk!rymer', 'dev skrymer'].map((group) => [group, check(group)]))

  // Then the good pass, and each bad one is named for what is wrong
  assert.deepEqual(good.map(check), good.map(() => undefined))
  assert.match(reasons[''], /at least one/)
  assert.match(reasons['Dev.Skrymer'], /lowercase/)
  assert.match(reasons['dev..skrymer'], /empty/)
  assert.match(reasons['dev.skrymer.'], /empty/)
  assert.match(reasons['dev.--'], /"--"/)
  assert.match(reasons['dev.sk!rymer'], /"sk!rymer"/)
  assert.match(reasons['dev skrymer'], /"dev skrymer"/)
})

test('once the group is given, the wizard says the package the code goes in', () => {
  // Given the group question
  const { echo } = groupQuestion()

  // When it is answered for the app my-shop
  const said = echo('io.github.sonni-n', { name: 'my-shop' })

  // Then it names the derived package
  assert.match(said, /io\.github\.sonnin\.myshop/)
})

test('a package with Kotlin keywords escaped in backticks is read without them', () => {
  // Given files in the package dev.`fun`.shop, as Initializr writes a group naming a Kotlin keyword
  const escaped = { 'src/main/kotlin/dev/fun/shop/Order.kt': 'package dev.`fun`.shop\n\nclass Order\n' }
  const xml = report(mutation({ sourceFile: 'Order.kt', mutatedClass: 'dev.fun.shop.Order' }))

  // When the targets and survivors are found
  const found = targets(Object.keys(escaped), (file) => escaped[file])
  const [survivor] = survivors(xml, Object.keys(escaped), (file) => escaped[file])

  // Then the classes are named as the JVM names them, and the survivor is the file
  assert.deepEqual(found, ['dev.fun.shop.Order', 'dev.fun.shop.Order$*', 'dev.fun.shop.OrderKt'])
  assert.equal(survivor.file, 'src/main/kotlin/dev/fun/shop/Order.kt')
})

test('the build gains detekt, Konsist and build info, with detekt kept on its own Kotlin', () => {
  // Given Initializr's build

  // When the wizard edits it
  const edited = withWorkflowBuild(INITIALIZR_BUILD, SHOP)

  // Then each line is added in its block, and detekt's configuration pins its Kotlin
  assert.match(edited, /id\("io\.spring\.dependency-management"\) version "1\.1\.7"\n\tid\("dev\.detekt"\) version "/)
  assert.match(edited, /spring-boot-testcontainers"\)\n\ttestImplementation\("com\.lemonappdev:konsist:/)
  assert.match(edited, /springBoot \{\n\tbuildInfo \{\n\t\texcludes\.set\(setOf\("time"\)\)/)
  assert.match(edited, /it\.name == "detekt"[\s\S]*useVersion\("2\.4\.10"\)/)
})

/** The jOOQ code generation the wizard adds for each database: its codegen driver, Flyway module, and the image compose pins. */
const CODEGEN = [
  ['postgres', 'org.postgresql:postgresql', 'flyway-database-postgresql', 'postgres:18'],
  ['mysql', 'com.mysql:mysql-connector-j', 'flyway-mysql', 'mysql:8.4'],
  ['mariadb', 'org.mariadb.jdbc:mariadb-java-client', 'flyway-mysql', 'mariadb:11.8'],
]

for (const [database, driver, flyway, image] of CODEGEN) {
  test(`the build generates jOOQ's Kotlin from the migrations on ${database}'s pinned image, into a committed directory compiling never regenerates`, () => {
    // Given Initializr's build for the app dev.skrymer.shop on the database

    // When the wizard edits it
    const edited = withWorkflowBuild(INITIALIZR_BUILD, { database, pkg: 'dev.skrymer.shop' })

    // Then the codegen plugin runs the versioned migrations only on compose's image, with Boot's jOOQ and Flyway, under the app's package
    assert.match(edited, /\tid\("dev\.monosoul\.jooq-docker"\) version "/)
    assert.match(edited, /\tjooqCodegen\("org\.jooq:jooq-codegen"\)\n/)
    assert.ok(edited.includes(`\tjooqCodegen("org.flywaydb:${flyway}")\n`), flyway)
    assert.ok(edited.includes(`\tjooqCodegen("${driver}")\n`), driver)
    assert.ok(edited.includes(`name = "${image}"`), image)
    assert.match(edited, /migrationLocations\.setFromFilesystem\("src\/main\/resources\/db\/migration"\)/)
    assert.doesNotMatch(edited, /dev\/db\/migration/)
    assert.match(edited, /basePackageName\.set\("dev\.skrymer\.shop\.jooq"\)/)
    // And the generated SQL names no schema, so it runs on the test database and production's alike
    assert.match(edited, /outputSchemaToDefault\.add\("(?:public|app)"\)/)
    // And it writes Kotlin, a NOT NULL column's record property non-null, into src/generated/jooq, which main compiles
    assert.match(edited, /usingJavaConfig \{\n\t\twithName\("org\.jooq\.codegen\.KotlinGenerator"\)\n\t\tgenerate\.withKotlinNotNullRecordAttributes\(true\)\n\t\}/)
    assert.match(edited, /val jooqSources = layout\.projectDirectory\.dir\("src\/generated\/jooq"\)/)
    assert.match(edited, /outputDirectory\.set\(jooqSources\)/)
    assert.match(edited, /kotlin \{\n\tsourceSets\.main \{\n\t\tkotlin\.srcDir\(jooqSources\)\n\t\}\n\}/)
    assert.doesNotMatch(edited, /buildDirectory\.dir\("generated-jooq"\)/)
    // And no source set takes the task's output, so compiling, as in the image's docker build, never needs Docker
    assert.match(edited, /\ttargetSourceSet\.set\("none"\)\n/)
    // And every detekt task, whatever detekt's version names its class, leaves the generated directory out
    assert.match(edited, /tasks\.matching \{ it\.name\.startsWith\("detekt"\) \}\.withType<SourceTask>\(\)\.configureEach \{\n\texclude \{ it\.file\.startsWith\(jooqSources\.asFile\) \}\n\}/)
    assert.doesNotMatch(edited, /dev\.detekt\.gradle\.Detekt/)
  })
}

for (const database of ['mysql', 'mariadb']) {
  test(`codegen on ${database} connects with the root password its container is started with`, () => {
    // Given Initializr's build for an app on the database

    // When the wizard edits it
    const edited = withWorkflowBuild(INITIALIZR_BUILD, { database, pkg: 'dev.skrymer.shop' })

    // Then the db block's password is the one the container's root password variable sets
    const env = /"(?:MYSQL|MARIADB)_ROOT_PASSWORD" to "([^"]+)"/.exec(edited)?.[1]
    const password = /\tpassword = "([^"]+)"/.exec(edited)?.[1]
    assert.ok(env, edited)
    assert.equal(password, env)
  })
}

test('the wizard generates jOOQ once before detekt, so the first commit holds the generated sources', () => {
  // Given answers for a backend on PostgreSQL

  // When the wizard plans it
  const steps = pack.create.steps({ name: 'shop', database: 'postgres', group: 'com.acme' })

  // Then codegen runs after the build edit and before the first detekt run
  const runs = steps.map((step) => step.run?.join(' ') ?? step.edit)
  assert.ok(runs.indexOf('./gradlew --quiet generateJooqClasses') > runs.indexOf('build.gradle.kts'), runs.join('\n'))
  assert.ok(runs.indexOf('./gradlew --quiet generateJooqClasses') < runs.indexOf('./gradlew --quiet detekt'), runs.join('\n'))
})

/** The root's Gradle build, readable as `ci` and `tdd.ignore` read a root. */
const rootWith = (files) => (file) => files[file] ?? null

/** What core hands a check: the one regeneration step. */
const CHECKED = { regenerationStep }

/** What core hands CI's steps after the check: the one comparison with the commit, and whether the project names its own check. */
const AFTER = { committed: committedStep, ownCheck: false }

test('CI sets up Gradle without the retries when an older core hands no step', () => {
  // Given a core from before the step, which calls the pack with the root and its reader alone

  // When the root's CI steps are read
  const steps = pack.ci('api', rootWith({}))

  // Then they are the ones that core rendered before
  assert.deepEqual(steps, [{ uses: 'gradle/actions/setup-gradle' }])
})

test('CI sets up Gradle, runs the check, then compares what it generated with the commit, regenerating jOOQ first only where the project names its own check', () => {
  // Given a root whose build applies the codegen plugin and writes the OpenAPI document, and one whose build does neither
  const generating = rootWith({ 'build.gradle.kts': DOCUMENTED_BUILD() })
  const plain = rootWith({ 'build.gradle.kts': INITIALIZR_BUILD })

  // When each root's CI steps, before and after the check, are read, under the pack's check and under one the project names
  const [before, none] = [generating, plain].map((read) => pack.ci('api', read, { gradleRetries: GRADLE_RETRIES }))
  const [after, named, nothingAfter] = [pack.ciAfter('api', generating, AFTER), pack.ciAfter('api', generating, { ...AFTER, ownCheck: true }), pack.ciAfter('api', plain, { ...AFTER, ownCheck: true })]

  // Then neither runs Gradle before the check, and both let it wait out a rate limit
  assert.deepEqual(before, [{ uses: 'gradle/actions/setup-gradle' }, GRADLE_RETRIES])
  assert.deepEqual(none, [{ uses: 'gradle/actions/setup-gradle' }, GRADLE_RETRIES])
  // And after the pack's check, which regenerated both, the generating root only fails on a changed, deleted or new file under either output
  const compare = (path) => ['sh', '-c', 'git diff --exit-code -- "$0" && test -z "$(git status --porcelain -- "$0")"', path]
  assert.deepEqual(after.map(({ run }) => run), [compare('src/generated/jooq'), compare('openapi.json')])
  // And after a check the project names it regenerates jOOQ first, the document's written by any check that runs the tests
  assert.deepEqual(named.map(({ run }) => run), [['./gradlew', 'generateJooqClasses'], compare('src/generated/jooq'), compare('openapi.json')])
  assert.ok(named.every(({ name }) => name), 'each step says what it checks')
  assert.deepEqual(nothingAfter, [])
})

test('the check regenerates jOOQ before the build in a root that generates it, and only builds in one that doesn\'t', () => {
  // Given a root whose build applies the codegen plugin, and one whose build doesn't
  const generating = rootWith({ 'build.gradle.kts': withWorkflowBuild(INITIALIZR_BUILD, SHOP) })
  const plain = rootWith({ 'build.gradle.kts': INITIALIZR_BUILD })

  // When each root's check is read
  const [drifting, building] = [pack.check(generating, CHECKED), pack.check(plain, CHECKED)]

  // Then the generating root regenerates and compares first, then builds, and the other only builds
  assert.deepEqual(drifting.map((command) => command.slice(0, 2)), [['sh', '-c'], ['./gradlew', 'build']])
  assert.match(drifting[0][2], /\.\/gradlew generateJooqClasses/)
  assert.equal(drifting[0][3], 'src/generated/jooq')
  assert.deepEqual(building, [['./gradlew', 'build']])
})

/**
 * Runs the check's jOOQ step in a root holding [generated], the files under src/generated/jooq, with
 * a gradlew standing in for Gradle whose generateJooqClasses replaces them with [regenerated], or
 * fails when [regenerated] is null, then runs [then], shell lines; committed first when [committed]
 * is given, then [generated] left uncommitted over it. [env] adds to the step's environment, and
 * [scratchName] names its temp dir.
 */
function regenerate({ generated, regenerated, committed, then = [], env = {}, scratchName = 'jooq-drift-tmp-' }) {
  const dir = mkdtempSync(join(tmpdir(), 'jooq-drift-'))
  const write = (files) => {
    rmSync(join(dir, 'src/generated/jooq'), { recursive: true, force: true })
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, 'src/generated/jooq', file)), { recursive: true })
      writeFileSync(join(dir, 'src/generated/jooq', file), text)
    }
  }
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' })
  if (committed) {
    write(committed)
    git('init', '--quiet')
    git('add', '--all')
    git('commit', '--quiet', '--message', 'classes')
  }
  write(generated)
  const writes = Object.entries(regenerated ?? {}).map(([file, text]) => `mkdir -p "$(dirname "src/generated/jooq/${file}")" && printf '%s' '${text}' > "src/generated/jooq/${file}"`)
  writeFileSync(join(dir, 'gradlew'), `#!/bin/sh\n[ "$1" = generateJooqClasses ] || exit 9\n${regenerated === null ? 'echo boom >&2; exit 7' : ['rm -rf src/generated/jooq', ...writes, ...then].join('\n')}\n`)
  chmodSync(join(dir, 'gradlew'), 0o755)
  const [[command, ...args]] = pack.check(rootWith({ 'build.gradle.kts': withWorkflowBuild(INITIALIZR_BUILD, SHOP) }), CHECKED)
  // A snapshot left in the temp dir would show up here, so the step gets one of its own.
  const scratch = mkdtempSync(join(tmpdir(), scratchName))
  const base = { ...process.env, TMPDIR: scratch }
  delete base.SKRYMER_AI_SIGN_OFF
  const result = spawnSync(command, args, { cwd: dir, encoding: 'utf8', env: { ...base, ...env } })
  const left = readdirSync(scratch)
  // The empty folder a test's [then] may leave, which the step must leave in place, as Gradle recorded it.
  const emptyKept = existsSync(join(dir, 'src/generated/jooq/acme/empty'))
  rmSync(dir, { recursive: true, force: true })
  rmSync(scratch, { recursive: true, force: true })
  return { ...result, left, emptyKept }
}

test('the check\'s jOOQ step fails when regenerating changes the classes, naming the command, and leaves them regenerated', () => {
  // Given classes that the migrations now generate otherwise: one changed, one new
  // When the check's jOOQ step runs
  const result = regenerate({ generated: { 'Note.kt': 'class Note' }, regenerated: { 'Note.kt': 'class Note(val body: String)', 'Tag.kt': 'class Tag' } })

  // Then it fails, saying what changed and that the regenerated classes are to be committed
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /Note\.kt/)
  assert.match(result.stderr, /Tag\.kt/)
  assert.match(result.stderr, /src\/generated\/jooq[^\n]*\.\/gradlew generateJooqClasses[^\n]*commit/)
  // And the failure is not called a warning
  assert.doesNotMatch(result.stderr, /warning/)
})

test('the check\'s jOOQ step passes on regenerated classes not yet committed, comparing with the tree it found, not the commit', () => {
  // Given a commit with older classes, and the classes regenerated since left uncommitted
  // When the check's jOOQ step regenerates the same classes again
  const result = regenerate({ committed: { 'Note.kt': 'class Note' }, generated: { 'Note.kt': 'class Note(val body: String)' }, regenerated: { 'Note.kt': 'class Note(val body: String)' } })

  // Then it passes, and leaves no snapshot behind
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.left, [])
  // And it warns that the regenerated classes, uncommitted, must be committed, listing each
  assert.match(result.stderr, /warning: [^\n]*must be committed[^\n]*\n[^\n]*src\/generated\/jooq\/Note\.kt/)
})

test('the check\'s jOOQ step run again on regenerated classes never committed warns, listing the new and the changed', () => {
  // Given classes regenerated by a failed run and left uncommitted: one changed since the commit, one new
  // When the check's jOOQ step runs again
  const result = regenerate({
    committed: { 'Note.kt': 'class Note' },
    generated: { 'Note.kt': 'class Note(val body: String)', 'Tag.kt': 'class Tag' },
    regenerated: { 'Note.kt': 'class Note(val body: String)', 'Tag.kt': 'class Tag' },
  })

  // Then it passes, but warns, naming both files
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /must be committed/)
  assert.match(result.stderr, /src\/generated\/jooq\/Note\.kt/)
  assert.match(result.stderr, /src\/generated\/jooq\/Tag\.kt/)
})

test('the check\'s jOOQ step in the sign-off fails on generated classes not committed, and passes once they are', () => {
  // Given classes regenerated and left uncommitted, and classes that match the commit
  // When the check's jOOQ step runs as the sign-off runs it
  const pending = regenerate({ committed: { 'Note.kt': 'class Note' }, generated: { 'Note.kt': 'class Note(val body: String)' }, regenerated: { 'Note.kt': 'class Note(val body: String)' }, env: { SKRYMER_AI_SIGN_OFF: '1' } })
  const committed = regenerate({ committed: { 'Note.kt': 'class Note' }, generated: { 'Note.kt': 'class Note' }, regenerated: { 'Note.kt': 'class Note' }, env: { SKRYMER_AI_SIGN_OFF: '1' } })

  // Then the uncommitted classes fail it, named, and the committed pass with no warning
  assert.equal(pending.status, 1, pending.stderr)
  assert.match(pending.stderr, /src\/generated\/jooq\/Note\.kt/)
  assert.match(pending.stderr, /sign-off/)
  assert.equal(committed.status, 0, committed.stderr)
  assert.equal(committed.stderr, '')
})

test('the check\'s jOOQ step fails with diff\'s own status when the comparison is in trouble, and calls it no drift', () => {
  // Given a regenerated class diff can't read, so it exits 2, in trouble
  // When the check's jOOQ step runs
  const result = regenerate({ generated: { 'Note.kt': 'class Note' }, regenerated: { 'Note.kt': 'class Note' }, then: ['chmod 000 src/generated/jooq/Note.kt'] })

  // Then it fails with diff's status, not as drift, and leaves no snapshot behind
  assert.equal(result.status, 2, result.stderr)
  assert.doesNotMatch(result.stderr, /is not what the migrations generate/)
  assert.deepEqual(result.left, [])
})

test('the check\'s jOOQ step interrupted while it regenerates leaves no snapshot behind', () => {
  // Given a codegen during which the step is terminated
  // When the check's jOOQ step runs
  const result = regenerate({ generated: { 'Note.kt': 'class Note' }, regenerated: { 'Note.kt': 'class Note' }, then: ['kill -TERM $PPID', 'sleep 0.2'] })

  // Then it stops, and its snapshot is gone
  assert.notEqual(result.status, 0)
  assert.deepEqual(result.left, [])
})

test('the check\'s jOOQ step passes when nothing is generated before or after, and fails when classes appear or vanish, naming each', () => {
  // Given no migrations yet, once leaving only an empty package folder, then classes a first migration generates, then classes a dropped table no longer generates
  // When the check's jOOQ step runs on each
  const none = regenerate({ generated: {}, regenerated: {} })
  const emptied = regenerate({ generated: {}, regenerated: {}, then: ['mkdir -p src/generated/jooq/acme/tables'] })
  const appeared = regenerate({ generated: {}, regenerated: { 'Note.kt': 'class Note' } })
  const vanished = regenerate({ generated: { 'Note.kt': 'class Note' }, regenerated: {} })

  // Then only the unchanged run passes, and none leaves a snapshot behind
  assert.equal(none.status, 0, none.stderr)
  assert.equal(emptied.status, 0, emptied.stderr)
  assert.equal(appeared.status, 1, appeared.stderr)
  assert.equal(vanished.status, 1, vanished.stderr)
  // And the failures name each class that appeared or vanished, as a changed folder's do, in order
  assert.match(appeared.stderr, /new: src\/generated\/jooq\/Note\.kt/)
  const kept = regenerate({ generated: { 'Note.kt': 'class Note' }, regenerated: { 'Note.kt': 'class Note' }, then: ['mkdir -p src/generated/jooq/acme/empty'] })
  assert.equal(kept.status, 0, `an empty folder beside the same classes is nothing to commit: ${kept.stderr}`)
  assert.ok(kept.emptyKept, 'the step compares copies, leaving the task\'s output as Gradle recorded it')
  const slashed = regenerate({ generated: {}, regenerated: { 'a\\nb.kt': 'class A' } })
  assert.match(slashed.stderr, /^new: src\/generated\/jooq\/a\\nb\.kt$/m, 'a backslash in a name is printed as it is')
  const odd = regenerate({ generated: { 'Note.kt': 'class Note' }, regenerated: {}, scratchName: 'jooq|drift&tmp-' })
  assert.match(odd.stderr, /^deleted: src\/generated\/jooq\/Note\.kt$/m, 'a temp dir holding | or & names the file as any other does')
  const many = regenerate({ generated: {}, regenerated: { 'b/Tag.kt': 'class Tag', 'a/Note.kt': 'class Note' } })
  assert.match(many.stderr, /new: src\/generated\/jooq\/a\/Note\.kt\nnew: src\/generated\/jooq\/b\/Tag\.kt\n/)
  assert.match(vanished.stderr, /deleted: src\/generated\/jooq\/Note\.kt/)
  assert.deepEqual([none, appeared, vanished].flatMap(({ left }) => left), [])
})

test('the check\'s jOOQ step fails with Gradle\'s own status when regeneration fails, and calls it no drift', () => {
  // Given a codegen that fails
  // When the check's jOOQ step runs
  const result = regenerate({ generated: { 'Note.kt': 'class Note' }, regenerated: null })

  // Then it fails with Gradle's status and error, not the drift message, and leaves no snapshot behind
  assert.equal(result.status, 7)
  assert.match(result.stderr, /boom/)
  assert.doesNotMatch(result.stderr, /commit/)
  assert.deepEqual(result.left, [])
})

/**
 * jOOQ 3.21's Kotlin @Generated annotations, as KotlinGenerator prints them: a schema's class, with
 * the configuration hash before the schema version the codegen plugin passes, and the catalog's,
 * with the hash last (jOOQ 3.21.9's JavaGenerator.printClassAnnotations).
 */
const annotation = (...values) => `@Generated(\n    value = [\n${values.map((value) => `        "${value}"`).join(',\n')}\n    ],\n    comments = "This class is generated by jOOQ"\n)\n`
const HASH = 'configuration hash:5A115A5237363B2F73B5E2CA7E56B7DD'

for (const database of ['postgres', 'mysql', 'mariadb', 'sqlite', 'embedded-postgres']) {
  test(`codegen on ${database} drops jOOQ's configuration hash after each run, keeping the schema version setup's check reads`, () => {
    // Given the codegen block the wizard writes for the database
    const block = jooqBuild({ database, pkg: 'dev.skrymer.shop' })

    // When the hash its doLast drops is read out of the block and dropped from a schema's class and the catalog's
    const strip = /\n\t\tval hash = Regex\("""(.*)"""\)\n/.exec(block)?.[1]
    assert.ok(strip, block)
    // And the drop is a doLast of the block's one generateJooqClasses task, not a second block beside it
    const tasks = block.match(/^tasks\.generateJooqClasses \{\n[^]*?^\}$/gm) ?? []
    assert.equal(tasks.length, 1, block)
    assert.match(tasks[0], /\n\tdoLast \{\n\t\tval hash = Regex/)
    const [schema, catalog] = [annotation('https://www.jooq.org', 'jOOQ version:3.21.9', HASH, 'schema version:1'), annotation('https://www.jooq.org', 'jOOQ version:3.21.9', HASH)].map((text) => text.replace(new RegExp(strip, 'g'), ''))

    // Then each keeps jOOQ's version, and the schema's its schema version, and loses only the hash, with no comma left dangling
    assert.equal(schema, annotation('https://www.jooq.org', 'jOOQ version:3.21.9', 'schema version:1'))
    assert.equal(catalog, annotation('https://www.jooq.org', 'jOOQ version:3.21.9'))
    // And it rewrites only the Kotlin it generated, and only a file the hash was in
    assert.match(block, /\t\tgenerated\.walk\(\)\.filter \{ it\.isFile && it\.extension == "kt" \}\.forEach \{ file ->\n/)
    // And a hash the pattern missed fails the run rather than coming back silently
    assert.match(block, /\t\t\tif \("\\"configuration hash:" in stable\) throw GradleException\(/)
  })
}

test('the generated jOOQ sources are no hand-written code: the TDD gate, the duplication gate and the mutation sweep leave them out', () => {
  // Given the pack's TDD globs and its mutation scope
  const { files, ignore } = pack.tdd

  // When a generated class and a hand-written one are matched against them
  const generated = 'src/generated/jooq/com/acme/shop/jooq/tables/Product.kt'
  const written = 'src/main/kotlin/com/acme/shop/catalog/Product.kt'

  // Then only the hand-written one is gated or mutated
  assert.equal(isTddGated('/p', `/p/${generated}`, files, ignore), false)
  assert.equal(isTddGated('/p', `/p/${written}`, files, ignore), true)
  assert.ok(!pack.mutation.source.some((glob) => matchesGlob(generated, glob)))
  assert.ok(pack.mutation.source.some((glob) => matchesGlob(written, glob)))
})

test('the wizard edits the build for the database and the package it was asked for', () => {
  // Given answers for my-shop in io.github.sonni-n on MariaDB

  // When the wizard plans it, and its build edit runs on Initializr's build
  const edit = pack.create.steps({ name: 'my-shop', database: 'mariadb', group: 'io.github.sonni-n' }).find((step) => step.edit === 'build.gradle.kts')
  const build = edit.change(INITIALIZR_BUILD)

  // Then jOOQ generates into the app's own package, on MariaDB's image
  assert.match(build, /basePackageName\.set\("io\.github\.sonnin\.myshop\.jooq"\)/)
  assert.match(build, /name = "mariadb:11\.8"/)
})

test('the backend-dev reference shows the build block the wizard writes, word for word', () => {
  // Given the jOOQ reference and the block the wizard writes for PostgreSQL in com.acme.shop
  const reference = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'skills/backend-dev/references/jooq.md'), 'utf8')

  // When the block is cut out of the reference's first kotlin fence
  const shown = reference.match(/```kotlin\n([^]*?)```/)?.[1]

  // Then it is the wizard's, so a project set up by hand gets what a new one has
  assert.equal(shown, jooqBuild({ database: 'postgres', pkg: 'com.acme.shop' }))
})

test('pitest never mutates the generated jOOQ package, which compiles beside the code written by hand', () => {
  // Given the pitest reference's mutationTest task, for an app in com.acme
  const reference = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'skills/backend-dev/references/pitest.md'), 'utf8')

  // When its excluded classes are read
  const excluded = reference.match(/"--excludedClasses", "(.+)",\n/)?.[1].split(',')

  // Then they name the generated package beside the inlined lambdas
  assert.ok(excluded?.includes('com.acme.jooq.*'), String(excluded))
})

test('every starter architecture test scans the production scope less the generated jOOQ sources', () => {
  for (const { name, template } of pack.architectures) {
    // Given the variant's starter Konsist test
    const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), template), 'utf8')

    // When its scopes are read
    const scopes = [...text.matchAll(/Konsist\.(scope\w+)\(\)(.*)/g)].map(([, scope, rest]) => [scope, rest])

    // Then the one scope is the production scope sliced to leave src/generated out, so no rule judges generated code
    assert.deepEqual(scopes, [['scopeFromProduction', '.slice { GENERATED !in it.path }']], name)
    assert.match(text, /const val GENERATED = "\/src\/generated\/"/, name)
  }
})

test('every starter architecture test keeps to detekt’s line length, since the commit hook runs detekt on it', () => {
  for (const { name, template } of pack.architectures) {
    // Given the variant's starter Konsist test
    const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), template), 'utf8')

    // When its lines past detekt's default MaxLineLength of 120 are found
    const long = text.split('\n').filter((line) => line.length > 120)

    // Then there are none
    assert.deepEqual(long, [], name)
  }
})

test('the domain imports no jOOQ type, the generated package included, and layered web none either', () => {
  for (const { name, template } of pack.architectures) {
    // Given the variant's starter Konsist test
    const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), template), 'utf8')

    // When the rule keeping jOOQ out is found
    const rule = name === 'layered' ? /fun `web never reaches persistence`\(\) \{[^]*?\n {4}\}/ : /fun `the domain imports no framework type`\(\) \{[^]*?\n {4}\}/
    const body = text.match(rule)?.[0] ?? ''

    // Then it refuses any import with a jooq package segment, org.jooq's and the app's generated one alike
    assert.match(body, /\.(?:isJooq|isFramework)\(\)/, name)
    if (body.includes('.isFramework()')) assert.match(text, /private fun KoImportDeclaration\.isFramework\(\) = isJooq\(\) \|\|/, name)
    assert.match(text, /private fun KoImportDeclaration\.isJooq\(\) = "\.\$name\."\.contains\("\.jooq\."\)/, name)
    assert.doesNotMatch(text, /"org\.jooq\."/, name)
  }
})

test('a changed Initializr template stops the edit, naming the file', () => {
  // Given a build without the dependency-management plugin
  const changed = INITIALIZR_BUILD.replace(/\tid\("io\.spring\.dependency-management"\).*\n/, '')

  // When the wizard edits it
  const editing = () => withWorkflowBuild(changed, SHOP)

  // Then it fails, naming the build file
  assert.throws(editing, /build\.gradle\.kts has no .*Initializr's template changed/)
})

test('the application class loads the defaults and passes main its arguments as a vararg', () => {
  // Given Initializr's application class
  const app = 'package com.example.shop\n\nimport org.springframework.boot.autoconfigure.SpringBootApplication\nimport org.springframework.boot.runApplication\n\n@SpringBootApplication\nclass Application\n\nfun main(args: Array<String>) {\n\trunApplication<Application>(*args)\n}\n'

  // When the wizard edits it
  const edited = withDefaults(app)

  // Then the import follows runApplication's, the annotation the class's, and main takes a vararg
  assert.match(edited, /import org\.springframework\.boot\.runApplication\nimport org\.springframework\.context\.annotation\.PropertySource\n/)
  assert.match(edited, /@SpringBootApplication\n@PropertySource\("classpath:skrymer-ai-defaults\.properties"\)\nclass Application/)
  assert.match(edited, /fun main\(vararg args: String\)/)
})

test('the empty context test says what it checks', () => {
  // Given Initializr's context test
  const tests = '\t@Test\n\tfun contextLoads() {\n\t}\n'

  // When the wizard edits it
  const edited = withContextComment(tests)

  // Then its body holds a comment, which detekt takes for an intended empty block
  assert.match(edited, /fun contextLoads\(\) \{\n\t\t\/\/ .+\n\t\}/)
})

test('every dependency the wizard asks Initializr for is in its metadata', async (t) => {
  // Given Initializr's current metadata, when it can be reached
  let metadata
  try {
    const response = await fetch('https://start.spring.io', { headers: { Accept: 'application/vnd.initializr.v2.2+json' }, signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    metadata = await response.json()
  } catch (error) {
    t.skip(`start.spring.io unavailable (${error.message})`)
    return
  }

  // When the wizard's requests are read for each database
  const listed = new Set(metadata.dependencies.values.flatMap((group) => group.values.map(({ id }) => id)))
  // SQLite is no option, but a stack fixes it.
  const databases = [...pack.create.questions.find(({ key }) => key === 'database').options.map(({ value }) => value), 'sqlite']
  // A desktop stack's backend asks for Spring Security too.
  const asked = databases.flatMap((database) => new URL(initializrUrl('shop', database, 'com.example', { localApi: true })).searchParams.get('dependencies').split(','))

  // Then Initializr lists each one, and the project type and Java version
  assert.deepEqual([...new Set(asked)].filter((id) => !listed.has(id)), [])
  assert.ok(metadata.type.values.some(({ id }) => id === 'gradle-project-kotlin'))
  assert.ok(metadata.javaVersion.values.some(({ id }) => id === '25'))
})

test('the test database runs the image compose pins, not latest', () => {
  // Given Initializr's Testcontainers configuration for MySQL
  const config = '\t\treturn MySQLContainer(DockerImageName.parse("mysql:latest"))\n'

  // When the wizard pins it
  const pinned = withPinnedImage(config, 'mysql')

  // Then it runs the release line compose runs
  assert.match(pinned, /parse\("mysql:8\.4"\)/)
})

test('the build info setup asks for counts with the time excluded', () => {
  // Given a build whose buildInfo takes a block
  const project = 'springBoot { buildInfo { excludes.set(setOf("time")) } }\nspring-boot-starter-actuator micrometer-registry-prometheus'

  // When setup asks what is left by hand
  const hand = pack.container.hand({ project, files: ['build.gradle.kts'], read: () => project, needs: [] })

  // Then nothing about build info is
  assert.ok(!hand.some(({ todo }) => /buildInfo/.test(todo)))
})

test('every version the scaffold adds to the build is listed in its pins, for the weekly check for new majors', () => {
  // Given the builds the scaffold edits Initializr's into: a backend's, and a desktop stack's with its local API
  const edited = (steps, initial) => steps.filter((step) => step.edit === 'build.gradle.kts').reduce((text, step) => step.change(text), initial)
  const plain = edited(pack.create.steps({ name: 'shop', database: 'postgres', group: 'com.example' }), INITIALIZR_BUILD)
  const local = edited(pack.create.steps({ name: 'shop', database: 'sqlite', group: 'com.example', localApi: LOCAL_API }), SQLITE_BUILD)
  const embeddedPostgres = edited(pack.create.steps({ name: 'shop', database: 'embedded-postgres', group: 'com.example', localApi: LOCAL_API }), EMBEDDED_POSTGRES_BUILD)
  const build = `${plain}\n${local}\n${embeddedPostgres}`
  const addedTo = (edits, base) => edits.split('\n').filter((line) => !base.split('\n').includes(line))
  const added = [...addedTo(plain, INITIALIZR_BUILD), ...addedTo(local, SQLITE_BUILD), ...addedTo(embeddedPostgres, EMBEDDED_POSTGRES_BUILD)]

  // When the pins are read, from every registry
  const pinned = Object.values(pack.create.pins).flatMap(Object.values)

  // Then each exact version the scaffold adds is a pin, but detekt's Kotlin, which follows detekt
  const versions = added.flatMap((line) => [...line.matchAll(/(?:version\s+|:|useVersion\()"?(\d+\.\d+[\w.-]*)"?/g)].map((match) => ({ line, version: match[1] })))
  const unpinned = versions.filter(({ line, version }) => !pinned.includes(version) && !line.includes('useVersion('))
  assert.deepEqual(unpinned, [])
  for (const version of pinned) assert.match(build, new RegExp(escapeRegex(version)))
})

test('each pin is listed under the registry it is published on, so the weekly check queries the right one', () => {
  // Given the scaffold's pins

  // When they are read by registry
  const { maven, 'gradle-plugin': plugins, 'github-release': releases, ...rest } = pack.create.pins

  // Then the libraries, springdoc-openapi among them, and Spring AI's BOM are Maven Central's, the codegen plugin, published only on the Gradle Plugin Portal, is listed by its plugin id there, and the embedded PostgreSQL's binaries by their GitHub repository
  assert.deepEqual(Object.keys(maven).sort(), ['com.lemonappdev:konsist', 'dev.detekt:detekt-gradle-plugin', 'org.springdoc:springdoc-openapi-starter-webmvc-api', 'org.springframework.ai:spring-ai-bom'])
  assert.deepEqual(plugins, { 'dev.monosoul.jooq-docker': '9.0.13' })
  assert.deepEqual(releases, { 'theseus-rs/postgresql-binaries': '18.7.0' })
  assert.deepEqual(rest, {})
})

test('the diagrams eval starts from the placeholder doc setup writes', async () => {
  // Given the architecture-draws-the-diagrams scaffold and the doc setup writes for its project
  const { diagramsDoc } = await import('../core/scripts/architecture-doc.mjs')
  const scaffold = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'evals/architecture-draws-the-diagrams/scaffold.sh'), 'utf8')

  // When the doc is cut out of the scaffold's heredoc
  const embedded = scaffold.match(/cat > docs\/architecture\.md <<'MD'\n([^]*?)\nMD\n/)?.[1]

  // Then it is that doc, word for word
  assert.equal(`${embedded}\n`, diagramsDoc('initech-billing'))
})

/** Initializr's build.gradle.kts for a backend on SQLite, which names no Testcontainers. */
const SQLITE_BUILD = `plugins {
\tkotlin("jvm") version "2.4.21"
\tid("org.springframework.boot") version "4.2.0"
\tid("io.spring.dependency-management") version "1.1.7"
}

dependencies {
\truntimeOnly("org.xerial:sqlite-jdbc")
\ttestImplementation("org.springframework.boot:spring-boot-starter-flyway-test")
}
`

/** Initializr's build.gradle.kts for a backend on an embedded PostgreSQL: PostgreSQL's driver, and no Testcontainers. */
const EMBEDDED_POSTGRES_BUILD = `plugins {
\tkotlin("jvm") version "2.4.21"
\tid("org.springframework.boot") version "4.2.0"
\tid("io.spring.dependency-management") version "1.1.7"
}

dependencies {
\truntimeOnly("org.postgresql:postgresql")
\ttestImplementation("org.springframework.boot:spring-boot-starter-flyway-test")
}
`

/** The wizard's stacks: kotlin-spring, and a stand-in desktop stack around it in backend/ that fixes the database to SQLite. */
const DESK = {
  'kotlin-spring': { ...pack.create, service: pack.container.service },
  desk: { title: 'Desk', uses: [{ pack: 'kotlin-spring', dir: 'backend' }], answers: { database: 'sqlite' }, steps: () => [] },
}

test('the wizard offers SQLite and an embedded PostgreSQL only to a stack allowing them, which then needs no Docker', () => {
  // Given the database question, and an answers file for a stand-in desktop stack that fixes SQLite
  const options = pack.create.questions.find(({ key }) => key === 'database').options
  const file = JSON.stringify({ name: 'shop', stacks: ['desk'], group: 'dev.skrymer' })

  // When the answers are read, and the stack's needs listed
  const answers = readAnswers(file, 'a.json', DESK)
  const needs = (database) => needsOf({ ...answers, database }, DESK).map(({ command }) => command)

  // Then neither is an option on its own, the fixed answer is kept, and Docker isn't needed on either, as it is on PostgreSQL's service
  assert.deepEqual(options.filter(({ value }) => ['sqlite', 'embedded-postgres'].includes(value)).map(({ restricted }) => restricted), [true, true])
  assert.equal(answers.database, 'sqlite')
  assert.deepEqual(needs('sqlite'), ['curl', 'java'])
  assert.deepEqual(needs('embedded-postgres'), ['curl', 'java'])
  assert.deepEqual(needs('postgres'), ['curl', 'java', 'docker'])
})

test('a backend on SQLite is generated with its driver and without Docker Compose or Testcontainers, and given its data file', () => {
  // Given answers for a backend called my-shop in dev.skrymer on SQLite
  const answers = { name: 'my-shop', stacks: ['kotlin-spring'], database: 'sqlite', group: 'dev.skrymer' }

  // When the wizard plans it
  const steps = pack.create.steps(answers)
  const query = new URL(steps[0].run.at(-1)).searchParams

  // Then Initializr adds SQLite's driver and nothing that runs a container, and no step pins a container image
  assert.deepEqual(query.get('dependencies').split(','), [...INITIALIZR_DEPENDENCIES.filter((id) => !['docker-compose', 'testcontainers'].includes(id)), 'sqlite'])
  assert.deepEqual(steps.filter((step) => step.edit).map((step) => step.edit), [
    'build.gradle.kts',
    'src/main/kotlin/dev/skrymer/myshop/Application.kt',
    'src/test/kotlin/dev/skrymer/myshop/ApplicationTests.kt',
    'src/main/resources/application.properties',
    '.gitignore',
    'build.gradle.kts',
    'src/main/resources/application.properties',
  ])
  // And the folder its data file lives in is made as the environment is ready, by a class in the app's package Spring Boot runs for every context, slices too
  const written = Object.fromEntries(steps.filter((step) => step.write).map((step) => [step.write, step.content()]))
  const folder = written['src/main/kotlin/dev/skrymer/myshop/SqliteDataDirectory.kt']
  assert.match(folder, /^package dev\.skrymer\.myshop\n/)
  assert.match(folder, /class SqliteDataDirectory : EnvironmentPostProcessor \{/)
  assert.match(folder, /environment\.getProperty\("spring\.datasource\.url"\)/)
  assert.match(folder, /Files::createDirectories/)
  assert.doesNotMatch(folder, /@Component|BeanPostProcessor/)
  assert.equal(written['src/main/resources/META-INF/spring.factories'], 'org.springframework.boot.EnvironmentPostProcessor=dev.skrymer.myshop.SqliteDataDirectory\n')
  // And the test classpath alone holds the file pointing the data directory under build/, for every runner of the tests
  assert.match(written['src/test/resources/test-data.properties'], /^app\.data-dir=build\/test-data$/m)
  assert.deepEqual(steps.at(-1).run, ['./gradlew', '--quiet', 'detekt'])
})

test('the app on SQLite keeps its file in the data directory, through one pooled connection with foreign keys on and a write-ahead log', () => {
  // Given Initializr's application.properties for an app on SQLite
  const edit = pack.create.steps({ name: 'shop', database: 'sqlite', group: 'dev.skrymer' }).find((step) => step.edit === 'src/main/resources/application.properties')

  // When the wizard edits it
  const properties = edit.change('spring.application.name=shop\n')

  // Then the file is app.db in app.data-dir, ./data by default, one connection writes, and each connection enforces foreign keys, writes ahead and waits on a lock
  assert.match(properties, /^spring\.application\.name=shop\n/)
  assert.match(properties, /^spring\.datasource\.url=jdbc:sqlite:\$\{app\.data-dir:\.\/data\}\/app\.db$/m)
  assert.match(properties, /^spring\.datasource\.hikari\.maximum-pool-size=1$/m)
  // And a second connection asked for while the one is held fails within seconds, not the pool's default half minute
  assert.match(properties, /^spring\.datasource\.hikari\.connection-timeout=5000$/m)
  // And the test classpath's data directory is imported where it exists, which the main classpath never shadows
  assert.match(properties, /^spring\.config\.import=optional:classpath:test-data\.properties$/m)
  assert.match(properties, /^spring\.datasource\.hikari\.data-source-properties\.foreign_keys=true$/m)
  assert.match(properties, /^spring\.datasource\.hikari\.data-source-properties\.journal_mode=WAL$/m)
  assert.match(properties, /^spring\.datasource\.hikari\.data-source-properties\.busy_timeout=\d+$/m)
})

test('the SQLite file bootRun writes under the root is never committed', () => {
  // Given Initializr's .gitignore for an app on SQLite
  const edit = pack.create.steps({ name: 'shop', database: 'sqlite', group: 'dev.skrymer' }).find((step) => step.edit === '.gitignore')

  // When the wizard edits it
  const ignored = edit.change('HELP.md\n.gradle\nbuild/\n')

  // Then the default data directory is ignored beside what Initializr ignores
  assert.match(ignored, /^HELP\.md\n\.gradle\nbuild\/\n/)
  assert.match(ignored, /^\/data\/$/m)
})

test('the build on SQLite generates jOOQ from the migrations on a throwaway file, with no container, into the committed directory', () => {
  // Given Initializr's build for an app on SQLite

  // When the wizard edits it
  const edited = withWorkflowBuild(SQLITE_BUILD, { database: 'sqlite', pkg: 'dev.skrymer.shop' })

  // Then the plugin is the same, with codegen on Boot's jOOQ, Flyway's core, which holds its SQLite support, and the driver
  assert.match(edited, /\tid\("dev\.monosoul\.jooq-docker"\) version "/)
  for (const line of ['jooqCodegen("org.jooq:jooq-codegen")', 'jooqCodegen("org.flywaydb:flyway-core")', 'jooqCodegen("org.xerial:sqlite-jdbc")']) assert.ok(edited.includes(`\t${line}\n`), line)
  // And Konsist goes beside the test dependencies Initializr does write
  assert.match(edited, /spring-boot-starter-flyway-test"\)\n\ttestImplementation\("com\.lemonappdev:konsist:/)
  // And no container runs: the database is a file under build/, emptied before each run, its folder made
  assert.match(edited, /withoutContainer \{/)
  assert.doesNotMatch(edited, /withContainer|image \{/)
  assert.match(edited, /\t\t\thost = null\n\t\t\tname = codegenDatabase\.get\(\)\.asFile\.absolutePath\n/)
  assert.match(edited, /schema = "jdbc:sqlite"\n\t\t\t\tdriverClassName = "org\.sqlite\.JDBC"/)
  assert.match(edited, /\tval codegenFile = codegenDatabase\.get\(\)\.asFile\n\tdoFirst \{\n\t\tcodegenFile\.delete\(\)\n\t\tcodegenFile\.parentFile\.mkdirs\(\)\n\t\}/)
  assert.doesNotMatch(edited, /val database =/)
  // And Flyway migrates SQLite's main schema, while jOOQ, which reads SQLite as having no schemas, is given none
  assert.match(edited, /schemas\.set\(listOf\("main"\)\)/)
  assert.match(edited, /\t\tdatabase\.schemata\.clear\(\)\n/)
  // And the contract is ADR 0030's: the versioned migrations only, Kotlin into the committed directory, compiled with main and never by codegen
  assert.match(edited, /migrationLocations\.setFromFilesystem\("src\/main\/resources\/db\/migration"\)/)
  assert.match(edited, /basePackageName\.set\("dev\.skrymer\.shop\.jooq"\)/)
  assert.match(edited, /\ttargetSourceSet\.set\("none"\)\n/)
  assert.match(edited, /kotlin \{\n\tsourceSets\.main \{\n\t\tkotlin\.srcDir\(jooqSources\)\n\t\}\n\}/)
  assert.match(edited, /tasks\.matching \{ it\.name\.startsWith\("detekt"\) \}/)
})

for (const [database, text] of [['postgres', () => INITIALIZR_BUILD], ['sqlite', () => SQLITE_BUILD], ['embedded-postgres', () => EMBEDDED_POSTGRES_BUILD]]) {
  test(`a scaffolded build on ${database} runs the performance-tagged tests in a task of their own, which the check runs and pitest never does`, () => {
    // Given Initializr's build for an app on the database

    // When the wizard edits it
    const build = withWorkflowBuild(text(), { database, pkg: 'dev.skrymer.shop' })

    // Then test leaves the tag out, performanceTest runs only it, the check runs both one after the other, and a mutationTest task leaves the tag out too
    assert.ok(build.includes(PERFORMANCE_BLOCK), build)
    assert.match(PERFORMANCE_BLOCK, /tasks\.test \{\n\tuseJUnitPlatform \{\n\t\tif \(!providers\.gradleProperty\("withPerformance"\)\.isPresent\) excludeTags\("performance"\)\n\t\}\n\}/)
    assert.match(PERFORMANCE_BLOCK, /register<Test>\("performanceTest"\) \{[^]*useJUnitPlatform \{ includeTags\("performance"\) \}[^]*mustRunAfter\(tasks\.test\)/)
    assert.match(PERFORMANCE_BLOCK, /tasks\.check \{\n\tdependsOn\(performanceTest\)\n\}/)
    assert.match(PERFORMANCE_BLOCK, /it\.name == "mutationTest" \}\.configureEach \{\n\targs\("--excludedGroups", "performance"\)\n\}/)
  })
}

test('the latency test reference shows the build block the wizard writes, word for word', () => {
  // Given the reference
  const reference = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'skills/backend-testing/references/performance-tests.md'), 'utf8')

  // When its first kotlin fence is cut out
  const [, build] = reference.match(/```kotlin\n([^]*?)```/)

  // Then it is the wizard's, so a project set up by hand gets what a new one has
  assert.equal(build, PERFORMANCE_BLOCK)
})

test('a performance test on a database the app runs itself gets the same data folder and binaries as the other tests', () => {
  // Given Initializr's build for an app on SQLite, and one on an embedded PostgreSQL

  // When the wizard edits each
  const builds = [withWorkflowBuild(SQLITE_BUILD, { database: 'sqlite', pkg: 'dev.skrymer.shop' }), withWorkflowBuild(EMBEDDED_POSTGRES_BUILD, { database: 'embedded-postgres', pkg: 'dev.skrymer.shop' })]

  // Then the block naming the test data configures every test task, not the one named test
  for (const build of builds) assert.match(build, /tasks\.withType<Test>\(\)\.configureEach \{\n(?:\t.*\n)*\tval testData = /)
})

test("the pack's test command hands Gradle the property that lets the test task run a performance-tagged test", () => {
  // Given the property the wizard's build reads before it leaves the tag out
  const [, property] = /gradleProperty\("(\w+)"\)\.isPresent\) excludeTags\("performance"\)/.exec(PERFORMANCE_BLOCK)

  // When the command that proves one named test is read
  const command = imported.test

  // Then it sets that property, and runs the task the pack's reports come from
  assert.deepEqual(command, ['./gradlew', `-P${property}`, 'test', '--tests', '{test}'])
  assert.equal(imported.testReports, 'build/test-results/test')
})

test('a run of the performance tests counts as a test run for the TDD gate', () => {
  // Given the pack's test commands
  const [command] = pack.tdd.testCommands

  // When a run of each task, and of one that tests nothing, is matched
  const matched = ['./gradlew performanceTest', './gradlew test', './gradlew bootRun'].map((run) => command.test(run))

  // Then both test tasks are test runs
  assert.deepEqual(matched, [true, true, false])
})

test('tests on SQLite run on files of their own under build/, emptied before each run, never the app\'s data', () => {
  // Given Initializr's build for an app on SQLite, and one on PostgreSQL

  // When the wizard edits each
  const [sqlite, postgres] = [withWorkflowBuild(SQLITE_BUILD, { database: 'sqlite', pkg: 'dev.skrymer.shop' }), withWorkflowBuild(INITIALIZR_BUILD, SHOP)]

  // Then the SQLite build's tests start on an empty build/test-data, which exists, and leave pointing at it to the test classpath, and the PostgreSQL one's tests are left to Testcontainers
  assert.match(sqlite, /tasks\.withType<Test>\(\)\.configureEach \{\n\tjvmArgs\("--enable-native-access=ALL-UNNAMED"\)\n\tval testData = layout\.buildDirectory\.dir\("test-data"\)\.get\(\)\.asFile\n\tdoFirst \{\n\t\ttestData\.deleteRecursively\(\)\n\t\ttestData\.mkdirs\(\)\n\t\}\n\}/)
  assert.doesNotMatch(sqlite, /systemProperty/)
  assert.doesNotMatch(postgres, /app\.data-dir/)
})

test('sqlite-jdbc loads its native library with native access granted, under bootRun and the tests, so JDK 25 prints no restricted-method warning', () => {
  // Given Initializr's build for an app on SQLite, and one on PostgreSQL

  // When the wizard edits each
  const [sqlite, postgres] = [withWorkflowBuild(SQLITE_BUILD, { database: 'sqlite', pkg: 'dev.skrymer.shop' }), withWorkflowBuild(INITIALIZR_BUILD, SHOP)]

  // Then the SQLite build's bootRun and test tasks enable native access for the unnamed module, and the PostgreSQL one's leave it alone
  assert.match(sqlite, /tasks\.bootRun \{\n\tjvmArgs\("--enable-native-access=ALL-UNNAMED"\)\n\}/)
  assert.match(sqlite, /tasks\.withType<Test>\(\)\.configureEach \{\n\tjvmArgs\("--enable-native-access=ALL-UNNAMED"\)\n/)
  assert.doesNotMatch(postgres, /enable-native-access/)
})

test('a stack using the backend may set its application properties, which the wizard appends after Initializr\'s', () => {
  // Given a desktop stack's backend on SQLite, bound to 127.0.0.1 on port 47123
  const properties = { 'server.address': '127.0.0.1', 'server.port': 47123 }
  const steps = pack.create.steps({ name: 'shop', database: 'sqlite', group: 'dev.skrymer', properties })

  // When the wizard edits application.properties, and a backend given none does
  const edited = steps.filter((step) => step.edit === 'src/main/resources/application.properties').reduce((text, step) => step.change(text), 'spring.application.name=shop\n')
  const plain = pack.create.steps({ name: 'shop', database: 'postgres', group: 'dev.skrymer' }).filter((step) => step.edit === 'src/main/resources/application.properties' && !/OpenAPI/.test(step.name))

  // Then the given properties follow Initializr's, each on its line, and a backend given none gets no edit for them
  assert.match(edited, /^spring\.application\.name=shop\n/)
  assert.match(edited, /\nserver\.address=127\.0\.0\.1\nserver\.port=47123\n$/)
  assert.deepEqual(plain, [])
})

test('an embedded database\'s parts come from its own dependency entry, so a second would never get SQLite\'s', () => {
  // Given a stand-in embedded database beside SQLite, with parts of its own
  const h2 = {
    name: 'h2',
    marker: /\bcom\.h2database:h2\b/,
    relational: true,
    embedded: true,
    initializr: 'h2',
    flyway: { title: 'H2', test: { target: 'an H2 file of its own', imports: ['org.example.H2Only'], connection: '        // the H2 connection' } },
    jooq: { driver: 'com.h2database:h2', flyway: 'flyway-core', on: 'an H2 file under build/,', block: (pkg) => `// the H2 codegen for ${pkg}\n` },
    app: { steps: () => [{ name: 'Keep the data in an H2 file', write: 'h2.txt', content: () => '' }], tests: '// the H2 tests\n' },
  }
  const { dependencies } = pack.container
  dependencies.push(h2)
  try {
    // When the wizard and setup plan a root on it
    const steps = pack.create.steps({ name: 'shop', database: 'h2', group: 'dev.skrymer' })
    const build = withWorkflowBuild(SQLITE_BUILD.replace('org.xerial:sqlite-jdbc', 'com.h2database:h2'), { database: 'h2', pkg: 'dev.skrymer.shop' })
    const root = `dependencies {\n\truntimeOnly("com.h2database:h2")\n\timplementation("org.springframework.boot:spring-boot-starter-flyway")\n\ttestImplementation("org.springframework.boot:spring-boot-starter-flyway-test")\n}\n`
    const read = (file) => (file === 'build.gradle.kts' ? root : undefined)
    const scaffold = pack.migrations.scaffold({ read, files: ['build.gradle.kts'], project: { files: ['build.gradle.kts'], read } })

    // Then Initializr, the steps, the build, the migration test and the jOOQ step are all the stand-in's, none SQLite's
    assert.equal(new URL(steps[0].run.at(-1)).searchParams.get('dependencies').split(',').at(-1), 'h2')
    assert.ok(steps.some(({ name }) => name === 'Keep the data in an H2 file'))
    assert.match(build, /\/\/ the H2 codegen for dev\.skrymer\.shop\n/)
    assert.match(build, /\/\/ the H2 tests\n/)
    const migrationTest = scaffold.files['src/test/kotlin/MigrationTest.kt']
    assert.match(migrationTest, /against an H2 file of its own/)
    assert.match(migrationTest, /^import org\.example\.H2Only$/m)
    assert.match(migrationTest, /\/\/ the H2 connection/)
    assert.match(scaffold.hand.map(({ todo }) => todo).join('\n'), /runs the migrations in \S+ on an H2 file under build\/, and generates/)
    for (const text of [steps.map(({ name }) => name).join('\n'), build, migrationTest]) assert.doesNotMatch(text, /sqlite/i)
  } finally {
    dependencies.splice(dependencies.indexOf(h2), 1)
  }
})

test('the backend-dev reference shows the SQLite block the wizard writes, word for word', () => {
  // Given the jOOQ reference and the block the wizard writes for SQLite in com.acme.shop
  const reference = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'skills/backend-dev/references/jooq.md'), 'utf8')

  // When the block is cut out of the reference's second kotlin fence
  const shown = [...reference.matchAll(/```kotlin\n([^]*?)```/g)][1]?.[1]

  // Then it is the wizard's
  assert.equal(shown, jooqBuild({ database: 'sqlite', pkg: 'com.acme.shop' }))
})

test('every eval scaffold that writes a backend build holds the codegen block the wizard writes, word for word', () => {
  // Given the desktop evals' scaffolds whose backend build generates jOOQ, and the wizard's codegen part for an app in com.initech.desk
  const evals = join(dirname(fileURLToPath(import.meta.url)), '../desktop/evals')
  const scaffolds = readdirSync(evals).map((name) => join(evals, name, 'scaffold.sh')).filter((file) => existsSync(file) && readFileSync(file, 'utf8').includes('generateJooqClasses'))
  const part = (database) => jooqBuild({ database, pkg: 'com.initech.desk' }).replace(/^[^]*?\n\n(?=\/\/ The PostgreSQL|\/\/ jOOQ's Kotlin)/, '')
  assert.ok(scaffolds.length >= 4, String(scaffolds))

  for (const file of scaffolds) {
    // When the backend build is cut out of the scaffold's heredoc
    const build = readFileSync(file, 'utf8').match(/^cat > backend\/build\.gradle\.kts <<'SCAFFOLD_EOF'\n([^]*?)^SCAFFOLD_EOF$/m)?.[1]

    // Then it holds the wizard's part for its database, so the eval runs on what a new project has
    assert.ok(build, file)
    assert.ok(['embedded-postgres', 'sqlite'].some((database) => build.includes(part(database))), `${file} holds no codegen part the wizard writes; regenerate it`)
  }
})

/** What a desktop stack asks of its backend's local API: the dev profile's fixed token and the dev server's origin. */
const LOCAL_API = { devToken: 'dev-token', devShellToken: 'dev-shell-token', devOrigin: 'http://localhost:5173', mcp: true }

/** Each file [steps] write or edit, as the plan leaves it: a written file through every later edit, an edited one from its [initial] text. */
const planned = (steps, initial = {}) =>
  steps.reduce((files, step) => {
    if (step.write) return { ...files, [step.write]: step.content() }
    if (step.edit && (step.edit in files || step.edit in initial)) return { ...files, [step.edit]: step.change(files[step.edit] ?? initial[step.edit]) }
    return files
  }, {})

test('a stack asking for a local API gets Spring Security, its guards and the API key, in a package of their own, tested', () => {
  // Given answers for a desktop stack's backend, my-shop in dev.skrymer on SQLite, with a local API
  const steps = pack.create.steps({ name: 'my-shop', database: 'sqlite', group: 'dev.skrymer', localApi: LOCAL_API })

  // When the wizard plans it
  const query = new URL(steps[0].run.at(-1)).searchParams
  const written = Object.fromEntries(steps.filter((step) => step.write).map((step) => [step.write, step.content()]))

  // Then Initializr adds Spring Security and its test starter beside the rest
  assert.ok(query.get('dependencies').split(',').includes('security'))
  // And the guards, the credentials and the key's endpoint go in the app's localapi package, outside every architecture's layers
  const main = 'src/main/kotlin/dev/skrymer/myshop/localapi'
  for (const file of ['LocalApiSecurity.kt', 'LocalRequestFilter.kt', 'LocalCredentials.kt', 'Caller.kt', 'ApiKeys.kt', 'ApiKeyController.kt', 'LocalApiProperties.kt']) {
    assert.match(written[`${main}/${file}`], /^package dev\.skrymer\.myshop\.localapi\n/, file)
  }
  assert.match(written[`${main}/ApiKeys.kt`], /^import dev\.skrymer\.myshop\.jooq\.tables\.references\.API_KEY$/m)
  // And the tests, with the helper every endpoint's test sends its requests through, sit in the same package
  for (const file of ['LocalApiSecurityTest.kt', 'LocalApiEnvironmentTest.kt', 'LocalCaller.kt']) {
    assert.match(written[`src/test/kotlin/dev/skrymer/myshop/localapi/${file}`], /^package dev\.skrymer\.myshop\.localapi\n/, file)
  }
  assert.match(written['src/test/kotlin/dev/skrymer/myshop/localapi/LocalCaller.kt'], /^fun localCaller\(/m)
  // And the key's table is the first migration, written before jOOQ's classes are generated from the migrations
  assert.match(written['src/main/resources/db/migration/V1__api_key.sql'], /CREATE TABLE api_key \(/)
  const order = (find) => steps.findIndex(find)
  assert.ok(order((step) => step.write?.endsWith('V1__api_key.sql')) < order((step) => step.run?.includes('generateJooqClasses')))
})

test('the local API takes its tokens from the environment alone, and only the dev profile knows the fixed dev tokens and the dev server\'s origin', () => {
  // Given a backend with a local API, on SQLite, whose test classpath already has its data directory
  const steps = pack.create.steps({ name: 'shop', database: 'sqlite', group: 'dev.skrymer', localApi: LOCAL_API, properties: { 'server.port': 47123 } })

  // When the wizard edits application.properties, and writes the dev profile's config and the tests' tokens
  const edited = steps.filter((step) => step.edit === 'src/main/resources/application.properties').reduce((text, step) => step.change(text), 'spring.application.name=shop\n')
  const dev = steps.find((step) => step.write === 'src/main/resources/config/application-dev.properties').content()
  const tests = steps.find((step) => step.write === 'src/test/resources/test-local-api.properties').content()

  // Then no properties file names a token, which the shell's environment variables set, outranking every file, the dev profile's too
  assert.doesNotMatch(edited, /token=/)
  assert.match(edited, /APP_LOCALAPI_UITOKEN/)
  assert.match(edited, /APP_LOCALAPI_SHELLTOKEN/)
  assert.match(edited, /^app\.local-api\.allowed-origins=app:\/\/app$/m)
  // And the tests import their tokens beside their data directory, from a file only the test classpath has
  assert.match(edited, /^spring\.config\.import=optional:classpath:test-data\.properties,optional:classpath:test-local-api\.properties$/m)
  assert.match(tests, /^app\.local-api\.ui-token=test-ui-token$/m)
  assert.match(tests, /^app\.local-api\.shell-token=test-shell-token$/m)
  assert.match(edited, /^management\.endpoint\.health\.show-details=never$/m)
  assert.match(edited, /^management\.endpoint\.health\.show-components=never$/m)
  // And the stack's own properties still come last
  assert.match(edited, /\nserver\.port=47123\n$/)
  // And the dev profile, in a file of its own beside setup's, sets the fixed token and adds the dev server's origin
  assert.match(dev, /^app\.local-api\.ui-token=dev-token$/m)
  assert.match(dev, /^app\.local-api\.shell-token=dev-shell-token$/m)
  assert.match(dev, /^app\.local-api\.allowed-origins=app:\/\/app,http:\/\/localhost:5173$/m)
})

/** The pack's root, where its templates sit in a folder each, beside its evals. */
const PACK_ROOT = dirname(fileURLToPath(import.meta.url))

/** Every Kotlin template of the pack, by its path in the pack, the evals' scaffolds left out. */
const kotlinTemplates = () =>
  readdirSync(PACK_ROOT, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== 'evals')
    .flatMap(({ name }) => readdirSync(join(PACK_ROOT, name), { recursive: true }).filter((file) => file.endsWith('.kt')).map((file) => join(name, file)))

/**
 * The string literals in the Kotlin [text] that name Spring's server.port, each with what it
 * interpolates (`${…}`) taken out first, so a PostgreSQL server's own `${server.port}` is no mention,
 * nor is local.server.port, the port a started app reports.
 */
const serverPortMentions = (text) =>
  [...text.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map(([, literal]) => literal.replace(/\$\{[^}]*\}/g, '')).filter((literal) => /(?<![\w.])server\.port/.test(literal))

/** The answers of a backend with a local API on each embedded database, and of one with none. */
const PORT_SCENARIOS = [
  ...['sqlite', 'embedded-postgres'].map((database) => ({ name: 'shop', database, group: 'dev.skrymer', localApi: LOCAL_API, properties: { 'server.port': 47123 } })),
  ...['sqlite', 'embedded-postgres', 'postgres'].map((database) => ({ name: 'shop', database, group: 'dev.skrymer' })),
]

test('only the local API\'s test file gives the app in the tests a free port, the data directory\'s file naming none', () => {
  // Given a backend with a local API on each embedded database, and one with none on each database
  const written = (answers) => Object.fromEntries(pack.create.steps(answers).filter((step) => step.write).map((step) => [step.write, step.content()]))

  // When the wizard writes their files
  const [sqlite, postgres, ...withoutLocalApi] = PORT_SCENARIOS.map(written)

  // Then the local API's test file, which application.properties imports beside the data directory's, asks for a free port, and the data directory's file names no port
  for (const files of [sqlite, postgres]) {
    assert.match(files['src/test/resources/test-local-api.properties'], /^server\.port=0$/m)
    assert.doesNotMatch(files['src/test/resources/test-data.properties'], /server\.port/)
  }
  // And a backend with no local API, which holds no fixed port while it runs, gets no file setting one
  for (const files of withoutLocalApi) assert.deepEqual(Object.entries(files).filter(([, text]) => /^server\.port=/m.test(text)).map(([file]) => file), [])
})

test('no config/ or profile-specific properties file a template writes sets server.port, which would outrank the free port the tests import', () => {
  // Given every backend the port scenarios cover
  const outranking = /(?:^|\/)config\/application[^/]*\.properties$|(?:^|\/)application-[^/]+\.properties$/

  // When the files the wizard writes that outrank application.properties' imports are read
  const files = PORT_SCENARIOS.flatMap((answers) => pack.create.steps(answers).filter((step) => outranking.test(step.write ?? '')).map((step) => [step.write, step.content()]))

  // Then the dev profile's file is among them, and none sets server.port
  assert.ok(files.some(([file]) => file.endsWith('config/application-dev.properties')))
  assert.deepEqual(files.filter(([, text]) => /^\s*server\.port\s*[=:]/m.test(text)).map(([file]) => file), [])
})

test('a server.port mention is found in any string literal, a nested call\'s or a variable\'s, but not in an interpolation or local.server.port', () => {
  // Given Kotlin setting the port as a default in a nested call, through a variable, and as an argument, and Kotlin only reading ports
  const setting = ['.properties(listOf("server.port=0").joinToString())', 'val port = "server.port=0"\nbuilder.properties(port)', '.properties(mapOf("server.port" to 0))', '.run("--server.port=0")']
  const reading = ['getRequiredProperty("local.server.port", Int::class.java)', '"--port=${server.port}"', 'Socket().connect(InetSocketAddress(other, server.port))']

  // When each is searched
  const found = (texts) => texts.map(serverPortMentions)

  // Then every setting is found, and no read is
  assert.deepEqual(found(setting), [['server.port=0'], ['server.port=0'], ['server.port'], ['--server.port=0']])
  assert.deepEqual(found(reading), [[], [], []])
})

test('the Kotlin templates name server.port only where a test needs it: the local API\'s tests get their free port from a file, and only tests written without a local API pass it as an argument', () => {
  // Given every Kotlin template of the pack
  const templates = kotlinTemplates()

  // When each is searched for string literals naming server.port
  const mentions = templates.flatMap((file) => serverPortMentions(readFileSync(join(PACK_ROOT, file), 'utf8')).map((literal) => [file, literal]))

  // Then the embedded PostgreSQL's tests, written with or without a local API, pass a free port as an argument, the local API's test reads the configured one to hold it and names the rule when it is broken, and nothing else names it
  assert.ok(templates.length > 0)
  assert.deepEqual(mentions.sort(), [
    ['embedded-postgres/ClusterUpgradeTest.kt', '--server.port=0'],
    ['embedded-postgres/EmbeddedPostgresContextTest.kt', '--server.port=0'],
    ['embedded-postgres/EmbeddedPostgresContextTest.kt', '--server.port=0'],
    ['embedded-postgres/EmbeddedPostgresContextTest.kt', '--server.port=0'],
    ['local-api/LocalApiEnvironmentTest.kt', 'server.port'],
    ['local-api/LocalApiEnvironmentTest.kt', 'the tests bound the configured port $configured; server.port=0 must outrank it'],
  ])
})

test('the local API\'s port test holds Spring Boot\'s default port when application.properties sets none, or one it can\'t resolve, rather than failing', () => {
  // Given a backend with a local API whose stack sets no application properties, so no server.port
  const steps = pack.create.steps({ name: 'shop', database: 'sqlite', group: 'dev.skrymer', localApi: LOCAL_API })

  // When the wizard writes the local API's environment test and edits application.properties
  const test_ = steps.find((step) => step.write?.endsWith('localapi/LocalApiEnvironmentTest.kt')).content()
  const edited = steps.filter((step) => step.edit === 'src/main/resources/application.properties').reduce((text, step) => step.change(text), 'spring.application.name=shop\n')

  // Then application.properties sets no port, and the test resolves what it can of server.port and falls back to 8080 for the rest, with no throw on a port it can't read
  assert.doesNotMatch(edited, /^server\.port=/m)
  assert.match(test_, /^private const val SPRING_DEFAULT_PORT = 8080$/m)
  assert.match(test_, /\.getProperty\("server\.port"\)\n\s*\?\.let\(StandardEnvironment\(\)::resolvePlaceholders\)\?\.trim\(\)\?\.toIntOrNull\(\)\n\s*\?: SPRING_DEFAULT_PORT/)
  assert.doesNotMatch(test_, /resolveRequiredPlaceholders|requireNotNull|error\(/)
})

test('the jar of a backend with a local API ships no dev profile, so no inherited profile can bring the dev tokens into a packaged app', () => {
  // Given a backend with a local API
  const steps = pack.create.steps({ name: 'shop', database: 'sqlite', group: 'dev.skrymer', localApi: LOCAL_API })

  // When the wizard edits its build
  const build = steps.filter((step) => step.edit === 'build.gradle.kts').reduce((text, step) => step.change(text), SQLITE_BUILD)

  // Then bootJar leaves out the dev profile's config files, wherever they sit, and its seed migrations, but no package under dev/, such as dev.skrymer's classes
  assert.match(build, /^tasks\.bootJar \{\n\texclude\("\*\*\/application-dev\.\*", "dev\/db\/migration\/\*\*"\)\n\}$/m)
})

test('a backend asking for no local API gets none of it', () => {
  // Given a backend on SQLite with no local API, as any stack but the desktop's builds it
  const steps = pack.create.steps({ name: 'shop', database: 'sqlite', group: 'dev.skrymer' })

  // When the wizard plans it
  const query = new URL(steps[0].run.at(-1)).searchParams

  // Then no Spring Security, no localapi package and no migration is added
  assert.ok(!query.get('dependencies').split(',').includes('security'))
  assert.deepEqual(steps.filter((step) => /localapi|db\/migration|application-dev/.test(step.write ?? '')), [])
})

test('a local API on SQLite gets backup and restore, behind the shell\'s token, in a package of its own, tested', () => {
  // Given answers for a desktop stack's backend, my-shop in dev.skrymer on SQLite, with a local API
  const steps = pack.create.steps({ name: 'my-shop', database: 'sqlite', group: 'dev.skrymer', localApi: LOCAL_API })

  // When the wizard plans it, and edits the build and the guards
  const written = Object.fromEntries(steps.filter((step) => step.write).map((step) => [step.write, step.content()]))
  const build = steps.filter((step) => step.edit === 'build.gradle.kts').reduce((text, step) => step.change(text), SQLITE_BUILD)
  const main = 'src/main/kotlin/dev/skrymer/myshop'

  // Then backup and restore go in the app's backup package, outside every architecture's layers, with their test and its newer app's migration
  for (const file of ['Backups.kt', 'BackupController.kt', 'BackupProperties.kt', 'DataRestored.kt', 'StagedMigration.kt', 'SqliteBackups.kt', 'DatabaseFile.kt', 'UntrustedSqlite.kt', 'UploadChecks.kt']) {
    assert.match(written[`${main}/backup/${file}`], /^package dev\.skrymer\.myshop\.backup\n/, file)
  }
  // And none of PostgreSQL's, through pg_dump
  assert.deepEqual(Object.keys(written).filter((file) => /Postgres|ArchiveChecks/.test(file)), [])
  assert.match(written['src/test/kotlin/dev/skrymer/myshop/backup/BackupRestoreTest.kt'], /^import dev\.skrymer\.myshop\.localapi\.localCaller$/m)
  assert.match(written['src/test/kotlin/dev/skrymer/myshop/backup/DatabaseFileTest.kt'], /^package dev\.skrymer\.myshop\.backup\n/)
  assert.match(written['src/test/resources/backup-test/migration/V9999__backup_test.sql'], /CREATE TABLE backup_test/)
  // And only the shell's token reaches them, and the API key's cached hash is read again after a restore
  assert.match(written[`${main}/localapi/LocalApiSecurity.kt`], /authorize\("\/api\/backup\/\*\*", hasAuthority\(Caller\.SHELL\.name\)\)/)
  assert.match(written[`${main}/localapi/ApiKeys.kt`], /@EventListener\(DataRestored::class\)\n\s*fun forget\(\)/)
  // And sqlite-jdbc moves to the compile classpath, for its backup API, saying why
  assert.match(build, /^\t\/\/ Backup and restore call sqlite-jdbc's online backup API[^\n]*\n\timplementation\("org\.xerial:sqlite-jdbc"\)$/m)
  assert.doesNotMatch(build, /runtimeOnly\("org\.xerial:sqlite-jdbc"\)/)
})

test('a local API asked to serve MCP serves it beside REST at /mcp, behind the API key alone, with an example its REST endpoint and its tool share, tested', () => {
  // Given answers for a desktop stack's backend, my-shop in dev.skrymer on SQLite, with a local API serving MCP
  const steps = pack.create.steps({ name: 'my-shop', database: 'sqlite', group: 'dev.skrymer', localApi: LOCAL_API })

  // When the wizard plans it, writing and editing the build, application.properties and the guards
  const files = planned(steps, { 'build.gradle.kts': SQLITE_BUILD, 'src/main/resources/application.properties': 'spring.application.name=shop\n' })
  const build = files['build.gradle.kts']
  const properties = files['src/main/resources/application.properties']
  const main = 'src/main/kotlin/dev/skrymer/myshop'
  const tests = 'src/test/kotlin/dev/skrymer/myshop'

  // Then the build adds Spring AI's MCP server starter for Spring MVC, versioned by Spring AI's BOM at its pin
  assert.match(build, /^\timplementation\("org\.springframework\.ai:spring-ai-starter-mcp-server-webmvc"\)$/m)
  assert.match(build, new RegExp(`^dependencyManagement \\{\n\timports \\{\n\t\tmavenBom\\("org\\.springframework\\.ai:spring-ai-bom:${escapeRegex(pack.create.pins.maven['org.springframework.ai:spring-ai-bom'])}"\\)\n\t\\}\n\\}$`, 'm'))
  // And the server speaks streamable HTTP at /mcp, named for the app, pinging open streams every 30s
  assert.match(properties, /^spring\.ai\.mcp\.server\.protocol=STREAMABLE$/m)
  assert.match(properties, /^spring\.ai\.mcp\.server\.streamable-http\.mcp-endpoint=\/mcp$/m)
  assert.match(properties, /^spring\.ai\.mcp\.server\.name=\$\{spring\.application\.name\}$/m)
  assert.match(properties, /^spring\.ai\.mcp\.server\.streamable-http\.keep-alive-interval=30s$/m)
  // And only the API key reaches it, wherever its endpoint property puts it, neither the UI's token nor the shell's
  const security = files[`${main}/localapi/LocalApiSecurity.kt`]
  assert.match(security, /^\s+mcp: McpServerStreamableHttpProperties,$/m)
  assert.match(security, /authorize\("\$\{mcp\.mcpEndpoint\}\/\*\*", hasAuthority\(Caller\.API_KEY\.name\)\)\n\s+authorize\(anyRequest, authenticated\)/)
  assert.doesNotMatch(security, /"\/mcp/)
  // And its transport closes agents' sessions on a new key and on quit
  assert.match(files[`${main}/localapi/McpTransport.kt`], /@EventListener\(ApiKeyRegenerated::class\)/)
  assert.match(files[`${main}/localapi/McpTransport.kt`], /SmartLifecycle/)
  // And real MCP clients check its guards and its sessions, through a helper beside localCaller
  assert.match(files[`${tests}/localapi/McpEndpointGuardsTest.kt`], /^package dev\.skrymer\.myshop\.localapi\n/)
  assert.match(files[`${tests}/localapi/McpSessionsTest.kt`], /^package dev\.skrymer\.myshop\.localapi\n/)
  // And it keeps its sessions in OpenSessions, which a test of its own checks
  assert.match(files[`${main}/localapi/McpTransport.kt`], /\bOpenSessions\(\)/)
  assert.match(files[`${tests}/localapi/OpenSessionsTest.kt`], /^package dev\.skrymer\.myshop\.localapi\n/)
  assert.match(files[`${tests}/localapi/LocalMcpClient.kt`], /^fun localMcpClient\(/m)
  // And the example puts a pure domain and its service under the REST controller and the MCP tool, the two inbound adapters side by side
  assert.doesNotMatch(files[`${main}/greeting/domain/Greeting.kt`], /^import /m)
  assert.match(files[`${main}/greeting/service/Greetings.kt`], /^package dev\.skrymer\.myshop\.greeting\.service\n/)
  assert.match(files[`${main}/greeting/api/GreetingController.kt`], /private val greetings: Greetings/)
  assert.match(files[`${main}/greeting/api/GreetingTools.kt`], /@McpTool\(\n\s*name = "greet",/)
  assert.match(files[`${main}/greeting/api/GreetingTools.kt`], /private val greetings: Greetings/)
  // And each is tested: the domain's rule, the endpoint through localCaller, the tool through the MCP client
  assert.match(files[`${tests}/greeting/domain/GreetingTest.kt`], /^package dev\.skrymer\.myshop\.greeting\.domain\n/)
  assert.match(files[`${tests}/greeting/api/GreetingControllerTest.kt`], /^import dev\.skrymer\.myshop\.localapi\.localCaller$/m)
  assert.match(files[`${tests}/greeting/api/GreetingToolsTest.kt`], /^import dev\.skrymer\.myshop\.localapi\.localMcpClient$/m)
})

test('a local API asked to serve no MCP keeps the example\'s REST endpoint, with no Spring AI, no MCP tool and no /mcp rule', () => {
  // Given answers for a desktop stack's backend whose user said no to MCP
  const steps = pack.create.steps({ name: 'my-shop', database: 'sqlite', group: 'dev.skrymer', localApi: { ...LOCAL_API, mcp: false } })

  // When the wizard plans it, writing and editing the build, application.properties and the guards
  const files = planned(steps, { 'build.gradle.kts': SQLITE_BUILD, 'src/main/resources/application.properties': 'spring.application.name=shop\n' })
  const main = 'src/main/kotlin/dev/skrymer/myshop'

  // Then neither the build nor the properties name Spring AI, and the guards have no MCP rule
  assert.doesNotMatch(files['build.gradle.kts'], /spring-ai|springframework\.ai/)
  assert.doesNotMatch(files['src/main/resources/application.properties'], /spring\.ai\.|mcp/i)
  assert.doesNotMatch(files[`${main}/localapi/LocalApiSecurity.kt`], /mcp/i)
  // And nothing about MCP is written: no tool, no transport, no MCP client or test
  assert.deepEqual(Object.keys(files).filter((path) => /Mcp|GreetingTools/.test(path)), [])
  assert.deepEqual(Object.values(files).filter((text) => /io\.modelcontextprotocol|org\.springframework\.ai/.test(text)), [])
  // And the example's REST endpoint, its service and pure domain stay, tested
  for (const file of ['greeting/domain/Greeting.kt', 'greeting/service/Greetings.kt', 'greeting/api/GreetingController.kt']) assert.ok(files[`${main}/${file}`], file)
  assert.ok(files['src/test/kotlin/dev/skrymer/myshop/greeting/api/GreetingControllerTest.kt'])
})

test('a backend asking for no local API serves no MCP, and starts from the example\'s REST endpoint', () => {
  // Given a backend on SQLite with no local API, as any stack but the desktop's builds it
  const steps = pack.create.steps({ name: 'shop', database: 'sqlite', group: 'dev.skrymer' })

  // When the wizard plans it, and edits its build and application.properties
  const build = steps.filter((step) => step.edit === 'build.gradle.kts').reduce((text, step) => step.change(text), SQLITE_BUILD)
  const properties = steps.filter((step) => step.edit === 'src/main/resources/application.properties').reduce((text, step) => step.change(text), 'spring.application.name=shop\n')

  // Then Spring AI is not added, and nothing about MCP is written
  assert.doesNotMatch(build, /spring-ai/)
  assert.doesNotMatch(properties, /spring\.ai\./)
  assert.deepEqual(steps.filter((step) => /Mcp|GreetingTools/.test(step.write ?? '')), [])
  // And the example's REST endpoint, its service and pure domain are written, tested, so the OpenAPI document and a frontend's client start with an operation
  const main = 'src/main/kotlin/dev/skrymer/shop/greeting'
  const tests = 'src/test/kotlin/dev/skrymer/shop/greeting'
  assert.deepEqual(steps.filter((step) => /greeting/.test(step.write ?? '')).map((step) => step.write).sort(), [`${main}/api/GreetingController.kt`, `${main}/domain/Greeting.kt`, `${main}/service/Greetings.kt`, `${tests}/api/GreetingControllerTest.kt`, `${tests}/domain/GreetingTest.kt`])
})

for (const [database, localApi] of [['postgres'], ['mongodb'], ['sqlite'], ['sqlite', LOCAL_API], ['embedded-postgres', LOCAL_API]]) {
  test(`the example endpoint's test boots the app as its other tests do on ${database}${localApi ? ', through the local API' : ''}`, () => {
    // Given answers for a backend on the database, a desktop stack's with its local API
    const steps = pack.create.steps({ name: 'shop', database, group: 'dev.skrymer', localApi })

    // When the wizard plans the endpoint's test
    const test = steps.find((step) => step.write === 'src/test/kotlin/dev/skrymer/shop/greeting/api/GreetingControllerTest.kt')?.content()

    // Then it sits in the example's api package and asks the endpoint for a named greeting and for the world's
    assert.ok(test, steps.map(({ write }) => write).filter(Boolean).join('\n'))
    assert.match(test, /^package dev\.skrymer\.shop\.greeting\.api\n/)
    assert.match(test, /\.uri\("\/api\/greetings"\)\.param\("name", "Ada"\)/)
    assert.match(test, /\{"message":"Hello, world!"\}/)
    // And it starts the context the OpenAPI document's test starts, by the same annotations, so the two share it
    const annotations = (text) => text.match(/^@[^]*?(?=^class )/m)[0].split('\n').filter((line) => line.startsWith('@') && !line.startsWith('@EnabledIf'))
    const document = steps.find((step) => step.write?.endsWith('/OpenApiDocumentTest.kt')).content()
    assert.deepEqual(annotations(test), annotations(document))
    // And a container's configuration is imported from the app's package, and only a local API's caller goes through localCaller
    assert.equal(/^import dev\.skrymer\.shop\.TestcontainersConfiguration$/m.test(test), !localApi && !['sqlite', 'embedded-postgres'].includes(database))
    assert.equal(/^import dev\.skrymer\.shop\.localapi\.localCaller$/m.test(test), Boolean(localApi))
    assert.equal((test.match(/\.with\(localCaller\(\)\)/g) ?? []).length, localApi ? 2 : 0)
    // And no line passes detekt's 120
    assert.deepEqual(test.split('\n').filter((line) => line.length > 120), [])
  })
}

test('a local API on a database in a container is refused, since a desktop app runs its database itself', () => {
  // Given answers for a backend on PostgreSQL's service asking for a local API

  // When the wizard plans it
  const plan = () => pack.create.steps({ name: 'shop', database: 'postgres', group: 'dev.skrymer', localApi: LOCAL_API })

  // Then it refuses, naming the database
  assert.throws(plan, /a local API is a desktop app's, on a database it runs itself, not postgres/)
})

test('a desktop backend on an embedded PostgreSQL runs it from the pinned binaries, upgrades a cluster from the previous major, and backs it up through pg_dump, with no container', () => {
  // Given answers for a desktop backend called my-shop in dev.skrymer on an embedded PostgreSQL
  const steps = pack.create.steps({ name: 'my-shop', database: 'embedded-postgres', group: 'dev.skrymer', localApi: LOCAL_API })

  // When the wizard plans it
  const query = new URL(steps[0].run.at(-1)).searchParams
  const files = planned(steps, { 'build.gradle.kts': EMBEDDED_POSTGRES_BUILD, 'src/main/resources/application.properties': 'spring.application.name=my-shop\n', '.gitignore': '' })
  const source = (dir, file) => `src/${dir}/kotlin/dev/skrymer/myshop/${file}`

  // Then Initializr adds PostgreSQL's driver and nothing that runs a container
  assert.deepEqual(query.get('dependencies').split(','), [...INITIALIZR_DEPENDENCIES.filter((id) => !['docker-compose', 'testcontainers'].includes(id)), 'postgresql', 'security'])
  // And the server's Kotlin and its tests are in the app's database package, started and stopped by hooks Spring Boot runs for every context
  for (const file of ['EmbeddedPostgres.kt', 'ClusterUpgrade.kt', 'AppDatabase.kt', 'Clusters.kt', 'EmbeddedPostgresEnvironment.kt', 'EmbeddedPostgresContext.kt']) assert.match(files[source('main', `database/${file}`)], /^package dev\.skrymer\.myshop\.database\n/, file)
  for (const file of ['EmbeddedPostgresTest.kt', 'ClusterUpgradeTest.kt', 'AppDatabaseTest.kt', 'ClustersTest.kt', 'EmbeddedPostgresContextTest.kt']) assert.ok(files[source('test', `database/${file}`)], file)
  assert.equal(files['src/main/resources/META-INF/spring.factories'], 'org.springframework.boot.EnvironmentPostProcessor=dev.skrymer.myshop.database.EmbeddedPostgresEnvironment\norg.springframework.context.ApplicationContextInitializer=dev.skrymer.myshop.database.EmbeddedPostgresContext\n')
  assert.match(files['src/test/resources/test-data.properties'], /^app\.data-dir=build\/test-data\/default$/m)
  assert.match(files['.gitignore'], /^\/data\/$/m)
  // And the build downloads the pinned binaries, checked against their SHA-256, generates jOOQ's classes on a cluster of them, and runs bootRun and the tests on them
  const build = files['build.gradle.kts']
  assert.match(build, /url = "https:\/\/github\.com\/theseus-rs\/postgresql-binaries\/releases\/download\/18\.7\.0\/postgresql-18\.7\.0-x86_64-unknown-linux-gnu\.tar\.gz"/)
  assert.match(build, /sha256 = "[0-9a-f]{64}"/)
  assert.match(build, /basePackageName\.set\("dev\.skrymer\.myshop\.jooq"\)/)
  assert.match(build, /withoutContainer \{/)
  assert.doesNotMatch(build, /withContainer|testcontainers|\{\{/)
  assert.equal(build.match(/environment\("APP_POSTGRES_BINARIES"/g).length, 2)
  // And the tests have the major the app shipped before, an older one, checked too, to upgrade a cluster from
  assert.match(build, /url = "https:\/\/github\.com\/theseus-rs\/postgresql-binaries\/releases\/download\/17\.12\.0\/postgresql-17\.12\.0-x86_64-unknown-linux-gnu\.tar\.gz"/)
  assert.equal(build.match(/sha256 = "[0-9a-f]{64}"/g).length, 2)
  assert.match(build, /dependsOn\(postgresqlBinaries, previousPostgresqlBinaries\)\n\tenvironment\("APP_POSTGRES_BINARIES", [^\n]+\n\tenvironment\("APP_POSTGRES_PREVIOUS_BINARIES"/)
  // And backup and restore through pg_dump and pg_restore, with their test, and none of SQLite's
  const backup = Object.keys(files).filter((file) => /\/backup\//.test(file)).map((file) => file.split('/').at(-1)).sort()
  assert.deepEqual(backup, ['ArchiveChecks.kt', 'BackupController.kt', 'BackupProperties.kt', 'Backups.kt', 'DataRestored.kt', 'PostgresBackupRestoreTest.kt', 'PostgresBackups.kt', 'StagedMigration.kt'])
  assert.match(files['src/test/resources/backup-test/migration/V9999__backup_test.sql'], /CREATE TABLE backup_test/)
  assert.doesNotMatch(build, /implementation\("org\.xerial:sqlite-jdbc"\)/)
  // And the pool may be suspended while a restore swaps the database in, the key forgetting itself after, only the shell reaching them
  assert.match(files['src/main/resources/application.properties'], /^spring\.datasource\.hikari\.allow-pool-suspension=true$/m)
  assert.match(files[source('main', 'localapi/ApiKeys.kt')], /@EventListener\(DataRestored::class\)/)
  assert.match(files[source('main', 'localapi/LocalApiSecurity.kt')], /authorize\("\/api\/backup\/\*\*", hasAuthority\(Caller\.SHELL\.name\)\)/)
  assert.doesNotMatch(Object.values(files).join('\n'), /<\/?backup>/)
})

test('the upgrade\'s tests start from the major just before the pinned one, which is what the app shipped before', () => {
  // Given the pinned PostgreSQL and the previous one the upgrade's tests make a cluster with
  const major = ({ version }) => Number(version.split('.')[0])

  // When their majors are compared, and the previous one's asset read
  const [pinned, previous] = [POSTGRESQL_BINARIES, PREVIOUS_POSTGRESQL_BINARIES].map(major)

  // Then the previous is one major older, for the same machine as the pinned one, with a SHA-256
  assert.equal(previous, pinned - 1)
  assert.equal(PREVIOUS_POSTGRESQL_BINARIES.asset, POSTGRESQL_BINARIES.asset.replace(POSTGRESQL_BINARIES.version, PREVIOUS_POSTGRESQL_BINARIES.version))
  assert.match(PREVIOUS_POSTGRESQL_BINARIES.sha256, /^[0-9a-f]{64}$/)
})

test('a desktop backend on SQLite keeps backup and restore, with the local API\'s parts for them', () => {
  // Given answers for a desktop backend on SQLite
  const steps = pack.create.steps({ name: 'shop', database: 'sqlite', group: 'dev.skrymer', localApi: LOCAL_API })

  // When the wizard plans it
  const files = planned(steps, { 'build.gradle.kts': SQLITE_BUILD, 'src/main/resources/application.properties': 'spring.application.name=shop\n', '.gitignore': '' })
  const source = (file) => `src/main/kotlin/dev/skrymer/shop/${file}`

  // Then backup's Kotlin is there, the key forgets itself on a restore, and only the shell reaches backup and restore, with no part markers left
  assert.ok(files[source('backup/Backups.kt')])
  assert.match(files[source('localapi/ApiKeys.kt')], /^import dev\.skrymer\.shop\.backup\.DataRestored$/m)
  assert.match(files[source('localapi/ApiKeys.kt')], /@EventListener\(DataRestored::class\)/)
  assert.match(files[source('localapi/LocalApiSecurity.kt')], /authorize\("\/api\/backup\/\*\*", hasAuthority\(Caller\.SHELL\.name\)\)/)
  assert.doesNotMatch(Object.values(files).join('\n'), /<\/?backup>/)
})

test('the local API\'s Kotlin, the backup\'s, the MCP example\'s and the embedded PostgreSQL\'s keep to detekt\'s line length, since the commit hook runs detekt on it', () => {
  // Given each local API template
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'local-api')
  const files = ['LocalApiSecurity.kt', 'LocalRequestFilter.kt', 'LocalCredentials.kt', 'Caller.kt', 'ApiKeys.kt', 'ApiKeyController.kt', 'LocalApiProperties.kt', 'LocalApiSecurityTest.kt', 'LocalApiEnvironmentTest.kt', 'LocalCaller.kt', 'LocalMcpClient.kt', 'McpEndpointGuardsTest.kt', 'McpSessionsTest.kt', 'OpenSessionsTest.kt', 'McpTransport.kt']
    .map((file) => join(dir, file))
    // Every backup template, either database's, so a new one is never missed.
    .concat(readdirSync(join(dir, '..', 'backup')).filter((file) => file.endsWith('.kt')).map((file) => join(dir, '..', 'backup', file)))
    .concat(['Greeting.kt', 'Greetings.kt', 'GreetingController.kt', 'GreetingTools.kt', 'GreetingTest.kt', 'GreetingControllerTest.kt', 'GreetingToolsTest.kt'].map((file) => join(dir, '..', 'greeting', file)))
    // Every embedded PostgreSQL template the wizard writes, so a new one is never missed.
    .concat(readdirSync(join(dir, '..', 'embedded-postgres')).filter((file) => file.endsWith('.kt')).map((file) => join(dir, '..', 'embedded-postgres', file)))
    .concat([join(dir, '..', 'openapi', 'OpenApiDocumentTest.kt')])

  // When its lines are measured, its package placeholder filled
  const long = files.flatMap((file) => readFileSync(file, 'utf8').replaceAll('{{package}}', 'dev.skrymer.shop').split('\n').filter((line) => line.length > 120).map((line) => `${file}: ${line}`))

  // Then none is longer than 120
  assert.deepEqual(long, [])
})

/** A root's build once the wizard has described its REST API in a committed OpenAPI document. */
const DOCUMENTED_BUILD = () => planned(pack.create.steps({ name: 'shop', database: 'postgres', group: 'com.example' }), { 'build.gradle.kts': INITIALIZR_BUILD })['build.gradle.kts']

test('the pack says where a root commits its OpenAPI document and what regenerates it, for the frontend that generates its client from it', () => {
  // Given the pack's fragment
  // When its OpenAPI entry is read
  const { openapi } = pack

  // Then it names the document in the root and the Gradle run that writes it
  assert.deepEqual(openapi, { document: 'openapi.json', regenerate: ['./gradlew', 'test'] })
})

test('the wizard describes the REST API in openapi.json: springdoc on the tests\' classpath alone, and every test run writing the document', () => {
  // Given answers for a backend on PostgreSQL
  // When the wizard plans it on Initializr's build
  const build = DOCUMENTED_BUILD()

  // Then springdoc-openapi's API starter, without its UI, is a test dependency at the pinned version, so the app's jar and a desktop bundle ship none of it
  assert.match(build, /\ttestImplementation\("org\.springdoc:springdoc-openapi-starter-webmvc-api:3\.3\.0"\)\n/)
  assert.doesNotMatch(build, /\timplementation\("org\.springdoc/)
  // And no dependency is excluded, nor springdoc turned on, as the app has none to clash with or turn off
  assert.doesNotMatch(build, /exclude\(|springdoc\.api-docs\.enabled/)
  // And the test task names the committed file to every run by a path relative to the project, which is the tests' working folder, and declares it as its output, so a hand edit or a deletion reruns it and the build cache stays relocatable
  assert.match(build, /tasks\.test \{\n\tsystemProperty\("openapi\.document", "openapi\.json"\)\n\toutputs\.file\("openapi\.json"\)\n\}/)
  assert.doesNotMatch(build, /absolutePath\)\n\toutputs/)
})

for (const [database, localApi] of [['postgres'], ['mysql'], ['sqlite', LOCAL_API], ['embedded-postgres', LOCAL_API]]) {
  test(`the wizard writes the test that writes the OpenAPI document, booting the app as its tests do on ${database}`, () => {
    // Given answers for a backend on the database, a desktop stack's with its local API
    const steps = pack.create.steps({ name: 'shop', database, group: 'dev.skrymer', localApi })

    // When the wizard plans it
    const test = steps.find((step) => step.write === 'src/test/kotlin/dev/skrymer/shop/OpenApiDocumentTest.kt')?.content()

    // Then the test sits in the app's package, runs only when the build names the file, and asks springdoc for the document
    assert.ok(test, steps.map(({ write }) => write).filter(Boolean).join('\n'))
    assert.match(test, /^package dev\.skrymer\.shop\n/)
    assert.match(test, /@EnabledIfSystemProperty\(named = "openapi\.document", matches = "\.\+"\)/)
    assert.match(test, /\.uri\("\/v3\/api-docs"\)/)
    // And it starts the context the app's other tests start, by their annotations: Initializr's context test's, MockMvc built on that context, or a desktop backend's MockMvc tests'
    const annotations = test.match(/^@[^]*?(?=^class )/m)[0].split('\n').filter((line) => line.startsWith('@') && !line.startsWith('@EnabledIf'))
    assert.deepEqual(annotations, localApi ? ['@SpringBootTest', '@AutoConfigureMockMvc'] : [...(['postgres', 'mysql'].includes(database) ? ['@Import(TestcontainersConfiguration::class)'] : []), '@SpringBootTest'])
    assert.equal(/MockMvcTester\.from\(context\)/.test(test), !localApi)
    // And it sorts the tags, the document's and each operation's, whose order is the order springdoc found the controllers in, and no other list, as the order of the others carries meaning
    assert.match(test, /sortedBy \{ it\["name"\] as String \}/)
    assert.match(test, /operation \+ \("tags" to it\.sorted\(\)\)/)
    // And it reads the response's bytes, which are UTF-8 as JSON is, never decoded as the response's default ISO-8859-1
    assert.match(test, /readValue<Map<String, Any\?>>\(result\.response\.contentAsByteArray\)/)
    assert.doesNotMatch(test, /contentAsString/)
    // And it writes the document sorted, its exact decimals kept, with no server URL, so the file changes only with the API
    assert.match(test, /SerializationFeature\.ORDER_MAP_ENTRIES_BY_KEYS/)
    assert.match(test, /DeserializationFeature\.USE_BIG_DECIMAL_FOR_FLOATS/)
    assert.match(test, /- "servers"/)
    // And a database in a container is the test one, and a desktop backend's request passes its guards as the UI's does
    assert.equal(/^@Import\(TestcontainersConfiguration::class\)$/m.test(test), !localApi)
    assert.equal(/\.with\(localCaller\(\)\)/.test(test), Boolean(localApi))
    assert.equal(/^import dev\.skrymer\.shop\.localapi\.localCaller$/m.test(test), Boolean(localApi))
    // And no placeholder is left
    assert.doesNotMatch(test, /\{\{/)
  })
}

test('the document says its responses are JSON, and nothing turns off a springdoc the running app hasn\'t got', () => {
  // Given answers for a backend on PostgreSQL
  // When the wizard edits application.properties
  const edited = planned(pack.create.steps({ name: 'shop', database: 'postgres', group: 'com.example' }), { 'src/main/resources/application.properties': 'spring.application.name=shop\n' })['src/main/resources/application.properties']

  // Then springdoc's default media type is JSON rather than */*, and its endpoint is left as the tests' classpath has it
  assert.match(edited, /^springdoc\.default-produces-media-type=application\/json$/m)
  assert.doesNotMatch(edited, /springdoc\.api-docs\.enabled/)
})

test('the wizard writes the OpenAPI document once the workflow is set up, so the first commit holds it', () => {
  // Given answers for a backend on PostgreSQL
  const answers = { name: 'shop', database: 'postgres', group: 'com.acme' }

  // When the wizard plans its build and its steps once setup has applied
  const built = pack.create.steps(answers).map((step) => step.run?.join(' '))
  const settled = pack.create.settled(answers)

  // Then the document's test runs alone after setup, which writes the monitoring defaults the app's context loads, and not while it is built
  assert.deepEqual(settled.map((step) => step.run), [['./gradlew', '--quiet', 'test', '--tests', '*.OpenApiDocumentTest']])
  assert.ok(!built.includes('./gradlew --quiet test --tests *.OpenApiDocumentTest'), built.join('\n'))
})

test('the check regenerates the OpenAPI document with the build itself, after jOOQ, in a root that documents its API', () => {
  // Given a root whose build writes the document and generates jOOQ, and one whose build does neither
  const documented = rootWith({ 'build.gradle.kts': DOCUMENTED_BUILD() })
  const plain = rootWith({ 'build.gradle.kts': INITIALIZR_BUILD })

  // When each root's check is read
  const [checked, building] = [pack.check(documented, CHECKED), pack.check(plain, CHECKED)]

  // Then the documented root regenerates jOOQ, then builds, its tests writing the document the step compares, in two Gradle runs; the other only builds
  assert.equal(checked.length, 2)
  assert.match(checked[0][2], /generateJooqClasses/)
  assert.deepEqual(checked[1].slice(0, 2), ['sh', '-c'])
  assert.match(checked[1][2], /\.\/gradlew build; built=\$\?/)
  assert.equal(checked[1][3], 'openapi.json')
  assert.deepEqual(building, [['./gradlew', 'build']])
})

/**
 * Runs the check's OpenAPI step in a root holding [document] as openapi.json (none when null), with a
 * gradlew standing in for Gradle whose build, running the tests, writes [regenerated] there (or removes it when null),
 * or fails when [failing], having written [regenerated] when given; committed first as [committed]
 * when given. [env] adds to its environment.
 */
function regenerateDocument({ document, regenerated, committed, failing = false, env = {} }) {
  // A failing build may have written the document first, when [regenerated] is given with it.
  const dir = mkdtempSync(join(tmpdir(), 'openapi-drift-'))
  const write = (text) => (text === null ? rmSync(join(dir, 'openapi.json'), { force: true }) : writeFileSync(join(dir, 'openapi.json'), text))
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' })
  git('init', '--quiet')
  if (committed !== undefined) {
    write(committed)
    git('add', '--all')
    git('commit', '--quiet', '--message', 'document')
  }
  write(document)
  const writes = regenerated === null ? 'rm -f openapi.json' : regenerated === undefined ? 'true' : `printf '%s' '${regenerated}' > openapi.json`
  const run = failing ? `${writes}; echo "the build failed" >&2; exit 5` : regenerated === null ? 'rm -f openapi.json' : `printf '%s' '${regenerated}' > openapi.json`
  writeFileSync(join(dir, 'gradlew'), `#!/bin/sh\n[ "$1" = build ] || exit 9\n${run}\n`)
  chmodSync(join(dir, 'gradlew'), 0o755)
  const step = pack.check(rootWith({ 'build.gradle.kts': DOCUMENTED_BUILD() }), CHECKED).find((command) => command.at(-1) === 'openapi.json')
  const scratch = mkdtempSync(join(tmpdir(), 'openapi-drift-tmp-'))
  const base = { ...process.env, TMPDIR: scratch }
  delete base.SKRYMER_AI_SIGN_OFF
  const [command, ...args] = step
  const result = spawnSync(command, args, { cwd: dir, encoding: 'utf8', env: { ...base, ...env } })
  const left = readdirSync(scratch)
  const after = existsSync(join(dir, 'openapi.json')) ? readFileSync(join(dir, 'openapi.json'), 'utf8') : null
  rmSync(dir, { recursive: true, force: true })
  rmSync(scratch, { recursive: true, force: true })
  return { ...result, left, after }
}

const NOTES = '{"paths":{"/api/notes":{}}}'
const NOTES_AND_TAGS = '{"paths":{"/api/notes":{},"/api/tags":{}}}'

test('the check\'s OpenAPI step passes when the committed document is what the controllers describe', () => {
  // Given a committed document the test run writes again unchanged
  // When the check's OpenAPI step runs, as the sign-off runs it too
  const local = regenerateDocument({ committed: NOTES, document: NOTES, regenerated: NOTES })
  const signOff = regenerateDocument({ committed: NOTES, document: NOTES, regenerated: NOTES, env: { SKRYMER_AI_SIGN_OFF: '1' } })

  // Then both pass quietly, leaving no snapshot behind
  for (const result of [local, signOff]) {
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr, '')
    assert.deepEqual(result.left, [])
  }
})

test('the check\'s OpenAPI step fails when a controller changed and the document wasn\'t regenerated, and leaves it regenerated', () => {
  // Given a committed document, and a controller since given an endpoint it doesn't describe
  // When the check's OpenAPI step runs
  const result = regenerateDocument({ committed: NOTES, document: NOTES, regenerated: NOTES_AND_TAGS })

  // Then it fails, naming the file and the run that regenerated it, which is left to commit
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /openapi\.json is not what the controllers describe: \.\/gradlew build has regenerated it, so commit what changed there\./)
  assert.equal(result.after, NOTES_AND_TAGS)
  assert.deepEqual(result.left, [])
})

test('the check\'s OpenAPI step fails when a root that documents its API has no document yet, and when it vanishes, naming it', () => {
  // Given no document, which the test run then writes, and a document the test run no longer writes
  // When the check's OpenAPI step runs on each
  const appeared = regenerateDocument({ document: null, regenerated: NOTES })
  const vanished = regenerateDocument({ committed: NOTES, document: NOTES, regenerated: null })

  // Then each fails as drift, and neither leaves a snapshot behind
  assert.equal(appeared.status, 1, appeared.stderr)
  assert.equal(vanished.status, 1, vanished.stderr)
  // And each names the document, new or deleted
  assert.match(appeared.stderr, /new: openapi\.json/)
  assert.match(vanished.stderr, /deleted: openapi\.json/)
  assert.deepEqual([...appeared.left, ...vanished.left], [])
})

test('the check\'s OpenAPI step warns about a regenerated document not yet committed, and the sign-off fails on it', () => {
  // Given a document regenerated since the commit and left uncommitted, which the test run writes again
  const pending = { committed: NOTES, document: NOTES_AND_TAGS, regenerated: NOTES_AND_TAGS }

  // When the check's OpenAPI step runs locally, then as the sign-off runs it
  const local = regenerateDocument(pending)
  const signOff = regenerateDocument({ ...pending, env: { SKRYMER_AI_SIGN_OFF: '1' } })

  // Then locally it passes with a warning naming the file, and the sign-off fails, saying to commit it
  assert.equal(local.status, 0, local.stderr)
  assert.match(local.stderr, /warning: [^\n]*OpenAPI document[^\n]*must be committed[^\n]*\n[^\n]*openapi\.json/)
  assert.equal(signOff.status, 1, signOff.stderr)
  assert.match(signOff.stderr, /sign-off[^\n]*commit/)
})

test('the check\'s OpenAPI step in the sign-off fails on a document never committed', () => {
  // Given a document the test run writes but no commit holds
  // When the check's OpenAPI step runs as the sign-off runs it
  const result = regenerateDocument({ committed: null, document: NOTES, regenerated: NOTES, env: { SKRYMER_AI_SIGN_OFF: '1' } })

  // Then it fails, naming the untracked file
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /\?\? openapi\.json/)
})

test('the check\'s OpenAPI step whose build fails after the tests rewrote the document still names the drift, failing with the build\'s status', () => {
  // Given a controller change whose test run rewrites the document, then a later task, such as detekt, failing the build
  // When the check's OpenAPI step runs
  const result = regenerateDocument({ committed: NOTES, document: NOTES, regenerated: NOTES_AND_TAGS, failing: true })

  // Then it fails with the build's status and error, and says the document changed, so the next run's pass on it is no surprise
  assert.equal(result.status, 5, result.stderr)
  assert.match(result.stderr, /the build failed/)
  assert.match(result.stderr, /openapi\.json changed while \.\/gradlew build failed/)
  // And it lists the document as differing from HEAD, without telling the user to commit it now
  assert.match(result.stderr, /differs from HEAD[^\n]*:\n M openapi\.json/)
  assert.doesNotMatch(result.stderr, /warning|must be committed/)
})

test('the check\'s OpenAPI step fails with Gradle\'s own status when the tests fail, and calls it no drift', () => {
  // Given a test run that fails
  // When the check's OpenAPI step runs
  const result = regenerateDocument({ committed: NOTES, document: NOTES, failing: true })

  // Then it fails with Gradle's status and output, not the drift message, and leaves no snapshot behind
  assert.equal(result.status, 5)
  assert.match(result.stderr, /the build failed/)
  assert.doesNotMatch(result.stderr, /commit/)
  assert.deepEqual(result.left, [])
})

/** setup's steps by hand for a root holding [files], each file's text as given. */
const handFor = (files) => {
  const read = rootWith(files)
  return pack.container.hand({ project: Object.values(files).join('\n'), files: Object.keys(files), read, needs: [] })
}

const WEB_BUILD = 'plugins {\n\tid("org.springframework.boot") version "4.2.0"\n}\n\ndependencies {\n\timplementation("org.springframework.boot:spring-boot-starter-webmvc")\n}\n'
const CONTROLLER = 'package acme.notes\n\n@RestController\nclass NoteController\n'

/** WEB_BUILD on Spring Boot [version]. */
const bootBuild = (version) => WEB_BUILD.replace('version "4.2.0"', `version "${version}"`)

test('setup names what a Spring REST backend lacks to write its OpenAPI document, springdoc at the line its Spring Boot takes, and installs nothing', () => {
  // Given REST roots on Spring Boot 4, on Spring Boot 3, on a version its build doesn't say, one with springdoc already, and one with springdoc and the property but no test writing the document
  const roots = {
    boot4: { 'build.gradle.kts': WEB_BUILD },
    boot3: { 'build.gradle.kts': bootBuild('3.5.13') },
    unknown: { 'build.gradle.kts': WEB_BUILD.replace('id("org.springframework.boot") version "4.2.0"', 'alias(libs.plugins.spring.boot)') },
    springdoc: { 'build.gradle.kts': WEB_BUILD.replace('dependencies {\n', 'dependencies {\n\timplementation("org.springdoc:springdoc-openapi-starter-webmvc-ui:3.3.0")\n') },
    untested: { 'build.gradle.kts': DOCUMENTED_BUILD() },
  }

  // When setup asks what is left by hand in each
  const steps = Object.fromEntries(Object.entries(roots).map(([key, files]) => [key, handFor({ ...files, 'src/main/kotlin/acme/notes/NoteController.kt': CONTROLLER }).filter(({ todo }) => /OpenAPI/.test(todo))]))

  // Then each gets one step in its build file, pointing to the reference, and none suggests excluding a dependency
  for (const each of Object.values(steps)) {
    assert.deepEqual(each.map(({ path }) => path), ['build.gradle.kts'])
    assert.match(each[0].todo, /skills\/backend-dev\/references\/openapi\.md/)
    assert.doesNotMatch(each[0].todo, /exclu/)
  }
  // And springdoc is named as a test dependency where it is missing: 3.x on Boot 4, 2.8 on Boot 3 with its Boot 3 imports, both where the build doesn't say
  assert.match(steps.boot4[0].todo, /testImplementation\("org\.springdoc:springdoc-openapi-starter-webmvc-api:3\.3\.0"\)/)
  assert.doesNotMatch(steps.boot4[0].todo, /2\.8\./)
  assert.match(steps.boot3[0].todo, /testImplementation\("org\.springdoc:springdoc-openapi-starter-webmvc-api:2\.8\.17"\)/)
  assert.doesNotMatch(steps.boot3[0].todo, /:3\.3\.0/)
  assert.match(steps.boot3[0].todo, /com\.fasterxml\.jackson/)
  assert.match(steps.unknown[0].todo, /for this Spring Boot version/)
  assert.match(steps.unknown[0].todo, /:3\.3\.0"\) on Spring Boot 4/)
  assert.match(steps.unknown[0].todo, /:2\.8\.17"\) on Spring Boot 3/)
  // And a build with springdoc is not told to add it, only what it lacks
  for (const key of ['springdoc', 'untested']) assert.doesNotMatch(steps[key][0].todo, /add springdoc|testImplementation/)
  assert.match(steps.springdoc[0].todo, /openapi\.document property/)
  assert.match(steps.springdoc[0].todo, /the test that writes the document/)
  assert.doesNotMatch(steps.untested[0].todo, /openapi\.document property/)
  assert.match(steps.untested[0].todo, /the test that writes the document/)
})

test('setup takes springdoc from the version catalog however the build spells its accessor', () => {
  // Given REST roots naming springdoc through the catalog, by a camelCase accessor, a dotted one, and a bundle
  const accessors = ['libs.springdocOpenapiStarterWebmvcApi', 'libs.springdoc.openapi.starter.webmvc.api', 'libs.bundles.springdoc']
  const builds = accessors.map((accessor) => WEB_BUILD.replace('dependencies {\n', `dependencies {\n\ttestImplementation(${accessor})\n`))

  // When setup asks what is left by hand in each
  const todos = builds.map((build) => handFor({ 'build.gradle.kts': build, 'src/main/kotlin/acme/notes/NoteController.kt': CONTROLLER }).find(({ todo }) => /OpenAPI/.test(todo)).todo)

  // Then none is told to add springdoc, only the property and the test it lacks
  for (const todo of todos) {
    assert.doesNotMatch(todo, /add springdoc|testImplementation\("org\.springdoc/)
    assert.match(todo, /openapi\.document property/)
  }
})

test('setup takes no springdoc plugin or version accessor for the starter', () => {
  // Given REST roots naming springdoc in the catalog only as a Gradle plugin or as a version
  const builds = ['alias(libs.plugins.springdocOpenapiGradlePlugin)', 'val springdoc = libs.versions.springdoc.get()'].map((line) => WEB_BUILD.replace('dependencies {\n', `${line}\ndependencies {\n`))

  // When setup asks what is left by hand in each
  const todos = builds.map((build) => handFor({ 'build.gradle.kts': build, 'src/main/kotlin/acme/notes/NoteController.kt': CONTROLLER }).find(({ todo }) => /OpenAPI/.test(todo)).todo)

  // Then each is still told to add the starter as a test dependency
  for (const todo of todos) assert.match(todo, /testImplementation\("org\.springdoc:springdoc-openapi-starter-webmvc-api:3\.3\.0"\)/)
})

test('setup names the missing document for a root that writes it, and nothing once it is committed or the root serves no REST API', () => {
  // Given a REST root whose build and test write the document but has none, the same root with it, a root on Spring MVC with no REST controller, and one whose subproject alone writes it
  const rest = { 'build.gradle.kts': DOCUMENTED_BUILD(), 'src/main/kotlin/acme/notes/NoteController.kt': CONTROLLER, 'src/test/kotlin/acme/OpenApiDocumentTest.kt': 'System.getProperty("openapi.document")' }
  const missing = handFor(rest)
  const committed = handFor({ ...rest, 'openapi.json': NOTES })
  const pages = handFor({ 'build.gradle.kts': WEB_BUILD, 'src/main/kotlin/acme/PageController.kt': 'package acme\n\n@Controller\nclass PageController\n' })
  const nested = handFor({ ...rest, 'build.gradle.kts': WEB_BUILD, 'app/build.gradle.kts': DOCUMENTED_BUILD() })
  const modules = handFor({ 'build.gradle.kts': WEB_BUILD, 'app/build.gradle.kts': WEB_BUILD, 'app/src/main/kotlin/acme/notes/NoteController.kt': CONTROLLER })

  // When setup asks what is left by hand
  const [first, second, third, fourth, fifth] = [missing, committed, pages, nested, modules].map((hand) => hand.filter(({ path, todo }) => path === 'openapi.json' || /OpenAPI/.test(todo)))

  // Then the root missing the document gets a step at the document, saying how it is written and to commit it; the committed one and the page app get none
  assert.equal(first.length, 1)
  assert.equal(first[0].path, 'openapi.json')
  assert.match(first[0].todo, /\.\/gradlew test/)
  assert.match(first[0].todo, /commit/)
  assert.deepEqual([second, third], [[], []])
  // And a subproject's build is not the root's, which the check and CI judge, so the root holding the controllers is told to describe its API, saying setup judges a single-module build
  assert.equal(fourth.length, 1)
  assert.equal(fourth[0].path, 'build.gradle.kts')
  assert.match(fourth[0].todo, /single-module/)
  // And controllers in a subproject alone are past what setup judges, as the check and CI regenerate the root's document only
  assert.deepEqual(fifth, [])
})

test('a REST root that commits its OpenAPI document and compares a test against it is told only the form differs, and how to convert', () => {
  // Given a REST root with springdoc whose contract test compares against the committed openapi.json and whose task updates it, and the same root with no document committed
  const springdoc = WEB_BUILD.replace('dependencies {\n', 'dependencies {\n\ttestImplementation("org.springdoc:springdoc-openapi-starter-webmvc-api:3.3.0")\n')
  const build = `${springdoc}\ntasks.register<Test>("updateOpenApi") {\n\tsystemProperty("openapi.update", "true")\n}\n`
  const root = {
    'build.gradle.kts': build,
    'src/main/kotlin/acme/notes/NoteController.kt': CONTROLLER,
    'src/test/kotlin/acme/OpenApiContractTest.kt': 'assertThat(served).isEqualTo(File("openapi.json").readText())\n',
  }

  // When setup asks what is left by hand in each
  const [compared, bare] = [{ ...root, 'openapi.json': NOTES }, root].map((files) => handFor(files).filter(({ path, todo }) => path === 'openapi.json' || /OpenAPI/.test(todo)))

  // Then the one committing the document gets one step at its build saying the document is there and only the form differs: the tests write it rather than compare against it
  assert.deepEqual(compared.map(({ path }) => path), ['build.gradle.kts'])
  const [step] = compared
  assert.match(step.todo, /openapi\.json is committed already/)
  assert.match(step.todo, /different form/)
  assert.match(step.todo, /write[^.]*rather than[^.]*compar/)
  assert.doesNotMatch(step.todo, /describe the REST API/)
  // And it names the steps for converting: what the build lacks, dropping the comparing test and the updating task, regenerating, and the reference with the block and the test
  assert.match(step.todo, /openapi\.document property/)
  assert.match(step.todo, /the test that writes the document/)
  assert.match(step.todo, /drop the test that compares against openapi\.json and any task that updates it/)
  assert.match(step.todo, /\.\/gradlew test and commit/)
  assert.match(step.todo, /skills\/backend-dev\/references\/openapi\.md/)
  // And the root with no document is still told to describe its API
  assert.equal(bare.length, 1)
  assert.match(bare[0].todo, /describe the REST API/)
})

test('a REST root on the workflow\'s own form with its document committed is not told the form differs when only springdoc goes unseen', () => {
  // Given a root whose build has the property and whose test writes the committed document, naming springdoc in a way setup doesn't read
  const workflow = {
    'build.gradle.kts': DOCUMENTED_BUILD().replace(/testImplementation\("org\.springdoc:[^"]*"\)/, 'testImplementation(libs.openapi.webmvc)'),
    'src/main/kotlin/acme/notes/NoteController.kt': CONTROLLER,
    'src/test/kotlin/acme/OpenApiDocumentTest.kt': 'File(System.getProperty("openapi.document")).writeText(text)\n',
    'openapi.json': NOTES,
  }

  // When setup asks what is left by hand
  const steps = handFor(workflow).filter(({ todo }) => /OpenAPI/.test(todo))

  // Then it is told only to add springdoc, never that the form differs or to drop a test
  assert.equal(steps.length, 1)
  assert.match(steps[0].todo, /add springdoc/)
  assert.doesNotMatch(steps[0].todo, /different form|drop the test/)
})

test('the wizard gives the Gradle daemon the metaspace a day of builds takes, as its default runs out after jOOQ\'s generation and the test runs', () => {
  // Given answers for a backend on PostgreSQL
  const steps = pack.create.steps({ name: 'shop', database: 'postgres', group: 'dev.skrymer' })

  // When the wizard plans it
  const properties = steps.find((step) => step.write === 'gradle.properties')?.content()

  // Then gradle.properties raises only the daemon's metaspace, keeping the default heap its settings would otherwise replace, and says why
  assert.ok(properties, steps.map(({ write }) => write).filter(Boolean).join('\n'))
  assert.match(properties, /^org\.gradle\.jvmargs=-Xmx512m -XX:MaxMetaspaceSize=1g -Dfile\.encoding=UTF-8$/m)
  assert.match(properties, /docs\.gradle\.org\/current\/userguide\/config_gradle\.html#sec:configuring_jvm_memory/)
})

test('the backup tests keep their rows in a table of their own name, so an app with a note table of its own still passes them', () => {
  // Given the backup tests the wizard writes, on SQLite and on PostgreSQL
  const dir = dirname(fileURLToPath(import.meta.url))
  const tests = ['BackupRestoreTest.kt', 'PostgresBackupRestoreTest.kt'].map((file) => readFileSync(join(dir, 'backup', file), 'utf8'))

  // When the tables their SQL and their jOOQ names name are read
  const tables = tests.flatMap((text) => [
    ...[...text.matchAll(/\b(?:FROM|INTO|UPDATE|JOIN|ON|TABLE(?:\s+IF(?:\s+NOT)?\s+EXISTS)?)\s+(\w+)/gi)].map((match) => match[1].toLowerCase()),
    ...[...text.matchAll(/\btable\(\s*name\("(\w+)"\)/g)].map((match) => match[1]),
  ])

  // Then none is note, the name the scaffold check's migration, as an app's, gives its own table, and the tests' is backup_test_note
  assert.ok(!tables.includes('note'), tables.join(' '))
  assert.ok(tables.includes('backup_test_note'), tables.join(' '))
})

/**
 * The SQL template tests may still write as strings: only what jOOQ's DSL can't express, each
 * statement by its text, whitespace collapsed. One ending in `…` names a script by how it starts.
 * Anything else a template test runs goes through the DSL.
 */
const SQL_THE_DSL_CANNOT_EXPRESS = [
  {
    why: "the compatibility test counts the rows of whatever tables the migrations made, which no class names, and edits Flyway's own history, in a root that may not have jOOQ",
    statements: ['SELECT count(*) FROM $name', 'DELETE FROM $history WHERE ${quote}script$quote = ?'],
  },
  {
    why: 'a backup test plants a function, trigger, event trigger or function-calling default, which the DSL has no statement for',
    statements: [
      'CREATE TRIGGER sneaky AFTER INSERT ON api_key BEGIN DELETE FROM api_key; END',
      "CREATE FUNCTION sneaky() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS 'BEGIN DELETE FROM api_key; RETURN NEW; END'",
      'CREATE TRIGGER sneaky_trigger AFTER INSERT ON backup_test_note FOR EACH ROW EXECUTE FUNCTION sneaky()',
      'DROP FUNCTION sneaky() CASCADE',
      "ALTER TABLE backup_test_note ADD COLUMN made_by TEXT DEFAULT pg_catalog.current_setting('application_name')",
      'CREATE FUNCTION note_count() RETURNS bigint LANGUAGE sql BEGIN ATOMIC SELECT 1; END',
      'CREATE OR REPLACE FUNCTION note_count() RETURNS bigint LANGUAGE sql BEGIN ATOMIC SELECT 2; END',
      'DROP FUNCTION IF EXISTS note_count()',
      "CREATE FUNCTION note_label() RETURNS text LANGUAGE plpgsql AS $$ BEGIN -- a comment the check must see RETURN 'a \\restrict b c'; END $$",
      "CREATE OR REPLACE FUNCTION note_label() RETURNS text LANGUAGE plpgsql AS $$ BEGIN RETURN 'a c'; END $$",
      'DROP FUNCTION IF EXISTS note_label()',
      "CREATE FUNCTION watch_ddl() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN END'",
      'CREATE EVENT TRIGGER watching ON ddl_command_start EXECUTE FUNCTION watch_ddl()',
      'DROP FUNCTION watch_ddl() CASCADE',
    ],
  },
  {
    why: "a SQLite pragma, a role, a table's owner or a database's or role's settings, which the DSL has no statement for",
    statements: [
      'PRAGMA page_size=8192',
      'PRAGMA $pragma',
      'ALTER DATABASE \\"${connection.catalog}\\" SET statement_timeout = 1',
      "ALTER DATABASE \\\"${connection.catalog}\\\" SET TimeZone = 'Pacific/Chatham'",
      'CREATE ROLE app_restore_0123456789ab',
      'ALTER TABLE held OWNER TO app_restore_0123456789ab',
      "ALTER DATABASE postgres SET statement_timeout = '5min'",
      "ALTER ROLE app IN DATABASE postgres SET lock_timeout = '30s'",
      'CREATE ROLE reporter',
      'CREATE DATABASE app_restore_0123456789ab TEMPLATE postgres; ALTER DATABASE postgres RENAME TO before_restore_20261213_100000_000000;',
    ],
  },
  {
    why: "a read of PostgreSQL's catalogs or settings, built on the server's own functions, which the DSL would only wrap as strings",
    statements: [
      "SELECT count(*) FROM pg_db_role_setting WHERE setdatabase = (SELECT oid FROM pg_database WHERE datname = current_database()) AND array_to_string(setconfig, ',') ~ 'statement_timeout|TimeZone'",
      "SELECT datname FROM pg_database WHERE starts_with(datname, 'app_restore_') UNION ALL SELECT rolname FROM pg_roles WHERE starts_with(rolname, 'app_restore_')",
      "SELECT rolname FROM pg_roles WHERE rolname = 'app_restore_0123456789ab'",
      "SELECT oid FROM pg_database WHERE datname = '${staged.name}'",
      "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database() UNION ALL SELECT tableowner FROM pg_tables WHERE tablename = 'swap_check'",
      'SELECT unnest(setconfig) FROM pg_db_role_setting WHERE setdatabase = (SELECT oid FROM pg_database WHERE datname = current_database())',
      "SELECT datname FROM pg_database WHERE starts_with(datname, 'app_restore_') OR NOT datallowconn AND datname <> 'template0' UNION ALL SELECT rolname FROM pg_roles WHERE starts_with(rolname, 'app_restore_')",
      "SELECT coalesce(r.rolname, ''), coalesce(d.datname, ''), s.setconfig::text FROM pg_db_role_setting s LEFT JOIN pg_roles r ON r.oid = s.setrole LEFT JOIN pg_database d ON d.oid = s.setdatabase ORDER BY 1, 2",
      "SELECT current_setting('$name')",
      "SELECT pg_encoding_to_char(encoding), datlocprovider, datlocale, current_setting('data_checksums') FROM pg_database WHERE datname = current_database()",
    ],
  },
  {
    why: "the cluster upgrade's subject: the previous major's cluster made by a server-side script, its rows read back as the server prints them, text for text, and a migration file that fails",
    statements: [
      'CREATE TABLE upgrade_check ( id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name TEXT NOT NULL, details JSONB NOT NULL, payload BYTEA NOT NULL, at TIMESTAMPTZ NOT NULL ); INSERT INTO upgrade_check …',
      'SELECT id, name, details, payload, at FROM upgrade_check ORDER BY id',
      'SELECT id, prefix, sha256, created_at FROM api_key ORDER BY id',
      'SELECT installed_rank, version, description, script, checksum, installed_on, success FROM flyway_schema_history ORDER BY installed_rank',
      'SELECT * FROM no_such_table;\\n',
    ],
  },
]

const ALLOWED_SQL = SQL_THE_DSL_CANNOT_EXPRESS.flatMap(({ statements }) => statements)

/** Whether the allow-list's [entry] names [statement]: exactly or, for an entry ending in `…`, by how it starts. */
const namesSql = (entry, statement) => (entry.endsWith('…') ? statement.startsWith(entry.slice(0, -1)) : statement === entry)

const allowedSql = (statement) => ALLOWED_SQL.some((entry) => namesSql(entry, statement))

/** How an SQL statement starts, by each statement's own grammar, so prose that starts with "delete" isn't one. */
const SQL_STATEMENT = new RegExp(
  '^(?:SELECT\\s+(?:.+\\bFROM\\b|[\\w.]*\\(|\\d|\\*)|INSERT\\s+INTO\\s|UPDATE\\s+\\S+\\s+SET\\s|DELETE\\s+FROM\\s|MERGE\\s+INTO\\s|WITH\\s+\\S+\\s+AS\\b' +
    '|TRUNCATE\\s+\\S|(?:CREATE|ALTER|DROP)\\s+(?:OR\\s+REPLACE\\s+|TEMP(?:ORARY)?\\s+|UNIQUE\\s+)?(?:TABLE|VIEW|INDEX|FUNCTION|PROCEDURE|TRIGGER|EVENT\\s+TRIGGER|ROLE|USER|DATABASE|SCHEMA|SEQUENCE|TYPE|EXTENSION)\\b' +
    '|GRANT\\s+\\w+\\s+ON\\b|REVOKE\\s|PRAGMA\\s)',
  'i',
)

/**
 * The SQL in the Kotlin [text]: each string literal, joined across `+` or a text block, whose
 * content, whitespace collapsed, starts with a statement, and each plain-SQL `table("…")` or
 * `field("…")`, which the DSL takes as SQL where `name("…")` names an object.
 */
const sqlIn = (text) => [
  ...[...text.matchAll(/"""([^]*?)"""|"((?:[^"\\\n]|\\.)*)"(?:\s*\+\s*"((?:[^"\\\n]|\\.)*)")*/g)]
    .map((match) => (match[1] ?? match[0].replace(/"\s*\+\s*"/g, '').slice(1, -1)).replace(/\s+/g, ' ').trim())
    .filter((content) => SQL_STATEMENT.test(content)),
  ...[...text.matchAll(/\b(?:table|field)\(\s*"[^"]*"/g)].map((match) => `plain SQL: ${match[0]}`),
]

test('the template tests run as strings only the SQL jOOQ\'s DSL can\'t express, every other table read or write through the DSL', () => {
  // Given every template test in the pack, found by its name, so a new one is checked too
  const tests = kotlinTemplates().filter((file) => file.endsWith('Test.kt'))

  // When the SQL each runs as a string is read
  const sql = tests.flatMap((file) => sqlIn(readFileSync(join(PACK_ROOT, file), 'utf8')).map((statement) => ({ file, statement })))

  // Then every statement is on the allow-list, and every allow-listed statement is still one a test runs
  assert.ok(tests.length > 10, tests.join(' '))
  assert.deepEqual(sql.filter(({ statement }) => !allowedSql(statement)), [])
  assert.deepEqual(ALLOWED_SQL.filter((entry) => !sql.some(({ statement }) => namesSql(entry, statement))), [])
})

test('the SQL check names a statement joined or in a text block, a TRUNCATE, an ALTER and a plain-SQL table, and not a keyword alone or prose', () => {
  // Given Kotlin with a joined select, a text-block insert, a truncate, an alter, a plain-SQL table, a privilege's keyword and prose
  const text = [
    'jdbc.sql("SELECT body FROM " + "backup_test_note").query()',
    'jdbc.sql("""\n    INSERT INTO api_key (id)\n    VALUES (1)\n""").update()',
    'jdbc.sql("TRUNCATE invoice").update()',
    'jdbc.sql("ALTER TABLE invoice ADD COLUMN paid BOOLEAN").update()',
    'dsl.selectFrom(DSL.table("invoice")).fetch()',
    'dsl.grant(DSL.privilege("select")).on(INVOICE)',
    'assertThat(detail).contains("delete it first")',
    'assertThat(detail).contains("Select a backup to restore")',
  ].join('\n')

  // When its SQL is read
  const sql = sqlIn(text)

  // Then the five statements are named, whitespace collapsed, and the keyword and the prose are not
  assert.deepEqual(sql, [
    'SELECT body FROM backup_test_note',
    'INSERT INTO api_key (id) VALUES (1)',
    'TRUNCATE invoice',
    'ALTER TABLE invoice ADD COLUMN paid BOOLEAN',
    'plain SQL: table("invoice"',
  ])
  // And an allow-listed statement passes, by its text or a script's start, and the same statement on another table doesn't
  assert.ok(allowedSql('DROP FUNCTION sneaky() CASCADE'))
  assert.ok(allowedSql('CREATE TABLE upgrade_check ( id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name TEXT NOT NULL, details JSONB NOT NULL, payload BYTEA NOT NULL, at TIMESTAMPTZ NOT NULL ); INSERT INTO upgrade_check (name) VALUES (1)'))
  assert.ok(!allowedSql('SELECT id, prefix, sha256, created_at FROM api_key'))
})

test('the backend-dev reference shows the OpenAPI build block, properties and test the wizard writes, word for word', () => {
  // Given the OpenAPI reference and what the wizard writes for an app in com.acme.shop on PostgreSQL
  const reference = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'skills/backend-dev/references/openapi.md'), 'utf8')
  const steps = pack.create.steps({ name: 'shop', database: 'postgres', group: 'com.acme' })
  const test = steps.find((step) => step.write?.endsWith('/OpenApiDocumentTest.kt')).content()

  // When its kotlin and properties fences are cut out
  const [build, kotlinTest] = [...reference.matchAll(/```kotlin\n([^]*?)```/g)].map((match) => match[1])
  const properties = reference.match(/```properties\n([^]*?)```/)?.[1]

  // Then they are the wizard's, so a project set up by hand gets what a new one has
  assert.equal(build, openApiBuild())
  assert.equal(properties, OPENAPI_PROPERTIES)
  assert.equal(kotlinTest, test)
})

test('the OpenAPI document\'s test keeps to detekt\'s line length, since the commit hook runs detekt on it', () => {
  // Given the test as the wizard writes it for each kind of backend
  const tests = [['postgres'], ['sqlite', LOCAL_API]].map(([database, localApi]) => pack.create.steps({ name: 'shop', database, group: 'dev.skrymer', localApi }).find((step) => step.write?.endsWith('/OpenApiDocumentTest.kt')).content())

  // When its lines are measured
  const long = tests.flatMap((text) => text.split('\n').filter((line) => line.length > 120))

  // Then none is longer than 120
  assert.deepEqual(long, [])
})

test('the eval\'s scaffold holds the OpenAPI build block, properties and test the wizard writes, its comments left out, so it measures the project the wizard makes', () => {
  // Given the regeneration eval's scaffold, and a rendering of Kotlin and properties with no comment or blank line
  const scaffold = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'evals/backend-dev-regenerates-the-openapi-document/scaffold.sh'), 'utf8')
  const code = (text) => text.replace(/\/\*\*[^]*?\*\/\n/g, '').split('\n').filter((line) => line.trim() && !/^\s*(?:\/\/|#)/.test(line)).join('\n')

  // When the wizard's parts are rendered for its app, com.initech's library on PostgreSQL
  const test = pack.create.steps({ name: 'library', database: 'postgres', group: 'com.initech' }).find((step) => step.write?.endsWith('/OpenApiDocumentTest.kt')).content()
  const block = openApiBuild().slice(openApiBuild().indexOf('}\n\n') + 3)

  // Then the scaffold holds the code of each, line for line
  assert.ok(code(scaffold).includes(code(test)), 'the scaffold\'s OpenApiDocumentTest.kt is not the wizard\'s')
  assert.ok(code(scaffold).includes(code(block)), 'the scaffold\'s build block is not the wizard\'s')
  assert.ok(code(scaffold).includes(code(OPENAPI_PROPERTIES)), 'the scaffold\'s properties are not the wizard\'s')
})

test('the check needs a Docker daemon only at a root whose build names Testcontainers', () => {
  // Given the fragment's docker check, and roots with Testcontainers in the build, in the version catalog, and nowhere
  const [docker] = imported.ready
  const reader = (files) => (path) => files[path] ?? null

  // When it is asked whether it applies at each
  const applies = [
    docker.when({ read: reader({ 'build.gradle.kts': 'testImplementation("org.testcontainers:postgresql")' }) }),
    docker.when({ read: reader({ 'build.gradle.kts': 'plugins {}', 'gradle/libs.versions.toml': 'testcontainers = "1.21.0"' }) }),
    docker.when({ read: reader({ 'build.gradle.kts': 'plugins {}' }) }),
  ]

  // Then it applies with Testcontainers alone, and pings the Docker host Testcontainers would use for the build step, needing no docker CLI
  assert.deepEqual(applies, [true, true, false])
  assert.deepEqual([docker.gate, docker.command, docker.args.map((arg) => arg.split('/').slice(-2).join('/'))], ['check', 'node', ['scripts/docker-ready.mjs']])
})

test('each block a kotlin-spring skill marks as copied is in its source skill, sentence for sentence', () => {
  // Given the pack's skills, whose copies of another skill's rules sit between <!-- copied from <plugin>:<skill> --> and <!-- end copied -->
  const plugins = join(dirname(fileURLToPath(import.meta.url)), '..')
  const body = (plugin, skill) => readFileSync(join(plugins, plugin, 'skills', skill, 'SKILL.md'), 'utf8')
  // A link's target differs from the copy's directory, its text does not; wrapping differs too.
  const flat = (text) => text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ')
  const skills = readdirSync(join(plugins, 'kotlin-spring', 'skills')).filter((skill) => existsSync(join(plugins, 'kotlin-spring', 'skills', skill, 'SKILL.md')))

  // When every sentence of every copied block is looked up in its source
  const copies = skills.flatMap((skill) => [...body('kotlin-spring', skill).matchAll(/<!-- copied from ([\w-]+):([\w-]+) -->\n([\s\S]*?)\n<!-- end copied -->/g)].map(([, plugin, source, block]) => ({ skill, plugin, source, block })))
  const problems = copies.flatMap(({ skill, plugin, source, block }) => {
    const original = flat(body(plugin, source))
    return flat(block)
      .split(/(?<=\.) /)
      .filter((sentence) => !original.includes(sentence.trim()))
      .map((sentence) => `${skill}: "${sentence.trim().slice(0, 80)}" is not in ${plugin}:${source}`)
  })

  // Then each is there word for word
  assert.ok(copies.length >= 6)
  assert.deepEqual(problems, [])
})
