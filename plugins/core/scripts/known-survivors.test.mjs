import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { mutatedText } from './mutated-text.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'known-survivors.mjs')
const FILE = join('web', 'docs', 'known-survivors.md')
const HEAD = '0123456789abcdef0123456789abcdef01234567'
const CONFIG = `import { defineConfig } from 'skrymer-ai'

export default defineConfig({ stacks: { 'kotlin-spring': { roots: ['api'] }, react: { roots: ['web'] } } })
`
const CART = `export function cartTotal(prices) {
  if (prices.length === 0) return 0
  return prices.reduce((sum, price) => sum + price, 0)
}
export const open = (a, b) =>
  a ||
  b
`
const BASE = { '.claude/skrymer-ai.config.mjs': CONFIG, 'web/package.json': '{ "dependencies": { "react": "^19.0.0" } }\n', 'api/build.gradle.kts': '', 'web/src/cart.ts': CART }

/**
 * A project whose sign-off's `pack.md` holds a triager's row for each of [survivors], `[line, end, mutation, cell]`
 * in `web/src/cart.ts`, from a sweep named [name] whose texts are read from [text], over [files].
 */
function project(survivors, { files = {}, name = 'react-web', text = CART } = {}) {
  const dir = gitProject({ ...BASE, ...files })
  sweepOf(dir, survivors, { name, text })
  return dir
}

function sweepOf(dir, survivors, { name = 'react-web', text = CART } = {}) {
  const out = `.git/skrymer-ai/mutation/${name}`
  const table = (head, lines) => [`| ${head.join(' | ')} |`, `|${head.map(() => ' --- |').join('')}`, ...lines.map((cells) => `| ${cells.join(' | ')} |`)].join('\n')
  const rows = survivors.map(([line, , , cell], at) => [`MT-${at + 1}`, `mutant-triager-${name}`, `web/src/cart.ts:${line}`, 'none', cell, 'test-gap', 'judge-only'])
  writeFiles(dir, {
    [`${out}.survivors.tsv`]: survivors.map(([line, , mutation]) => `web/src/cart.ts:${line}\t${mutation}\tSurvived\n`).join(''),
    [`${out}.mutated.json`]: JSON.stringify(survivors.map(([line, end]) => mutatedText(text, line, end))),
    [`${out}.log`]: `react (web) mutation sweep\nHEAD: ${HEAD}\n`,
    'pack.md': `## Sources\n\n${table(['agent', 'transcript', 'findings'], [['code-reviewer', 'c.jsonl', '0'], [`mutant-triager-${name}`, 't.jsonl', `survivors ${out}.survivors.tsv`]])}\n\n## Resolutions\n\n${table(['id', 'agent', 'finding', 'remedy', 'resolution', 'class', 'step'], rows)}\n`,
  })
}

const add = (dir) => runScript(SCRIPT, dir, ['add', 'pack.md'])
const standing = (dir, name = 'react-web') => runScript(SCRIPT, dir, ['standing', `.git/skrymer-ai/mutation/${name}.survivors.tsv`])
const rowsOf = (dir) => readFileSync(join(dir, FILE), 'utf8').split('\n').filter((line) => line.startsWith('| web/'))

const GUARD = [2, 2, 'ConditionalExpression → false', 'Equivalent: reduce from 0 returns 0 for an empty cart']
const GUARD_ROW = '| web/src/cart.ts | `ConditionalExpression → false` | `if (prices.length === 0) return 0` | equivalent | reduce from 0 returns 0 for an empty cart | 0123456789ab |'

test("the sign-off's standing verdicts are written under the stack's root, and a real gap or a fixed one isn't", () => {
  // Given a pack whose triager left an equivalent, a mutant over several lines killed by an e2e test, a gap a test now closes, and one decided
  const dir = project([
    GUARD,
    [6, 7, 'LogicalOperator → a && b', 'Killed by an out-of-scope layer: e2e/cart.spec.ts, "opens"'],
    [3, 3, 'ArithmeticOperator → sum - price', 'FIXED: cart > adds — red red/MT-3.log'],
    [1, 1, 'BlockStatement → {}', 'DECIDED: left to #12 — D-1'],
  ])

  // When they are added
  const { status, stdout } = add(dir)

  // Then the file holds the two that stand, each with its text, its verdict and the commit the sweep ran at
  assert.equal(status, 0, stdout)
  assert.equal(stdout, `known survivors: 2 standing in ${FILE}, 2 added.\n`)
  const [guard, or] = rowsOf(dir)
  assert.equal(guard, GUARD_ROW)
  assert.match(or, /^\| web\/src\/cart\.ts \| `LogicalOperator → a && b` \| `a \\\|\\\| … \(2 lines, [0-9a-f]{12}\)` \| killed by an out-of-scope layer \| e2e\/cart\.spec\.ts, "opens" \| 0123456789ab \|$/)
})

test('a verdict stands while its text does, wherever it moves, and is dropped once the text changes, is gone or is there twice', () => {
  // Given a file holding the verdicts on a guard and on a condition over several lines
  const verdicts = [GUARD, [6, 7, 'LogicalOperator → a && b', 'Equivalent: b implies a']]
  const after = (text) => {
    const dir = project(verdicts)
    add(dir)
    writeFiles(dir, { 'web/src/cart.ts': text })

    // When the code changes and the standing verdicts are asked for
    const { status, stdout } = standing(dir)
    assert.equal(status, 0, stdout)
    return { stdout, rows: rowsOf(dir).length }
  }

  // Then moved and re-indented code keeps both
  assert.deepEqual(after(`// a note\n\n${CART.replaceAll('  ', '    ')}`), { stdout: `${FILE}\n`, rows: 2 })
  // And a change to the second line of the condition drops its row, a second guard like the first drops that one, and a file that is gone drops both
  assert.deepEqual(after(CART.replace('  b\n', '  !b\n')), { stdout: `${FILE}\n`, rows: 1 })
  assert.deepEqual(after(`${CART}if (prices.length === 0) return 0\n`), { stdout: `${FILE}\n`, rows: 1 })
  assert.deepEqual(after(null), { stdout: 'none\n', rows: 0 })
})

test('a stack with no file has no standing verdicts, and asking writes none', () => {
  // Given a project that keeps no known survivors
  const dir = project([GUARD])

  // When its standing verdicts are asked for
  const { status, stdout } = standing(dir)

  // Then there are none, and the file isn't made
  assert.deepEqual([status, stdout, existsSync(join(dir, FILE))], [0, 'none\n', false])
})

test('a later verdict on the same mutant replaces the row, one kept as standing leaves it, and a mutant now killed takes it out', () => {
  // Given a file holding the guard's verdict, with a note of the user's below the table
  const dir = project([GUARD])
  add(dir)
  writeFileSync(join(dir, FILE), `${readFileSync(join(dir, FILE), 'utf8')}\nA note.\n`)
  const later = (cell) => {
    sweepOf(dir, [[...GUARD.slice(0, 3), cell]])

    // When the next sign-off adds what it judged
    const { status, stdout } = add(dir)
    assert.equal(status, 0, stdout)
    return rowsOf(dir)
  }

  // Then the row stays as it was, takes the new verdict, and goes, and the note is left alone
  assert.deepEqual(later('Equivalent: standing: reduce from 0'), [GUARD_ROW])
  assert.match(later('False survivor: page.test.ts kills it')[0], /\| false survivor \| page\.test\.ts kills it \|/)
  assert.deepEqual(later('FIXED: cart > empty — red red/MT-1.log'), [])
  assert.match(readFileSync(join(dir, FILE), 'utf8'), /\nA note\.\n$/)
})

test('code with a pipe, a backtick or a backslash comes back as it was', () => {
  // Given a survivor on a line that holds all three and starts with a backtick
  const text = '`${x}|`.match(/a\\|b/) || `|`\n'
  const dir = project([[1, 1, 'LogicalOperator → /a\\|b/.test(`${x}`) && `|`', 'Equivalent: x is never empty \\| null']], { files: { 'web/src/cart.ts': text }, text })
  add(dir)

  // When its standing verdict is asked for, and the same verdict is added again
  const asked = standing(dir)
  const again = add(dir)

  // Then it stands, as one row
  assert.equal(asked.stdout, `${FILE}\n`)
  assert.equal(again.stdout, `known survivors: 1 standing in ${FILE}, 0 added.\n`)
  assert.equal(rowsOf(dir).length, 1)
})

test('a verdict no script can key is named and left out, and a cell that names no verdict fails', () => {
  // Given a survivor whose line is in the file twice, and one whose cell gives no verdict
  const text = `${CART}export const none = () => {\n  return 0\n}\nexport const nil = () => {\n  return 0\n}\n`
  const twice = [9, 9, 'NumericLiteral → 1', 'Equivalent: never called']
  const dir = project([twice, GUARD], { files: { 'web/src/cart.ts': text }, text })
  const unsaid = project([[...GUARD.slice(0, 3), 'Dismissed: it makes no difference']])

  // When each is added
  const left = add(dir)
  const failed = add(unsaid)

  // Then the first is left out with why, and the second says what the cell must start with
  assert.equal(left.status, 0)
  assert.match(left.stdout, /^MT-1: not kept, since "return 0" is in web\/src\/cart\.ts 2 times/m)
  assert.equal(rowsOf(dir).length, 1)
  assert.equal(failed.status, 1)
  assert.match(failed.stdout, /^MT-1: .*starts with none of the verdicts.*Equivalent/m)
})

test('a pack with no triager writes nothing, a sweep from before the texts were kept says so, and a file without its table stops', () => {
  // Given a pack whose triager judged nothing, a sweep with no texts beside it, and a file someone rewrote
  const none = project([])
  const old = project([GUARD])
  writeFiles(old, { '.git/skrymer-ai/mutation/react-web.mutated.json': null })
  const rewritten = project([GUARD], { files: { [FILE]: '# Survivors\n' } })

  // When each is added
  const [quiet, early, broken] = [none, old, rewritten].map(add)

  // Then none is written, and the last two say why
  assert.deepEqual([quiet.status, quiet.stdout, existsSync(join(none, FILE))], [0, 'known survivors: none to keep.\n', false])
  assert.equal(early.status, 1)
  assert.match(early.stdout, /MT-1: .*react-web\.mutated\.json/)
  assert.deepEqual([broken.status, standing(rewritten).status], [1, 1])
  assert.match(broken.stdout, /^STOP: web\/docs\/known-survivors\.md has no table/)
})

test('a root inside another keeps its own file', () => {
  // Given a react stack at the project's root and one in a folder of it, and a survivor in the inner one
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['.', 'web'] } } })\n"
  const dir = project([GUARD], { files: { '.claude/skrymer-ai.config.mjs': config, 'package.json': '{ "dependencies": { "react": "^19.0.0" } }\n' } })

  // When its verdict is added
  const { status, stdout } = add(dir)

  // Then the inner root's file holds it, and is the one its next sweep is given
  assert.equal(status, 0, stdout)
  assert.deepEqual([rowsOf(dir), existsSync(join(dir, 'docs')), standing(dir).stdout], [[GUARD_ROW], false, `${FILE}\n`])
})

test('a sweep of another stack is not given this one, one with no survivors has none, and one that is not there stops', () => {
  // Given a file of the react stack's standing verdicts, a sweep of the backend, and one that left no survivor
  const dir = project([GUARD])
  add(dir)
  writeFiles(dir, { '.git/skrymer-ai/mutation/kotlin-spring-api.survivors.tsv': 'api/src/main/kotlin/Order.kt:3\tNegateConditionals → x\tSURVIVED\n', '.git/skrymer-ai/mutation/react-web-2.survivors.tsv': '' })

  // When the standing verdicts of each are asked for
  const [api, empty, gone] = ['kotlin-spring-api', 'react-web-2', 'react-web-3'].map((name) => standing(dir, name))

  // Then the first two have none, and the last names the path
  assert.deepEqual([api.stdout, empty.stdout, gone.status], ['none\n', 'none\n', 1])
  assert.match(gone.stdout, /^STOP: no survivors file at .*react-web-3\.survivors\.tsv/)
})
