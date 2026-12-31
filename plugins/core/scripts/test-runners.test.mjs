import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tempDir } from './temp-dir.mjs'
import { declares, runnerFor, runnersInUse } from './test-runners.mjs'

test('a source declares a test by its titles in order, quoted any way or filled in, and not by text beside them', () => {
  // Given a spec whose titles sit in nested blocks, one quoting an apostrophe, one a template and one an each table's
  const spec = "// adds a total\ntest.describe('cart', { tag: '@slow' }, () => {\n  test('it\\'s empty', () => {})\n  for (const n of [1, 2]) test(`holds ${n} items`, () => {})\n  test.each([1])('takes %i back', () => {})\n  test(`${name}`, () => {})\n})\n"

  // When names are looked for in it
  const found = ["cart > it's empty", 'cart > holds 2 items', 'cart > takes 1 back', "it's empty > cart", 'adds a total', 'cart > pays'].map((name) => declares(spec, name))

  // Then those its calls give, in order, are declared, and the reversed one, the comment's and an unknown one aren't
  assert.deepEqual(found, [true, true, true, false, false, false])
})

test('only a call that declares a test gives its name: a test or describe call, or a wrapper given a title and then a function', () => {
  // Given calls that declare a test in every form the scaffolds use, and calls that only take a string
  const declaring = {
    plain: "test('adds up', () => {})",
    skipped: "it.skip('adds up', () => {})",
    'its function named elsewhere': "test('adds up', addsUp)",
    typed: "test<Fixtures>('adds up', addsUp)",
    'a describe block': "test.describe('adds up', () => {})",
    'each, curried': "it.each([\n  ['(', 1],\n])('adds up', (sign, n) => {})",
    'each, a table': "it.each`a | b`('adds up', ({ a, b }) => {})",
    'runIf, curried': "describe.runIf(process.platform === 'linux')('adds up', () => {})",
    'a wrapper, its title on the next line': "withHeldPort(\n  \"adds up\",\n  async ({ dirs, launch, heldPort: port }) => {}\n)",
    'a wrapper given options first': "onLinux('adds up', { tag: ['@slow'], retry: { times: 2 } }, async function () {})",
    'a wrapper with a default in its parameters': "withApp('adds up', ({ port = free() }: Given): void => {})",
    'a wrapper given a timeout last': "slowly('adds up', async () => {}, 60_000)",
  }
  const others = {
    'a write to a stream': "process.stdout.write('adds up')",
    'a value': "expect(label('adds up')).toBe(true)",
    'a regex asked for a match': "if (/up$/.test('adds up')) run()",
    'a message beside a value': "assert.ok(total, message('adds up', total))",
    'a call before one given a function': "log('adds up')\nrun(() => {})",
  }

  // When the name is looked for in each
  const missed = Object.keys(declaring).filter((form) => !declares(declaring[form], 'adds up'))
  const taken = Object.keys(others).filter((form) => declares(others[form], 'adds up'))

  // Then every declaring call has it, and no other does
  assert.deepEqual({ missed, taken }, { missed: [], taken: [] })
})

test('an escape in a title is read as what it stands for, so a line break is no letter n', () => {
  // Given a script writing a filled-in line, and tests whose titles hold escapes
  const script = 'process.stdout.write(`${JSON.stringify(spec)}\\n`)'
  const spec = "test('one\\ttwo \\u00d7 \\x41 \\u{1F600} it\\'s', () => {})\ntest(`${name}\\n`, () => {})"

  // When names are looked for in them
  const found = [declares(script, "each window carries the app's icon"), declares(spec, "each window carries the app's icon"), declares(spec, "one\ttwo × A \u{1F600} it's")]

  // Then only the title spelt with the escapes is found
  assert.deepEqual(found, [false, false, true])
})

test("a project's own runner for a file runs its tests in place of the pack's, and two of the project's are still asked between", () => {
  // Given a spec the pack's runner has among its files, and one or two of the project's
  const dir = tempDir('test-runners-')
  mkdirSync(join(dir, 'app/e2e'), { recursive: true })
  writeFileSync(join(dir, 'app/e2e/cart.spec.ts'), "test('pays by card', () => {})\n")
  const packs = { label: 'electron', files: ['app/e2e/**/*.spec.ts'] }
  const [mine, smoke] = ['mine', 'smoke'].map((label) => ({ label, files: ['app/e2e/*.spec.ts'], declared: true }))
  const find = (runners, test = 'pays by card') => runnerFor({ test: [], runners }, dir, ['app/e2e/cart.spec.ts'], { test, file: 'app/src/cart.ts' })

  // When the spec's runner is looked for, by its name and with the pack's runner named before it
  const [alone, replaced, two, named] = [find([packs]), find([packs, mine]), find([packs, mine, smoke]), find([packs, mine], 'electron: pays by card')]

  // Then the project's has it, the pack's only when alone or named, and the project's two are both given
  assert.deepEqual([alone.runner?.label, replaced.runner?.label, named.runner?.label], ['electron', 'mine', 'electron'])
  assert.deepEqual(two.shared?.map(({ label }) => label), ['mine', 'smoke'])
})

test("a pack's runner is left out where the project's own runs every file of its tests, and only there", () => {
  // Given a pack's runner and the project's own, for all of its specs or for a part of them
  const packs = { label: 'electron', files: ['app/e2e/**/*.spec.ts'] }
  const own = (glob) => ({ label: 'mine', files: [glob], declared: true })
  const inUse = (mine, files) => runnersInUse({ runners: [packs, mine] }, files).map(({ label }) => label)

  // When the runners in use are asked for, with specs there and with none yet
  const found = [inUse(own('app/e2e/*.spec.ts'), ['app/e2e/cart.spec.ts']), inUse(own('app/e2e/smoke/*.spec.ts'), ['app/e2e/cart.spec.ts', 'app/e2e/smoke/start.spec.ts']), inUse(own('app/e2e/*.spec.ts'), [])]

  // Then the pack's is gone in the first alone
  assert.deepEqual(found, [['mine'], ['electron', 'mine'], ['electron', 'mine']])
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
