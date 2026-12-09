import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pack from './skrymer-ai.pack.mjs'

const { targets, survivors } = pack.mutation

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

test('the pitest mutant count is every mutant in the report, detected or not', () => {
  // Given a report with a survivor and two detected mutants
  const xml = report(mutation({}), mutation({ detected: 'true', status: 'KILLED' }), mutation({ detected: 'true', status: 'TIMED_OUT' }))

  // When the mutants are counted
  const found = pack.mutation.mutants(xml)

  // Then all three count, and the enclosing <mutations> element doesn't
  assert.equal(found, 3)
})

test('each rule of each variant’s starter architecture test fails with a message naming its remedy', () => {
  for (const { name: variant, template } of pack.architectures) {
    // Given the variant's starter Konsist test
    const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), template), 'utf8')

    // When its rules and their messages are counted
    const rules = text.match(/@Test\b/g) ?? []
    const messages = [...text.matchAll(/\.assertFalse\(additionalMessage = ([A-Z_]+)\)/g)].map(([, name]) => name)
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

test('each dependency service declares its marker, pinned image, health check, volume and connection settings', () => {
  // Given the pack's dependency services
  const { dependencies } = pack.container

  // When each is read
  const names = dependencies.map(({ name }) => name)

  // Then the six services are there, each complete, its image pinned to a version and its data in a volume
  assert.deepEqual(names, ['postgres', 'mysql', 'mariadb', 'mongodb', 'kafka', 'redis'])
  for (const { name, marker, image, healthcheck, volume, connection, local } of dependencies) {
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
