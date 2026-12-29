import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tempDir } from './temp-dir.mjs'
import { declares, runnerFor } from './test-runners.mjs'

test('a source declares a test by its titles in order, quoted any way or filled in, and not by text beside them', () => {
  // Given a spec whose titles sit in nested blocks, one quoting an apostrophe, one a template and one an each table's
  const spec = "// adds a total\ntest.describe('cart', { tag: '@slow' }, () => {\n  test('it\\'s empty', () => {})\n  for (const n of [1, 2]) test(`holds ${n} items`, () => {})\n  test.each([1])('takes %i back', () => {})\n  test(`${name}`, () => {})\n})\n"

  // When names are looked for in it
  const found = ["cart > it's empty", 'cart > holds 2 items', 'cart > takes 1 back', "it's empty > cart", 'adds a total', 'cart > pays'].map((name) => declares(spec, name))

  // Then those its calls give, in order, are declared, and the reversed one, the comment's and an unknown one aren't
  assert.deepEqual(found, [true, true, true, false, false, false])
})

test('a class declares a test by its package, class and method, nested classes and display methods included', () => {
  // Given a Kotlin class with a backtick method, a parameterised one and a nested class
  const source = 'package acme.cart\n\nclass CartTest {\n  @Test fun `adds an item`() {}\n  @ParameterizedTest fun counts(n: Int) {}\n  @Nested inner class Empty { @Test fun noTotal() {} }\n}\n'

  // When names are looked for in it
  const names = ['acme.cart.CartTest.adds an item', 'CartTest.counts', 'acme.cart.CartTest$Empty.noTotal', 'acme.cart.CartTest', 'acme.shop.CartTest.counts', 'acme.cart.CartTest.removes', 'acme.cart.OtherTest.counts']
  const found = names.map((name) => declares(source, name))

  // Then the class's own are declared, and another package's, method's or class's aren't
  assert.deepEqual(found, [true, true, true, true, false, false, false])
})

test("a test another stack's own command runs is not said to have no runner, and one in no stack's test files is", () => {
  // Given a frontend and an API, each with a command and its test files, and a script's test in neither's
  const dir = tempDir('test-runners-')
  const files = { 'api/src/test/kotlin/CartTest.kt': 'class CartTest {\n  @Test fun `adds an item`() {}\n}\n', 'web/tools/seed.ts': "test('seeds a cart', () => {})\n", 'web/src/cart.ts': 'export const total = 0\n' }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, dirname(path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  const config = { test: [{ root: 'web', files: ['web/src/**/*.test.ts'] }, { root: 'api', files: ['api/src/test/**/*.kt'] }], runners: [] }

  // When the runner of each is looked for, the mutation being the frontend's
  const [others, none] = ['CartTest.adds an item', 'seeds a cart'].map((test) => runnerFor(config, dir, Object.keys(files), { test, file: 'web/src/cart.ts' }))

  // Then only the script's test is a file no runner runs
  assert.deepEqual([others.unrun, none.unrun], [undefined, 'web/tools/seed.ts'])
})
