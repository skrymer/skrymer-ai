import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertionEdits, assertionsIn } from './assertion-edits.mjs'
import { git, gitProject, writeFiles } from './git-fixture.mjs'

/** The rewrites found in a commit changing [path] from [before] to [after]. */
function edits(path, before, after) {
  const dir = gitProject({ [path]: `${before}\n` })
  writeFiles(dir, { [path]: `${after}\n` })
  git(dir, 'commit', '-qam', 'change')
  return assertionEdits(dir, 'HEAD').edits.map(({ before: was, after: now }) => [was, now])
}

/** What each assertion in [text] expects, the file at [path]. */
const expected = (text, path) => assertionsIn(text, path).map(({ expects }) => expects)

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

test('a regex literal is read whole, whatever it holds, and the assertions after it stay as they are', () => {
  // Given two tests, the first expecting a regex with an apostrophe, and one regex per character that would open or end something elsewhere
  const two = `test("a", () => {\n  expect(csp).toMatch(/it's/)\n})\n\ntest("b", () => {\n  expect(c).toBe("it's")\n})\n`
  const literals = [`/style-src 'self' 'nonce-/`, '/say "/', '/a ` b/i', '/a\\)/', '/[(]/', '/\\{[}\\]]/gu', '/https?:\\/\\/x/', "/[/'\"]+/", '/\\/\\*/', '/[//]/', '/ 5 apples/']

  // When each is read, the literals also as an argument of node's assert
  const read = assertionsIn(two)
  const alone = literals.flatMap((literal) => [expected(`expect(csp).toMatch(${literal})\nexpect(b).toBe(2)`), expected(`assert.match(csp, ${literal}, 'the policy')\nexpect(b).toBe(2)`)])

  // Then both tests' assertions are listed on their lines, and each literal is all its assertion expects
  assert.deepEqual(read, [
    { expects: "toMatch(/it's/)", first: 2, last: 2 },
    { expects: 'toBe("it\'s")', first: 6, last: 6 },
  ])
  assert.deepEqual(alone, literals.flatMap((literal) => [[`toMatch(${literal})`, 'toBe(2)'], [`assert.match(${literal})`, 'toBe(2)']]))
})

test('a slash that divides, or stands in a string, a template, a comment or JSX, starts no regex literal', () => {
  // Given assertions with such slashes, each before a bracket or a quote a regex would swallow
  const forms = [
    ['expect(a).toBe(total / 2)\nexpect(b).toBe("/")', ['toBe(2)', 'toBe("/")']],
    ['expect(a).toBe(rows[0] / (4 / 2))', ['toBe(0, 4, 2)']],
    ['expect(a).toBe((b + 1) / (2) / 3)', ['toBe(1, 2, 3)']],
    ['expect(a).toBe(count++ / (2) / 3)', ['toBe(2, 3)']],
    ['expect(a).toBe(count! / (2) / 3)', ['toBe(2, 3)']],
    ['expect(a).toBe(counts.new / (2) / 3)', ['toBe(2, 3)']],
    ['expect(a).toBe(1 /\n  (2))', ['toBe(1, 2)']],
    ["expect(a).toBe('a/(b', `c/(${d / 2}/`)", ['toBe("a/(b", "c/(${d / 2}/")']],
    ["expect(a).toBe(1, // it's a/b (or 5)\n  2 /* don't / ( */)", ['toBe(1, 2)']],
    ["expect(a)\n  // it's /why (\n  .toBe(1)", ['toBe(1)']],
    ["expect(render(<p>it's</p>)).toEqual(<b title=\"x\">it's 4</b>)", ['toEqual("x", it\'s 4)']],
  ]

  // When each is read
  const read = forms.map(([code]) => expected(code))

  // Then every assertion is whole, and a comment is no part of what it expects
  assert.deepEqual(read, forms.map(([, whole]) => whole))
})

test('a changed regex literal is a rewrite, and a test moved to another file beside one is not', () => {
  // Given a commit that changes the regex an assertion expects, and one that moves a test out of a file where such regexes stand before and after it
  const beside = "test('csp', () => {\n  expect(violation).toMatch(/style-src 'self' 'nonce-/)\n})\n"
  const moved = "test('total', () => {\n  expect(total(cart)).toBe(3)\n  expect(names(cart)).toEqual(['a', 'b'])\n})\n"
  const last = "test('owner', () => {\n  expect(owner).toBe(\"it's mine\")\n})\n"
  const dir = gitProject({ 'src/app.test.ts': `${beside}\n${moved}\n${last}`, 'src/cart.test.ts': `${beside}\n` })
  writeFiles(dir, { 'src/app.test.ts': `${beside}\n${last}`, 'src/cart.test.ts': `${beside}\n${moved}` })
  git(dir, 'commit', '-qam', 'move a test')

  // When each commit is read
  const changed = edits('src/csp.test.ts', "expect(csp).toMatch(/it's/)", "expect(csp).toMatch(/it's not/)")
  const move = assertionEdits(dir, 'HEAD')

  // Then the first is one rewrite, and the move is none
  assert.deepEqual(changed, [["toMatch(/it's/)", "toMatch(/it's not/)"]])
  assert.deepEqual(move, { edits: [], unread: [] })
})

test('an assertion whose end cannot be found is given by its line, on each side of the commit that changed it, and by no other commit', () => {
  // Given a file whose last assertions never close, one in its matcher and one swallowed by an unclosed template, and a new file holding such a one
  const open = 'expect(a).toBe(1)\nexpect(b).toBe(2\n'
  const swallowed = 'const text = `\nexpect(c).toBe(3)\n'
  const dir = gitProject({ 'src/cart.test.ts': open, 'src/text.test.ts': swallowed })
  const commit = (files) => (writeFiles(dir, files), git(dir, 'add', '-A'), git(dir, 'commit', '-qm', 'change'), assertionEdits(dir, 'HEAD'))

  // When a commit changes the line above it, one changes each such line, and one adds the file
  const beside = commit({ 'src/cart.test.ts': open.replace('(a)', '(sum)') })
  const touched = commit({ 'src/cart.test.ts': `\n${open.replace('(a)', '(sum)').replace('(b)', '(rest)')}`, 'src/text.test.ts': swallowed.replace('(c)', '(d)') })
  const added = commit({ 'src/new.test.ts': open, 'src/new.ts': open })

  // Then the first names none, and the others each line in the file on the side it was read from
  assert.deepEqual(beside, { edits: [], unread: [] })
  assert.deepEqual(touched, {
    edits: [],
    unread: [
      { file: 'src/cart.test.ts', line: 2, side: 'removed' },
      { file: 'src/cart.test.ts', line: 3, side: 'added' },
      { file: 'src/text.test.ts', line: 2, side: 'removed' },
      { file: 'src/text.test.ts', line: 2, side: 'added' },
    ],
  })
  assert.deepEqual(added, { edits: [], unread: [{ file: 'src/new.test.ts', line: 2, side: 'added' }] })
})

test('a type parameter, a type argument, a comment in a tag and an element after another leave the assertions below them read', () => {
  // Given TSX with each form of `<` that opens no element, or an element whose tag or neighbours hold more than names and strings
  const forms = [
    'const id = <T,>(x: T) => x',
    'const pick = <P extends object>(x: P) => x',
    'const first = <\n  A, B>(a: A, b: B) => a',
    'const named = <T = string,>(a: T) => a',
    'const kept = <const T,>(a: T) => a',
    'type Map = <T>(x: T) => T',
    'const map: <T>(x: T) => T = (x) => x',
    'function run(map: <T>(x: T) => T) { return map }',
    'type Call = { <T>(x: T): T }',
    'render(<Table<Row> rows={rows} />)',
    `render(<Table<(a: 'x') => void> rows={rows}>it's</Table>)`,
    `render(<p /* it's > */ id="a">hi</p>)`,
    `render(<p>{x}{<b>don't</b>}</p>)`,
    `render(<P a={x} b={<b>don't</b>} />)`,
    'render(<List row={<T,>(x: T) => <b>{x}</b>} />)',
    `render(<Foo extends>it's</Foo>)`,
    `render(<Foo extends={1}>it's</Foo>)`,
  ]
  const below = '\ntest("a", () => {\n  expect(a)\n    .toBe(1)\n  expect(b).toBe("it\'s")\n})\n'

  // When each is read above two assertions, and a commit changes the first's value under one, then its subject
  const found = forms.map((form) => assertionsIn(`${form}${below}`, 'src/cart.test.tsx').map(({ expects }) => expects))
  const value = edits('src/cart.test.tsx', `${forms[0]}${below}`, `${forms[0]}${below.replace('toBe(1)', 'toBe(2)')}`)
  const dir = gitProject({ 'src/cart.test.tsx': `${forms[1]}${below}` })
  writeFiles(dir, { 'src/cart.test.tsx': `${forms[1]}${below.replace('expect(a)', 'expect(sum)')}` })
  git(dir, 'commit', '-qam', 'rename the subject')
  const subject = assertionEdits(dir, 'HEAD')

  // Then both assertions are read under every form, the value is a rewrite, and the subject none
  assert.deepEqual(found, forms.map(() => ['toBe(1)', 'toBe("it\'s")']))
  assert.deepEqual(value, [['toBe(1)', 'toBe(2)']])
  assert.deepEqual(subject, { edits: [], unread: [] })
})

test('a Kotlin source has no regex literal, and reads by its own strings', () => {
  // Given Kotlin assertions with divisions, a raw string holding quotes, a template and an escaped quote
  const kotlin = [
    'assertThat(a).isEqualTo(total / (2) / 3)',
    'assertEquals(4 / (2), b / 3)',
    'assertThat(json).isEqualTo("""{"a": "it\'s"}""")',
    'assertThat(name).isEqualTo("a ${names["b"]} \\" (c")',
    'path shouldBe "/a/(b"',
    'total shouldBe (4)',
  ].join('\n')

  // When it is read
  const read = expected(kotlin, 'src/test/kotlin/CartTest.kt')

  // Then each is whole, and what follows a slash is no regex
  assert.deepEqual(read, ['isEqualTo(2, 3)', 'assertEquals(4, 2, 3)', 'isEqualTo("{"a": "it\'s"}")', 'isEqualTo("a ${names["b"]} \\" (c")', 'shouldBe("/a/(b")', 'shouldBe(4)'])
})
