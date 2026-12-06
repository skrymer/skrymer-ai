import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript } from './git-fixture.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'red-proof.mjs')

const CART = 'export const total = (a, b) => a + b\n'

/** A project with a react root whose one-test command is Node's runner, holding a cart and its test. */
function project() {
  const dir = gitProject({
    '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-name-pattern', '{test}'] } } }\n",
    'web/cart.mjs': CART,
    'web/cart.test.mjs': "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\ntest('a cart adds two prices', () => assert.equal(total(1, 2), 3))\n",
  })
  return realpathSync(dir)
}

const log = (dir, label) => join(dir, '.git', 'skrymer-ai', 'red', `${label}.log`)

test('a test that fails against the mutant on a copy is recorded as the red, and the source is left alone', () => {
  // Given a cart whose sum a test pins
  const dir = project()

  // When the sum is mutated to a difference and the test is run against it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-1', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'])

  // Then the red is recorded with the FIXED cell that cites it, and the source is unchanged
  assert.equal(status, 0, stdout)
  assert.equal(stdout, `red: "a cart adds two prices" fails against the mutant.\nFIXED: a cart adds two prices — red ${log(dir, 'CR-1')}\n`)
  const recorded = readFileSync(log(dir, 'CR-1'), 'utf8')
  assert.match(recorded, new RegExp(`^HEAD: ${git(dir, 'rev-parse', 'HEAD')}\\n`))
  assert.match(recorded, /\nmutation: web\/cart\.mjs: "a \+ b" → "a - b"\n/)
  assert.match(recorded, /\n\$ node --test --test-name-pattern a cart adds two prices\n/)
  assert.match(recorded, /\nexit: 1\n$/)
  assert.equal(readFileSync(join(dir, 'web', 'cart.mjs'), 'utf8'), CART)
  assert.equal(git(dir, 'status', '--short'), '')
})

test('a test that still passes with the mutation applied is no red, and the run fails', () => {
  // Given a cart whose test doesn't reach a third argument
  const dir = project()

  // When a mutation the test can't see is applied
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-2', '--file', 'web/cart.mjs', '--find', '(a, b)', '--replace', '(a, b, c)', '--test', 'a cart adds two prices'])

  // Then it fails, saying the test doesn't pin the fix, and the log shows the pass
  assert.equal(status, 1)
  assert.equal(stdout, `STOP: "a cart adds two prices" passes with the mutation applied, so it doesn't pin the fix. Log: ${log(dir, 'CR-2')}\n`)
  assert.match(readFileSync(log(dir, 'CR-2'), 'utf8'), /\nexit: 0\n$/)
})

test('a mutation whose text is not in the file exactly once stops before anything runs', () => {
  // Given a cart
  const dir = project()

  // When the text to replace is absent
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-3', '--file', 'web/cart.mjs', '--find', 'a * b', '--replace', 'a / b', '--test', 'a cart adds two prices'])

  // Then it stops naming the problem, and records nothing
  assert.deepEqual([status, stdout], [1, 'STOP: "a * b" is in web/cart.mjs 0 times; a mutation replaces text that is there exactly once.\n'])
  assert.equal(existsSync(log(dir, 'CR-3')), false)
})

test('a test command that fails before the mutation is no red, as when the runner is not installed', () => {
  // Given a project whose one-test command is a runner that is not there
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', 'no-such-runner.mjs', '{test}'] } } }\n",
      'web/cart.mjs': CART,
    })
  )

  // When a mutation is proved against it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-4', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'])

  // Then it stops before the mutation, saying the test must pass first, and the log shows the failing run
  assert.equal(status, 1)
  assert.equal(stdout, `STOP: "a cart adds two prices" fails without the mutation, so its failure with it proves nothing. Log: ${log(dir, 'CR-4')}\n`)
  assert.doesNotMatch(readFileSync(log(dir, 'CR-4'), 'utf8'), /\nmutation: /)
})

test('{testPattern} stands for the name as a regex matching it exactly', () => {
  // Given a project whose runner takes a name pattern, and a test named with regex characters beside a longer one
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-name-pattern', '{testPattern}'] } } }\n",
      'web/cart.mjs': CART,
      'web/cart.test.mjs':
        "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\n" +
        "test('a cart totals (2 items)', () => assert.equal(total(1, 2), 3))\ntest('a cart totals (2 items) with tax', () => assert.ok(true))\n",
    })
  )

  // When the sum is mutated and that test is run against it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-5', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart totals (2 items)'])

  // Then the escaped, anchored pattern runs that test, which fails, and not the longer one
  assert.equal(status, 0, stdout)
  const recorded = readFileSync(log(dir, 'CR-5'), 'utf8')
  assert.match(recorded, /\$ node --test --test-name-pattern \^a cart totals \\\(2 items\\\)\$\n/)
  assert.doesNotMatch(recorded, /with tax/)
})

test('a replacement holding $ patterns is written as given, not expanded', () => {
  // Given a cart whose test doesn't reach a defaulted third argument
  const dir = project()

  // When the mutation adds a default holding $', which String.replace would expand into the rest of the file
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-6', '--file', 'web/cart.mjs', '--find', '(a, b)', '--replace', `(a, b, c = "$'")`, '--test', 'a cart adds two prices'])

  // Then the copy compiles, the test passes against it, and the run says it doesn't pin the fix
  assert.equal(status, 1)
  assert.match(stdout, /passes with the mutation applied/)
})

test('a test name ending in $ keeps its end anchor, so a longer name is not run with it', () => {
  // Given a cart with a test named with a trailing $ beside a longer one the mutation breaks
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-name-pattern', '{testPattern}'] } } }\n",
      'web/cart.mjs': CART,
      'web/cart.test.mjs':
        "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\n" +
        "test('a cart costs $', () => assert.ok(true))\ntest('a cart costs $ in total', () => assert.equal(total(1, 2), 3))\n",
    })
  )

  // When the sum is mutated and the shorter name is proved against it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-7', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart costs $'])

  // Then only that test runs, it passes, and no red is recorded
  assert.equal(status, 1)
  assert.match(stdout, /passes with the mutation applied/)
})

test('a test command that cannot start says so, rather than that the test fails', () => {
  // Given a project whose one-test command names a program that isn't installed
  const dir = realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['acme-no-such-runner', '{test}'] } } }\n",
      'web/cart.mjs': CART,
    })
  )

  // When a mutation is proved against it
  const { status, stdout } = runScript(SCRIPT, dir, ['CR-8', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'a cart adds two prices'])

  // Then it stops saying the command could not start
  assert.equal(status, 1)
  assert.match(stdout, /^STOP: the test command could not start \(spawnSync acme-no-such-runner ENOENT\)/)
})
