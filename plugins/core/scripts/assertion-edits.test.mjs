import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertionEdits, assertionsIn } from './assertion-edits.mjs'
import { git, gitProject, writeFiles } from './git-fixture.mjs'

/** The rewrites found in a commit changing [path] from [before] to [after]. */
function edits(path, before, after) {
  const dir = gitProject({ [path]: `${before}\n` })
  writeFiles(dir, { [path]: `${after}\n` })
  git(dir, 'commit', '-qam', 'change')
  return assertionEdits(dir, 'HEAD').map(({ before: was, after: now }) => [was, now])
}

test('an assertion is read as its matchers and the literals it expects, in each framework', () => {
  // Given one assertion per form, its subject holding literals of its own
  const forms = [
    ["expect(format(5, 'EUR')).not.toBe('5 €')", 'not.toBe("5 €")'],
    ['await expect.poll(() => count(2)).resolves.toEqual({ a: [1, true], b: total(9) })', 'resolves.toEqual(1, true)'],
    ['assert.deepEqual(total(2), [3, null])', 'assert.deepEqual(3, null)'],
    ['assertThat(order.isOpen(1)).isEqualTo(4)', 'isEqualTo(4)'],
    ['assertEquals(4, total(2))', 'assertEquals(4)'],
    ["assertEquals(4, total(2), 'the total')", 'assertEquals(4)'],
    ['assertTrue(total(2) == 4, "the total")', 'assertTrue(4)'],
    ['assertThat(total(2)).describedAs("it").isEqualTo(BigDecimal("4.00"))', 'isEqualTo("4.00")'],
    ['total(2) shouldBe 4', 'shouldBe(4)'],
    ['rows(2).shouldContainExactly(listOf(1, 2))', 'shouldContainExactly(1, 2)'],
  ]

  // When each is read
  const read = forms.map(([code]) => assertionsIn(code).map(({ expects }) => expects))

  // Then only what it expects is left
  assert.deepEqual(read, forms.map(([, expected]) => [expected]))
})

test('a value or a matcher changed in a test is a rewrite, in TypeScript and Kotlin', () => {
  // Given a value changed, a matcher swapped, and a Kotlin value changed, each where the assertion stands, on a line of its own, wrapped in a value, or beside one kept

  // When each commit is read
  const found = [
    edits('src/cart.test.ts', 'expect(total(cart)).toBe(3)', 'expect(total(cart)).toBe(4)'),
    edits('src/cart.test.ts', 'expect(total(cart)).toBe(3)', 'expect(total(cart)).toBeTruthy()'),
    edits('src/test/kotlin/CartTest.kt', 'assertThat(cart.total()).isEqualTo(3)', 'assertThat(cart.total()).isEqualTo(4)'),
    edits('src/test/kotlin/CartTest.kt', 'assertThat(cart.total())\n    .isEqualTo(3)', 'assertThat(cart.total())\n    .isEqualTo(4)'),
    edits('src/cart.test.ts', 'expect(cart).toEqual({\n  a: 1,\n  b: 2,\n})', 'expect(cart).toEqual({\n  a: 9,\n  b: 2,\n})'),
    edits('src/test/kotlin/CartTest.kt', 'assertThat(total).isEqualTo(BigDecimal("3.00"))', 'assertThat(total).isEqualTo(BigDecimal("4.00"))'),
    edits('src/cart.test.ts', 'expect(isOpen(a)).toBe(true)\nsetup()\nexpect(old(b)).toBe(true)', 'expect(isOpen(a)).toBe(false)\nsetup()\nexpect(renamed(b)).toBe(true)'),
    edits('src/cart.test.ts', 'expect(cart).toEqual({\n  a: 1,\n  b,\n  c: 2,\n})', 'expect(cart).toEqual({\n  a: 9,\n  b,\n  c: 8,\n})'),
  ]

  // Then each gives what it expected and what it expects now
  assert.deepEqual(found, [
    [['toBe(3)', 'toBe(4)']],
    [['toBe(3)', 'toBeTruthy()']],
    [['isEqualTo(3)', 'isEqualTo(4)']],
    [['isEqualTo(3)', 'isEqualTo(4)']],
    [['toEqual(1, 2)', 'toEqual(9, 2)']],
    [['isEqualTo("3.00")', 'isEqualTo("4.00")']],
    [['toBe(true)', 'toBe(false)']],
    [['toEqual(1, 2)', 'toEqual(9, 8)']],
  ])
})

test('a refactor that renames, reformats, moves, drops an argument, adds or deletes a test rewrites nothing', () => {
  // Given each edit a sound refactor makes to a test file, and a value changed outside a test
  const sound = [
    ['src/cart.test.ts', 'expect(formatCents(5)).toBe(Money.FIVE)', 'expect(format(5)).toBe(Amount.FIVE)'],
    ['src/cart.test.ts', "expect(row).toEqual({ id: 1, name: 'a' })", "expect(row).toEqual({\n  id: 1,\n  name: \"a\",\n})"],
    ['src/cart.test.ts', 'expect(a).toBe(1)\nsetup()\nexpect(b).toBe(2)', 'expect(b).toBe(2)\nsetup()\nexpect(a).toBe(1)'],
    ['src/cart.test.ts', "expect(total(cart, 'EUR')).toBe(3)", 'expect(total(cart)).toBe(3)'],
    ['src/cart.test.ts', 'expect(a).toBe(1)', 'expect(a).toBe(1)\nexpect(b).toBe(2)'],
    ['src/cart.test.ts', 'expect(a).toBe(1)\nexpect(b).toBe(2)', 'expect(a).toBe(1)'],
    ['src/cart.test.ts', 'expect(a).toEqual({\n  id: 1,\n})', 'expect(a).toEqual({\n  id: 1,\n})\nexpect(b).toBe(2)'],
    ['src/test/kotlin/CartTest.kt', 'fun shouldBeOpen() {', 'fun shouldBeClosed() {'],
    ['src/test/kotlin/CartTest.kt', 'fun shouldReturnTotal() {', 'fun shouldReturnSum() {'],
    ['src/test/kotlin/CartTest.kt', 'assertCartTotal(cart, 3)', 'assertTotal(cart, 3)'],
    ['src/test/kotlin/CartTest.kt', 'assertEquals(3, total, "the total")', 'assertEquals(3, total, "the sum")'],
    ['src/cart.ts', 'expect(total(cart)).toBe(3)', 'expect(total(cart)).toBe(4)'],
  ]

  // When each commit is read
  const found = sound.map((change) => edits(...change))

  // Then none is a rewrite
  assert.deepEqual(found, sound.map(() => []))
})
