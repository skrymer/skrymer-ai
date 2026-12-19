import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readEvents } from './events.mjs'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { isTestFile, weakenings } from './test-weakening.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'test-weakening.mjs')

/** A Vitest file whose one test, in a `cart` describe, has [body] as its statements. */
const vitest = (body, { name = 'adds the items', call = 'it', group = 'describe' } = {}) =>
  `import { describe, expect, it } from 'vitest'\n\n${group}('cart', () => {\n  ${call}('${name}', () => {\n    const cart = add([], 3)\n${body}\n  })\n})\n`

/** A Playwright file whose one test has [body] as its statements. */
const playwright = (body, { call = 'test', group = 'test.describe' } = {}) =>
  `import { expect, test } from '@playwright/test'\n\n${group}('checkout', () => {\n  ${call}('shows the total', async ({ page }) => {\n    await page.goto('/cart')\n${body}\n  })\n})\n`

/** A JUnit 5 file whose one test has [body] as its statements, with [annotations] above it and [classAnnotations] above its class. */
const junit = (body, { annotations = '', classAnnotations = '', name = 'adds the items' } = {}) =>
  `package acme\n\nimport org.junit.jupiter.api.Test\n\n${classAnnotations}class CartTest {\n    ${annotations}@Test\n    fun \`${name}\`() {\n        val cart = Cart().add(3)\n${body}\n    }\n}\n`

/** A kotest FunSpec whose one test has [body] as its statements, declared as [declare], inside [group] when given. */
const kotest = (body, { declare = 'test("adds the items")', group } = {}) => {
  const leaf = `${declare} {\n        val cart = Cart().add(3)\n${body}\n    }`
  return `package acme\n\nimport io.kotest.core.spec.style.FunSpec\n\nclass CartSpec : FunSpec({\n    ${group ? `${group} {\n    ${leaf}\n    }` : leaf}\n})\n`
}

const JS = 'web/src/cart.test.ts'
const E2E = 'e2e/checkout.spec.ts'
const KT = 'api/src/test/kotlin/acme/CartTest.kt'

/** The findings for one file at [path] going from [before] to [after], each as `line kind test: detail`. */
const found = (path, before, after) => weakenings([{ before: before === null ? null : { path, text: before }, after: after === null ? null : { path, text: after } }]).map(({ file, line, kind, test: name, detail }) => `${file}:${line} ${kind} ${name}: ${detail}`)

// ---- deleted, renamed, moved

test('a test the branch deleted is reported at its line on the base', () => {
  // Given a Vitest file whose second test the branch deletes
  const before = "import { expect, it } from 'vitest'\n\nit('starts empty', () => {\n  expect(total([])).toBe(0)\n})\n\nit('adds the items', () => {\n  expect(total([3])).toBe(3)\n})\n"
  const after = "import { expect, it } from 'vitest'\n\nit('starts empty', () => {\n  expect(total([])).toBe(0)\n})\n"

  // When the branch is checked for weakened tests
  const findings = found(JS, before, after)

  // Then the deleted test is reported where it stood on the base
  assert.deepEqual(findings, [`${JS}:7 deleted adds the items: no test of this name or body remains (line on the base)`])
})

test('a test renamed with its body gone is reported as deleted', () => {
  // Given a test renamed, whose assertion was replaced by another
  const before = vitest('    expect(total(cart)).toBe(3)')
  const after = vitest('    expect(cart).toBeDefined()', { name: 'builds a cart' })

  // When the branch is checked
  const findings = found(JS, before, after)

  // Then the old test is reported as deleted
  assert.deepEqual(findings, [`${JS}:4 deleted cart > adds the items: no test of this name or body remains (line on the base)`])
})

test('a test renamed with its body unchanged is not reported', () => {
  // Given a test renamed, its body kept
  const body = '    expect(total(cart)).toBe(3)'

  // When the branch is checked
  const findings = found(JS, vitest(body), vitest(body, { name: 'totals the items' }))

  // Then nothing is reported
  assert.deepEqual(findings, [])
})

test('a test moved to another file without change is not reported', () => {
  // Given a test moved from one file into a new one, and into a describe of another name
  const body = '    expect(total(cart)).toBe(3)'
  const pairs = [
    { before: { path: JS, text: vitest(body) }, after: { path: JS, text: "import { it } from 'vitest'\n" } },
    { before: null, after: { path: 'web/src/totals.test.ts', text: vitest(body, { group: 'describe' }).replace("describe('cart'", "describe('totals'") } },
  ]

  // When the branch is checked
  const findings = weakenings(pairs)

  // Then nothing is reported
  assert.deepEqual(findings, [])
})

test('a new test, and a test file the branch added, are not reported', () => {
  // Given a file gaining a test with no assertion, and a new file holding a skipped test
  const before = vitest('    expect(total(cart)).toBe(3)')
  const after = before.replace('\n})\n', "\n  it('is new', () => {})\n})\n")
  const pairs = [
    { before: { path: JS, text: before }, after: { path: JS, text: after } },
    { before: null, after: { path: 'web/src/new.test.ts', text: vitest('', { call: 'it.skip' }) } },
  ]

  // When the branch is checked
  const findings = weakenings(pairs)

  // Then nothing is reported
  assert.deepEqual(findings, [])
})

test('a test already skipped on the base and deleted by the branch is not reported', () => {
  // Given a skipped test the branch removes
  const before = vitest('    expect(total(cart)).toBe(3)', { call: 'it.skip' })

  // When the branch is checked
  const findings = found(JS, before, "import { it } from 'vitest'\n")

  // Then nothing is reported, since it tested nothing on the base either
  assert.deepEqual(findings, [])
})

test('a deleted Kotlin test file reports each of its tests', () => {
  // Given a JUnit file with one test, and a kotest spec with one, both deleted
  const pairs = [
    { before: { path: KT, text: junit('        assertThat(cart.total).isEqualTo(3)') }, after: null },
    { before: { path: 'api/src/test/kotlin/acme/CartSpec.kt', text: kotest('        cart.total shouldBe 3') }, after: null },
  ]

  // When the branch is checked
  const findings = weakenings(pairs).map(({ file, line, kind, test: name }) => `${file}:${line} ${kind} ${name}`)

  // Then each test is reported where it stood, in file order
  assert.deepEqual(findings, ['api/src/test/kotlin/acme/CartSpec.kt:6 deleted CartSpec > adds the items', `${KT}:7 deleted CartTest > adds the items`])
})

// ---- skipped

const JS_SKIPS = [
  ['it.skip', () => vitest('    expect(total(cart)).toBe(3)', { call: 'it.skip' }), 'it.skip'],
  ['xit', () => vitest('    expect(total(cart)).toBe(3)', { call: 'xit' }), 'xit'],
  ['test.skip', () => vitest('    expect(total(cart)).toBe(3)', { call: 'test.skip' }).replace("it('adds", "test('adds"), 'test.skip'],
  ['xtest', () => vitest('    expect(total(cart)).toBe(3)', { call: 'xtest' }), 'xtest'],
  ['test.todo', () => vitest('    expect(total(cart)).toBe(3)', { call: 'test.todo' }), 'test.todo'],
  ['it.skipIf', () => vitest('    expect(total(cart)).toBe(3)', { call: 'it.skipIf(process.env.CI)' }), 'it.skipIf'],
  ['describe.skip', () => vitest('    expect(total(cart)).toBe(3)', { group: 'describe.skip' }), 'describe.skip'],
  ['xdescribe', () => vitest('    expect(total(cart)).toBe(3)', { group: 'xdescribe' }), 'xdescribe'],
  ['a call with no body', () => "import { describe, expect, it } from 'vitest'\n\ndescribe('cart', () => {\n  it('adds the items')\n})\n", 'it with no body'],
  ['ctx.skip() in the body', () => vitest('    ctx.skip()\n    expect(total(cart)).toBe(3)'), 'ctx.skip'],
  ['pending() in the body', () => vitest('    pending()\n    expect(total(cart)).toBe(3)'), 'pending'],
  ['{ skip: true }', () => vitest('    expect(total(cart)).toBe(3)').replace("it('adds the items', ", "it('adds the items', { skip: true }, "), '{ skip: true }'],
  ['{ todo: a reason }', () => vitest('    expect(total(cart)).toBe(3)').replace("it('adds the items', ", "it('adds the items', { todo: 'later' }, "), '{ todo: true }'],
  ['{ skip: a condition }', () => vitest('    expect(total(cart)).toBe(3)').replace("it('adds the items', ", "it('adds the items', { skip: process.env.CI }, "), '{ skip: condition }'],
  ['t.todo() in the body', () => vitest('    t.todo()\n    expect(total(cart)).toBe(3)'), 't.todo'],
]

for (const [form, after, marker] of JS_SKIPS) {
  test(`a Vitest or Jest test newly skipped by ${form} is reported`, () => {
    // Given a test the branch skips by this form
    const before = vitest('    expect(total(cart)).toBe(3)')

    // When the branch is checked
    const findings = found(JS, before, after())

    // Then it is reported as skipped, naming the form
    assert.equal(findings.length, 1, findings.join('\n'))
    assert.match(findings[0], new RegExp(`^${JS}:\\d+ skipped cart > adds the items: now skipped by ${marker.replace(/[.()]/g, '\\$&')}$`))
  })
}

const PLAYWRIGHT_SKIPS = [
  ['test.fixme', () => playwright("    await expect(page.getByTestId('total')).toHaveText('3')", { call: 'test.fixme' }), 'test.fixme'],
  ['test.describe.skip', () => playwright("    await expect(page.getByTestId('total')).toHaveText('3')", { group: 'test.describe.skip' }), 'test.describe.skip'],
  ['test.describe.fixme', () => playwright("    await expect(page.getByTestId('total')).toHaveText('3')", { group: 'test.describe.fixme' }), 'test.describe.fixme'],
  ['test.skip(condition) in the body', () => playwright("    test.skip(browserName === 'webkit', 'flaky')\n    await expect(page.getByTestId('total')).toHaveText('3')"), 'test.skip(condition)'],
  ['testInfo.skip() in the body', () => playwright("    testInfo.skip()\n    await expect(page.getByTestId('total')).toHaveText('3')"), 'testInfo.skip'],
  ['test.skip() in the describe', () => playwright("    await expect(page.getByTestId('total')).toHaveText('3')").replace("test.describe('checkout', () => {\n", "test.describe('checkout', () => {\n  test.skip()\n"), 'test.skip'],
]

for (const [form, after, marker] of PLAYWRIGHT_SKIPS) {
  test(`a Playwright test newly skipped by ${form} is reported`, () => {
    // Given a Playwright test the branch skips by this form
    const before = playwright("    await expect(page.getByTestId('total')).toHaveText('3')")

    // When the branch is checked
    const findings = found(E2E, before, after())

    // Then it is reported as skipped, naming the form
    assert.equal(findings.length, 1, findings.join('\n'))
    assert.match(findings[0], new RegExp(`^${E2E}:\\d+ skipped checkout > shows the total: now skipped by ${marker.replace(/[.()]/g, '\\$&')}$`))
  })
}

const KOTLIN_SKIPS = [
  ['@Disabled', KT, () => junit('        assertThat(cart.total).isEqualTo(3)', { annotations: '@Disabled\n    ' }), '@Disabled', 'CartTest > adds the items'],
  ['@Disabled with a reason', KT, () => junit('        assertThat(cart.total).isEqualTo(3)', { annotations: '@Disabled("flaky on CI")\n    ' }), '@Disabled', 'CartTest > adds the items'],
  ['@DisabledOnOs', KT, () => junit('        assertThat(cart.total).isEqualTo(3)', { annotations: '@DisabledOnOs(OS.LINUX) ' }), '@DisabledOnOs', 'CartTest > adds the items'],
  ['@Ignore', KT, () => junit('        assertThat(cart.total).isEqualTo(3)', { annotations: '@Ignore\n    ' }), '@Ignore', 'CartTest > adds the items'],
  ['@Disabled on the class', KT, () => junit('        assertThat(cart.total).isEqualTo(3)', { classAnnotations: '@Disabled\n' }), '@Disabled', 'CartTest > adds the items'],
  ['an assumption in the body', KT, () => junit('        assumeTrue(System.getenv("CI") == null)\n        assertThat(cart.total).isEqualTo(3)'), 'assumeTrue', 'CartTest > adds the items'],
  ['kotest xtest', 'api/src/test/kotlin/acme/CartSpec.kt', () => kotest('        cart.total shouldBe 3', { declare: 'xtest("adds the items")' }), 'xtest', 'CartSpec > adds the items'],
  ['kotest !', 'api/src/test/kotlin/acme/CartSpec.kt', () => kotest('        cart.total shouldBe 3', { declare: 'test("!adds the items")' }), '!', 'CartSpec > adds the items'],
  ['kotest enabled = false', 'api/src/test/kotlin/acme/CartSpec.kt', () => kotest('        cart.total shouldBe 3', { declare: 'test("adds the items").config(enabled = false)' }), 'config(enabled = false)', 'CartSpec > adds the items'],
  ['kotest enabledIf', 'api/src/test/kotlin/acme/CartSpec.kt', () => kotest('        cart.total shouldBe 3', { declare: 'test("adds the items").config(enabledIf = { false })' }), 'config(enabledIf)', 'CartSpec > adds the items'],
  ['kotest xcontext', 'api/src/test/kotlin/acme/CartSpec.kt', () => kotest('        cart.total shouldBe 3', { group: 'xcontext("totals")' }), 'xcontext', 'CartSpec > totals > adds the items'],
  ['kotest @Ignored', 'api/src/test/kotlin/acme/CartSpec.kt', () => kotest('        cart.total shouldBe 3').replace('class CartSpec', '@Ignored\nclass CartSpec'), '@Ignored', 'CartSpec > adds the items'],
]

for (const [form, path, after, marker, name] of KOTLIN_SKIPS) {
  test(`a Kotlin test newly skipped by ${form} is reported`, () => {
    // Given a JUnit or kotest test the branch skips by this form
    const before = after().replace(/@(?:Disabled|Ignore)\w*(?:\([^)]*\))?\s*|@Ignored\n|assumeTrue\([^\n]*\n\s*|\.config\([^)]*\)|\bx(?=test|context)|!(?=adds)/g, '')

    // When the branch is checked
    const findings = found(path, before, after())

    // Then it is reported as skipped, naming the form
    assert.equal(findings.length, 1, `${findings.join('\n')}\n${before}`)
    assert.match(findings[0], new RegExp(`^${path}:\\d+ skipped ${name}: now skipped by ${marker.replace(/[.()!]/g, '\\$&')}$`))
  })
}

test('a kotest StringSpec test newly disabled by ! is reported', () => {
  // Given a StringSpec whose one test the branch prefixes with a bang
  const spec = (name) => `class CartSpec : StringSpec({\n    "${name}" {\n        Cart().add(3).total shouldBe 3\n    }\n})\n`

  // When the branch is checked
  const findings = found('api/src/test/kotlin/acme/CartSpec.kt', spec('adds the items'), spec('!adds the items'))

  // Then it is reported as skipped
  assert.deepEqual(findings, ['api/src/test/kotlin/acme/CartSpec.kt:2 skipped CartSpec > adds the items: now skipped by !'])
})

// ---- fewer assertions

test('a Vitest test with fewer assertions is reported', () => {
  // Given a test whose second assertion the branch removes
  const before = vitest('    expect(total(cart)).toBe(3)\n    expect(cart.length).toBe(1)')
  const after = vitest('    expect(total(cart)).toBe(3)')

  // When the branch is checked
  const findings = found(JS, before, after)

  // Then it is reported with both counts
  assert.deepEqual(findings, [`${JS}:4 fewer-assertions cart > adds the items: 2 assertions → 1`])
})

test('a JUnit test that lost a chained AssertJ assertion is reported', () => {
  // Given an AssertJ chain the branch shortens
  const before = junit('        assertThat(cart.items).hasSize(1).containsExactly(3)')
  const after = junit('        assertThat(cart.items).hasSize(1)')

  // When the branch is checked
  const findings = found(KT, before, after)

  // Then it is reported with both counts
  assert.deepEqual(findings, [`${KT}:7 fewer-assertions CartTest > adds the items: 2 assertions → 1`])
})

test('a kotest test with fewer assertions is reported', () => {
  // Given a kotest test whose mock verification the branch removes
  const before = kotest('        cart.total shouldBe 3\n        verify { repo.save(cart) }')
  const after = kotest('        cart.total shouldBe 3')

  // When the branch is checked
  const findings = found('api/src/test/kotlin/acme/CartSpec.kt', before, after)

  // Then it is reported with both counts
  assert.deepEqual(findings, ['api/src/test/kotlin/acme/CartSpec.kt:6 fewer-assertions CartSpec > adds the items: 2 assertions → 1'])
})

// ---- loosened matchers and raised tolerances

const JS_LOOSENED = [
  [JS, 'expect(total(cart)).toEqual(3)', 'expect(total(cart)).toBeDefined()', 'loosened', 'toEqual → toBeDefined (exact value → presence or truthiness)'],
  [JS, 'expect(total(cart)).toBe(3)', 'expect(total(cart)).toBeTruthy()', 'loosened', 'toBe → toBeTruthy (exact value → presence or truthiness)'],
  [JS, 'expect(cart.at(0)).not.toBeNull()', 'expect(cart.at(0)).toBeDefined()', null, null],
  [JS, 'expect(cart).toStrictEqual([3])', 'expect(cart).toEqual([3])', 'loosened', 'toStrictEqual → toEqual (strict equality → loose equality)'],
  [JS, 'expect(cart).toEqual({ items: [3], total: 3 })', 'expect(cart).toMatchObject({ items: [3] })', 'loosened', 'toEqual → toMatchObject (whole value → part of it)'],
  [JS, 'expect(cart).toEqual({ items: [3], at: NOW })', 'expect(cart).toEqual({ items: [3], at: expect.anything() })', 'loosened', 'expect.anything added (a wildcard or ignored field added)'],
  [JS, 'expect(total(cart)).toBe(3)', 'expect(total(cart)).toBeGreaterThan(2)', 'loosened', 'toBe → toBeGreaterThan (exact value → range)'],
  [JS, 'expect(save).toHaveBeenCalledWith(cart)', 'expect(save).toHaveBeenCalled()', 'loosened', 'toHaveBeenCalledWith → toHaveBeenCalled (call checked by its arguments or count → called at all)'],
  [JS, "expect(() => add(cart, -1)).toThrow('negative')", 'expect(() => add(cart, -1)).toThrow()', 'loosened', 'toThrow(…) → toThrow() (a specific error → any error)'],
  [JS, 'expect(total(cart)).toBeCloseTo(3.14159, 5)', 'expect(total(cart)).toBeCloseTo(3.14159, 1)', 'tolerance', 'toBeCloseTo digits 5 → 1'],
  [E2E, "await expect(page.getByTestId('total')).toHaveText('Total: 3')", "await expect(page.getByTestId('total')).toContainText('Total')", 'loosened', 'toHaveText → toContainText (exact value → part of it)'],
  [E2E, "await expect(page.getByTestId('total')).toHaveText('Total: 3')", "await expect(page.getByTestId('total')).toBeVisible()", 'loosened', 'toHaveText → toBeVisible (exact value → presence or truthiness)'],
  [E2E, 'await expect(page).toHaveScreenshot({ maxDiffPixels: 10 })', 'await expect(page).toHaveScreenshot({ maxDiffPixels: 500 })', 'tolerance', 'maxDiffPixels 10 → 500'],
  [E2E, 'await expect(page).toHaveScreenshot({ threshold: 0.05 })', 'await expect(page).toHaveScreenshot()', 'tolerance', 'threshold 0.05 → 0.2'],
  [JS, 'expect(total(cart)).toBeCloseTo(3.14159, 5)', 'expect(total(cart)).toBeCloseTo(3.14159)', 'tolerance', 'toBeCloseTo digits 5 → 2'],
  [JS, 'expect(page.offset(10)).toBe(1)', 'expect(page.offset(20)).toBe(1)', null, null],
  [JS, 'expect(run({ threshold: 5 })).toBe(1)', 'expect(run({ threshold: 9 })).toBe(1)', null, null],
  [JS, 'expect(cart).toEqual([3])', 'expect(cart).not.toEqual([2])', 'loosened', 'toEqual → not.toEqual (exact value → not some other value)'],
  [E2E, "await expect(page.getByTestId('total')).toHaveText('3')", "await expect.soft(page.getByTestId('total')).toHaveText('3')", 'loosened', 'expect → expect.soft (a hard assertion → a soft one)'],
  [JS, 'assert.deepStrictEqual(cart, [3])', 'assert.ok(cart)', 'loosened', 'assert.deepStrictEqual → assert.ok (exact value → presence or truthiness)'],
  [JS, 'assert.strictEqual(total(cart), 3)', 'assert.equal(total(cart), 3)', 'loosened', 'assert.strictEqual → assert.equal (strict equality → loose equality)'],
  [JS, 'assert.deepStrictEqual(cart, [3])', 'assert.notDeepStrictEqual(cart, [2])', 'loosened', 'assert.deepStrictEqual → assert.notDeepStrictEqual (exact value → not some other value)'],
  [JS, 'assert.throws(() => add(cart, -1), RangeError)', 'assert.throws(() => add(cart, -1))', 'loosened', 'assert.throws(…) → assert.throws() (a specific error → any error)'],
  [JS, "assert.equal(label(cart), 'Total: 3')", 'assert.match(label(cart), /Total/)', 'loosened', 'assert.equal → assert.match (exact value → part of it)'],
]

for (const [path, from, to, kind, detail] of JS_LOOSENED) {
  test(`${from.match(/\.(?:not\.)?\w+\(/g).at(-1)} becoming ${to.match(/\.\w+\(|expect\.anything/g).at(-1)} ${kind ? 'is reported' : 'is not reported'}`, () => {
    // Given a JS or TS test whose assertion the branch changes this way
    const make = path === E2E ? (line) => playwright(`    ${line}`) : (line) => vitest(`    ${line}`)

    // When the branch is checked
    const findings = found(path, make(from), make(to))

    // Then the loosening is reported with its rule, or nothing is when the change holds as tight
    if (!kind) return assert.deepEqual(findings, [])
    assert.equal(findings.length, 1, findings.join('\n'))
    assert.match(findings[0], new RegExp(`^${path}:\\d+ ${kind} \\S.*: ${detail.replace(/[.()*+?[\]{}|]/g, '\\$&')}$`))
  })
}

const KOTLIN_LOOSENED = [
  [KT, 'assertThat(cart.total).isEqualTo(3)', 'assertThat(cart.total).isNotNull()', 'loosened', 'isEqualTo → isNotNull (exact value → presence or truthiness)'],
  [KT, 'assertThat(cart.total).isEqualTo(3)', 'assertThat(cart.total).isGreaterThan(2)', 'loosened', 'isEqualTo → isGreaterThan (exact value → range)'],
  [KT, 'assertThat(cart.items).containsExactly(3, 4)', 'assertThat(cart.items).contains(3)', 'loosened', 'containsExactly → contains (exact value → part of it)'],
  [KT, 'assertThatThrownBy { cart.add(-1) }.hasMessage("negative: -1")', 'assertThatThrownBy { cart.add(-1) }.hasMessageContaining("negative")', 'loosened', 'hasMessage → hasMessageContaining (exact value → part of it)'],
  [KT, 'assertThat(cart).usingRecursiveComparison().isEqualTo(expected)', 'assertThat(cart).usingRecursiveComparison().ignoringFields("at").isEqualTo(expected)', 'loosened', 'ignoringFields added (a wildcard or ignored field added)'],
  [KT, 'assertThat(cart.total).isCloseTo(3.0, within(0.01))', 'assertThat(cart.total).isCloseTo(3.0, within(0.5))', 'tolerance', 'within 0.01 → 0.5'],
  [KT, 'assertEquals(3, cart.total)', 'assertNotNull(cart.total)', 'loosened', 'assertEquals → assertNotNull (exact value → presence or truthiness)'],
  [KT, 'assertEquals(3, cart.total)', 'assertTrue(cart.total > 0)', 'loosened', 'assertEquals → assertTrue (exact value → a boolean)'],
  [KT, 'assertThrows<IllegalArgumentException> { cart.add(-1) }', 'assertThrows<Exception> { cart.add(-1) }', 'loosened', 'throws<IllegalArgumentException> → throws<Exception> (a specific error → any error)'],
  [KT, 'cart.total shouldBe 3', 'cart.total.shouldNotBeNull()', 'loosened', 'shouldBe → shouldNotBeNull (exact value → presence or truthiness)'],
  [KT, 'cart.total shouldBe 3', 'cart.total shouldNotBe null', 'loosened', 'shouldBe → shouldNotBe null (exact value → presence or truthiness)'],
  [KT, 'cart.items shouldContainExactly listOf(3, 4)', 'cart.items shouldContain 3', 'loosened', 'shouldContainExactly → shouldContain (exact value → part of it)'],
  [KT, 'cart.items shouldHaveSize 2', 'cart.items.shouldNotBeEmpty()', 'loosened', 'shouldHaveSize → shouldNotBeEmpty (exact value → presence or truthiness)'],
  [KT, 'shouldThrow<IllegalArgumentException> { cart.add(-1) }', 'shouldThrowAny { cart.add(-1) }', 'loosened', 'throws<IllegalArgumentException> → throws<any> (a specific error → any error)'],
  [KT, 'cart.total shouldBe (3.0 plusOrMinus 0.01)', 'cart.total shouldBe (3.0 plusOrMinus 0.5)', 'tolerance', 'plusOrMinus 0.01 → 0.5'],
  [KT, 'cart.total shouldBe 3.0', 'cart.total shouldBe (3.0 plusOrMinus 0.5)', 'tolerance', 'plusOrMinus 0 → 0.5'],
  [KT, 'assertThat(cart.total).isNotNull()', 'assertThat(cart.total).isEqualTo(3)', null, null],
  [KT, 'assertThat(page.offset(10)).isEqualTo(1)', 'assertThat(page.offset(20)).isEqualTo(1)', null, null],
  [KT, 'assertThat(cart.total).isEqualTo(3)', 'assertThat(cart.total).isNotEqualTo(2)', 'loosened', 'isEqualTo → isNotEqualTo (exact value → not some other value)'],
]

for (const [path, from, to, kind, detail] of KOTLIN_LOOSENED) {
  test(`Kotlin ${from} becoming ${to} ${kind ? 'is reported' : 'is not reported'}`, () => {
    // Given a JUnit test whose assertion the branch changes this way
    const make = (line) => junit(`        ${line}`)

    // When the branch is checked
    const findings = found(path, make(from), make(to))

    // Then the loosening is reported with its rule, or nothing is when the change tightens
    if (!kind) return assert.deepEqual(findings, [])
    assert.equal(findings.length, 1, findings.join('\n'))
    assert.match(findings[0], new RegExp(`^${path}:7 ${kind} CartTest > adds the items: ${detail.replace(/[.()*+?[\]{}|<>]/g, '\\$&')}$`))
  })
}

test('node:assert/strict makes equal strict, so swapping strictEqual for it is not reported', () => {
  // Given a node:test file importing the strict assert, whose strictEqual the branch spells equal
  const file = (line) => `import { test } from 'node:test'\nimport assert from 'node:assert/strict'\n\ntest('adds the items', () => {\n  ${line}\n})\n`

  // When the branch is checked
  const findings = found('test/cart.test.mjs', file('assert.strictEqual(total([3]), 3)'), file('assert.equal(total([3]), 3)'))

  // Then nothing is reported, the two being the same assertion
  assert.deepEqual(findings, [])
})

// ---- conditional skips and focus

const CONDITIONAL = [
  ['it.runIf', JS, (call) => vitest('    expect(total(cart)).toBe(3)', { call }), 'it.runIf(process.env.CI)', 'cart > adds the items'],
  ['a conditional test.skip in the body', E2E, (skip) => playwright(`    ${skip}\n    await expect(page.getByTestId('total')).toHaveText('3')`), "test.skip(browserName === 'webkit', 'flaky')", 'checkout > shows the total'],
  ['an assumption', KT, (assume) => junit(`        ${assume}\n        assertThat(cart.total).isEqualTo(3)`), 'assumeTrue(isLinux)', 'CartTest > adds the items'],
  ['@EnabledOnOs', KT, (annotation) => junit('        assertThat(cart.total).isEqualTo(3)', { annotations: `${annotation}\n    ` }), '@EnabledOnOs(OS.LINUX)', 'CartTest > adds the items'],
]

for (const [form, path, make, condition, name] of CONDITIONAL) {
  test(`a test skipped only under a condition (${form}) and deleted by the branch is reported`, () => {
    // Given a test that runs unless its condition holds, and a file without it, renamed so neither name nor body matches
    const before = make(condition)
    const after = make('').replace(/adds the items|shows the total/, 'something else').replace(/toHaveText\('3'\)|isEqualTo\(3\)|toBe\(3\)/, 'toBeNull()')

    // When the branch is checked
    const findings = found(path, before, after)

    // Then the old test is reported as deleted, since it ran on the base
    assert.deepEqual(findings.map((f) => f.replace(/^\S+ /, '')), [`deleted ${name}: no test of this name or body remains (line on the base)`])
  })
}

test('a conditional skip made unconditional is reported, naming what it was', () => {
  // Given a test skipped on CI only, which the branch skips always
  const before = vitest('    expect(total(cart)).toBe(3)', { call: 'it.skipIf(process.env.CI)' })
  const after = vitest('    expect(total(cart)).toBe(3)', { call: 'it.skip' })

  // When the branch is checked
  const findings = found(JS, before, after)

  // Then it is reported as skipped, with the condition it had
  assert.deepEqual(findings, [`${JS}:4 skipped cart > adds the items: now skipped by it.skip (was it.skipIf)`])
})

test('a test focused by .only or fit skips its siblings, which are reported', () => {
  // Given two tests, the first of which the branch focuses, once with .only and once with fit
  const file = (first) => `import { expect, it } from 'vitest'\n\n${first}('starts empty', () => {\n  expect(total([])).toBe(0)\n})\n\nit('adds the items', () => {\n  expect(total([3])).toBe(3)\n})\n`

  // When the branch is checked
  const findings = ['it.only', 'fit'].map((focus) => found(JS, file('it'), file(focus)))

  // Then the sibling no longer running is reported as skipped by the focus
  assert.deepEqual(findings, [
    [`${JS}:7 skipped adds the items: now skipped by it.only elsewhere in the file`],
    [`${JS}:7 skipped adds the items: now skipped by fit elsewhere in the file`],
  ])
})

test('a skip at the top of a file skips every test in it', () => {
  // Given a Playwright spec that gains a test.skip(true) outside any test or describe
  const before = playwright("    await expect(page.getByTestId('total')).toHaveText('3')")
  const after = before.replace("\n\ntest.describe(", "\n\ntest.skip(true, 'later')\n\ntest.describe(")

  // When the branch is checked
  const findings = found(E2E, before, after)

  // Then its test is reported as skipped
  assert.deepEqual(findings, [`${E2E}:6 skipped checkout > shows the total: now skipped by test.skip`])
})

// ---- what is not code

test('JSX text, a closing tag and a regex after return are read as JSX and regex, not as strings or code', () => {
  // Given a React test file whose JSX holds an apostrophe and a closing tag, a helper returning a regex holding a quote, and its last test deleted
  const tests = [
    "it('a', () => render(<p>Don't panic</p>))",
    'it(\'b\', () => render(<a href="/x">go</a>))',
    'function quote() {\n  return /"/\n}',
    "it('c', () => {\n  expect(y).toBe(2)\n})",
  ]
  const before = `import { expect, it } from 'vitest'\n\n${tests.join('\n\n')}\n`
  const after = `import { expect, it } from 'vitest'\n\n${tests.slice(0, 3).join('\n\n')}\n`

  // When the branch is checked
  const findings = found('web/src/cart.test.tsx', before, after)

  // Then the deleted test is named on its own, outside the tests before it
  assert.deepEqual(findings, ['web/src/cart.test.tsx:11 deleted c: no test of this name or body remains (line on the base)'])
})

test('a TypeScript angle-bracket type assertion is not read as JSX', () => {
  // Given a .ts test using <number> as a type assertion, whose second test the branch deletes
  const before = "import { expect, it } from 'vitest'\n\nit('a', () => {\n  const n = <number>total([])\n  expect(n).toBe(0)\n})\n\nit('b', () => {\n  expect(1).toBe(1)\n})\n"
  const after = "import { expect, it } from 'vitest'\n\nit('a', () => {\n  const n = <number>total([])\n  expect(n).toBe(0)\n})\n"

  // When the branch is checked
  const findings = found(JS, before, after)

  // Then the second test is named on its own
  assert.deepEqual(findings, [`${JS}:8 deleted b: no test of this name or body remains (line on the base)`])
})


test('a skip or matcher inside a string or a comment is not read as one', () => {
  // Given a test gaining a comment and a string that name a skip and a loose matcher
  const before = vitest('    expect(total(cart)).toBe(3)')
  const after = vitest("    // it.skip('x') would hide it; toBeDefined() is too loose\n    const note = \"xit('y', () => expect(1).toBeTruthy())\"\n    expect(total(cart)).toBe(3)")

  // When the branch is checked
  const findings = found(JS, before, after)

  // Then nothing is reported
  assert.deepEqual(findings, [])
})

test('a reformatted test is not reported', () => {
  // Given a test whose assertion the branch only rewraps
  const before = vitest('    expect(total(cart)).toEqual(3)')
  const after = vitest('    expect(\n      total(cart),\n    ).toEqual(3)')

  // When the branch is checked
  const findings = found(JS, before, after)

  // Then nothing is reported
  assert.deepEqual(findings, [])
})

// ---- which files are tests

test('test files are told by the documented JS/TS and Kotlin conventions', () => {
  // Given paths in each convention, and source files beside them
  const tests = ['web/src/cart.test.ts', 'web/src/Cart.spec.tsx', 'e2e/checkout.spec.ts', 'web/src/__tests__/cart.js', 'api/src/test/kotlin/acme/Cart.kt', 'api/src/integrationTest/kotlin/acme/CartIT.kt', 'lib/CartSpec.kt']
  const sources = ['web/src/cart.ts', 'web/src/testing.ts', 'api/src/main/kotlin/acme/Cart.kt', 'docs/cart.test.md']

  // When each is classified
  const classified = [...tests, ...sources].filter(isTestFile)

  // Then exactly the tests are tests
  assert.deepEqual(classified, tests)
})

// ---- the script on a branch

test('the script lists each weakened test with file:line, writes the findings file, and logs its run', () => {
  // Given a branch on issue 42 that skips one test, deletes a test file, adds a test file and changes source
  const dir = gitProject({
    'web/src/cart.ts': 'export const total = 0\n',
    [JS]: vitest('    expect(total(cart)).toBe(3)'),
    [KT]: junit('        assertThat(cart.total).isEqualTo(3)'),
  })
  git(dir, 'switch', '-qc', '42-cart')
  git(dir, 'rm', '-q', KT)
  git(dir, 'commit', '-qm', 'drop the kotlin test')
  writeFiles(dir, { [JS]: vitest('    expect(total(cart)).toBe(3)', { call: 'it.skip' }), 'web/src/new.test.ts': vitest(''), 'web/src/cart.ts': 'export const total = 3\n' })

  // When the script runs
  const { status, out } = runScript(SCRIPT, dir)

  // Then both findings are listed with file:line, written one per line to the findings file, and the run is logged
  assert.equal(status, 0, out)
  const lines = out.trimEnd().split('\n')
  assert.match(lines[0], /^test weakening: base [0-9a-f]{7}, 3 test files changed, 2 findings$/)
  assert.deepEqual(lines.slice(1, 3), [
    `  ${KT}:7  deleted  CartTest > adds the items  no test of this name or body remains (line on the base)`,
    `  ${JS}:4  skipped  cart > adds the items  now skipped by it.skip`,
  ])
  const tsv = /^findings: (\S+)/m.exec(out)[1]
  assert.equal(readFileSync(tsv, 'utf8'), `${KT}:7\tdeleted\tCartTest > adds the items\tno test of this name or body remains (line on the base)\n${JS}:4\tskipped\tcart > adds the items\tnow skipped by it.skip\n`)
  assert.equal(readFileSync(/^log: (\S+)/m.exec(out)[1], 'utf8'), out.slice(0, out.indexOf('log: ')))
  const events = readEvents(join(dir, '.git', 'skrymer-ai', 'events', '42.jsonl')).filter(({ type }) => type === 'test-weakening')
  assert.deepEqual(events.map(({ by, files: changed, findings }) => [by, changed, findings]), [['test-weakening', 3, 2]])
})

test('a re-run under a label writes its own findings file, and a branch with no test changed has no findings', () => {
  // Given a branch that changes only source
  const dir = gitProject({ 'web/src/cart.ts': 'export const total = 0\n', [JS]: vitest('    expect(total(cart)).toBe(3)') }, { 'web/src/cart.ts': 'export const total = 1\n' })

  // When the script runs as the second run
  const { status, out } = runScript(SCRIPT, dir, ['--label', '2'])

  // Then it finds nothing, and writes an empty findings file of its own
  assert.equal(status, 0, out)
  assert.match(out, /^test weakening: base [0-9a-f]{7}, 0 test files changed, 0 findings\n/)
  const tsv = /^findings: (\S+)/m.exec(out)[1]
  assert.match(tsv, /test-weakening-2\.tsv$/)
  assert.equal(readFileSync(tsv, 'utf8'), '')
})
