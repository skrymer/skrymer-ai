import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { mutatedText } from './mutated-text.mjs'
import { codeNow, treeOf } from './sign-off-state.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'known-survivors.mjs')
const VERIFY = join(dirname(SCRIPT), 'verify-result.mjs')
const FILE = join('docs', 'known-survivors', 'web.md')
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

function sweepOf(dir, survivors, { name = 'react-web', text = CART, file = 'web/src/cart.ts' } = {}) {
  const out = `.git/skrymer-ai/mutation/${name}`
  const table = (head, lines) => [`| ${head.join(' | ')} |`, `|${head.map(() => ' --- |').join('')}`, ...lines.map((cells) => `| ${cells.join(' | ')} |`)].join('\n')
  const rows = survivors.map(([line, , , cell], at) => [`MT-${at + 1}`, `mutant-triager-${name}`, `${file}:${line} survives`, 'none', cell, 'test-gap', 'judge-only'])
  writeFiles(dir, {
    [`${out}.survivors.tsv`]: survivors.map(([line, , mutation]) => `${file}:${line}\t${mutation}\tSurvived\n`).join(''),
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

test("the sign-off's standing verdicts are written for the stack, and a real gap or a fixed one isn't", () => {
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
  const [or, guard] = rowsOf(dir)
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

test('a later verdict on the same mutant replaces the row, one kept as standing leaves it, and a mutant now killed or left to an issue takes it out', () => {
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
  assert.equal(later(GUARD[3]).length, 1)
  assert.deepEqual(later('DEFERRED: #12 — the test is left to it'), [])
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

  // Then none is written, and the last two say why, a sweep that kept no text failing nothing
  assert.deepEqual([quiet.status, quiet.stdout, existsSync(join(none, FILE))], [0, 'known survivors: none to keep.\n', false])
  assert.equal(early.status, 0)
  assert.match(early.stdout, /MT-1: not kept, .*react-web\.mutated\.json/)
  assert.deepEqual([broken.status, standing(rewritten).status], [1, 1])
  assert.match(broken.stdout, /^STOP: docs\/known-survivors\/web\.md has no table/)
})

test('a root inside another keeps its own file', () => {
  // Given a react stack at the project's root and one in a folder of it, and a survivor in the inner one
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['.', 'web'] } } })\n"
  const dir = project([GUARD], { files: { '.claude/skrymer-ai.config.mjs': config, 'package.json': '{ "dependencies": { "react": "^19.0.0" } }\n' } })

  // When its verdict is added
  const { status, stdout } = add(dir)

  // Then the inner root's file holds it, and is the one its next sweep is given
  assert.equal(status, 0, stdout)
  assert.deepEqual([rowsOf(dir), readdirSync(join(dir, 'docs', 'known-survivors')), standing(dir).stdout], [[GUARD_ROW], ['web.md'], `${FILE}\n`])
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

test('a row dropped or added leaves the walk and the build check standing, uncommitted and committed', () => {
  // Given a web app whose criterion was walked at a commit, with a standing verdict on code that has since changed
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['web'] }, 'web-e2e': { roots: ['web'] } } })\n"
  const issue = '# Carts\n\n## Acceptance criteria\n\n- [ ] An empty cart totals 0\n'
  const dir = project([GUARD], { files: { '.claude/skrymer-ai.config.mjs': config, 'issue.md': issue, '.gitignore': 'shot.png\npack.md\n', 'shot.png': 'png' } })
  add(dir)
  writeFiles(dir, { 'web/src/cart.ts': CART.replace('prices.length === 0', '!prices.length'), 'shot.png': 'png' })
  const commit = (message) => (git(dir, 'add', '-A'), git(dir, 'commit', '-qm', message))
  commit('Read an empty cart by its length')
  const verify = (...args) => {
    const { status, out } = runScript(VERIFY, dir, args)
    assert.equal(status, 0, out)
  }
  verify('head', '8')
  for (const target of ['desktop', 'phone']) verify('record', 'AC-8.1', target, 'pass', '--screenshot', 'shot.png')
  const walked = git(dir, 'rev-parse', 'HEAD')
  const code = treeOf(dir, walked, ['web'])
  const stands = () => {
    assert.deepEqual(codeNow(dir, ['web']), { trees: [code], untracked: [] })
    assert.equal(treeOf(dir, 'HEAD', ['web']), code)
    verify('head', '8')
    verify('check', '8', '--issue', 'issue.md')
  }

  // When the row is dropped, then committed, and a new one is added, then committed
  assert.equal(standing(dir).stdout, 'none\n')
  assert.match(git(dir, 'status', '--short'), /known-survivors/)
  stands()
  commit('Drop the retired verdict')
  stands()
  sweepOf(dir, [[3, 3, 'ArithmeticOperator → sum - price', 'Equivalent: every price is 0']])
  assert.equal(add(dir).status, 0)
  assert.match(git(dir, 'status', '--short'), /known-survivors/)

  // Then the code is what was walked and checked, each time
  stands()
  commit('Keep a verdict')
  stands()
})

test('two branches that each add a verdict apart merge, and a conflict of adjacent ones is settled by keeping both sides', () => {
  // Given a file holding verdicts on a list's lines, and three branches that add one: two far apart and two side by side
  const names = ['a', 'd', 'e', 'f', 'g', 'i']
  const text = [...'abcdefghi'].map((name) => `const ${name} = 1\n`).join('')
  const verdict = (name) => [text.split('\n').indexOf(`const ${name} = 1`) + 1, undefined, 'NumericLiteral → 0', 'Equivalent: never read']
  const dir = project(names.map(verdict), { files: { 'web/src/cart.ts': text, '.gitignore': 'pack.md\n' }, text })
  add(dir)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Keep the verdicts')
  const branch = (name, from, given) => {
    git(dir, 'switch', '-qc', name, from)
    sweepOf(dir, [verdict(given)], { text })
    assert.equal(add(dir).status, 0)
    git(dir, 'commit', '-qam', `Keep ${given}`)
  }
  branch('one', 'feature', 'b')
  branch('two', 'feature', 'h')

  branch('three', 'feature', 'c')
  const listed = () => rowsOf(dir).map((row) => /const (\w)/.exec(row)[1]).join('')

  // When the first is merged into the second
  git(dir, 'switch', '-q', 'two')
  git(dir, 'merge', '-q', '-m', 'Merge one', 'one')

  // Then every row is there once, in the order of its text
  assert.equal(listed(), 'abdefghi')

  // And the third, whose row is beside the first's, conflicts, and is refused while the markers are there
  assert.throws(() => git(dir, 'merge', '-q', '-m', 'Merge three', 'three'))
  const conflicted = readFileSync(join(dir, FILE), 'utf8')
  assert.match(conflicted, /^<{7} /m)
  assert.match(standing(dir).stdout, /^STOP: docs\/known-survivors\/web\.md holds a merge conflict\. Keep the rows of both sides/)

  // And it is still refused with only the line between the sides left, which would end the table there
  writeFileSync(join(dir, FILE), conflicted.replace(/^(?:<{7}|>{7}).*\n/gm, ''))
  assert.match(standing(dir).stdout, /^STOP: docs\/known-survivors\/web\.md holds a merge conflict/)

  // And with both sides' rows kept and the marker lines gone, one twice, they are sorted again and there once
  writeFileSync(join(dir, FILE), conflicted.replace(/^(?:<{7}|={7}|>{7}).*\n/gm, '') + `${rowsOf(dir)[0]}\n`)
  assert.equal(standing(dir).stdout, 'docs/known-survivors/web.md\n')
  assert.equal(listed(), 'abcdefghi')
})

test('each root has a file of its own, whatever its name', () => {
  // Given a stack at the top, a nested one and two whose names a dash or an underscore would confuse with it
  const roots = ['.', 'apps/web', 'apps-web', 'apps__web']
  const config = `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ${JSON.stringify(roots)} } } })\n`
  const at = roots.map((root) => (root === '.' ? 'src/cart.ts' : `${root}/src/cart.ts`))
  const packages = Object.fromEntries(roots.map((root) => [`${root === '.' ? '' : `${root}/`}package.json`, '{ "dependencies": { "react": "^19.0.0" } }\n']))
  const dir = gitProject({ ...BASE, ...packages, '.claude/skrymer-ai.config.mjs': config, ...Object.fromEntries(at.map((file) => [file, CART])) })

  // When a verdict is added for each
  for (const file of at) {
    sweepOf(dir, [GUARD], { file })
    const { status, stdout } = add(dir)
    assert.equal(status, 0, stdout)
  }

  // Then there are four files, each with its own row
  assert.deepEqual(readdirSync(join(dir, 'docs', 'known-survivors')).sort(), ['_.md', 'apps-web.md', 'apps__web.md', 'apps_-_-web.md'].sort())
})

test('a row that names another line than its survivor stops the add, so two swapped rows keep nothing', () => {
  // Given a pack whose two rows changed places, and one that names line 23 for line 2
  const dir = project([GUARD, [3, 3, 'ArithmeticOperator → sum - price', 'Equivalent: every price is 0']])
  const pack = readFileSync(join(dir, 'pack.md'), 'utf8')
  const swapped = pack.replace('cart.ts:2 ', 'cart.ts:0 ').replace('cart.ts:3 ', 'cart.ts:2 ').replace('cart.ts:0 ', 'cart.ts:3 ')

  // When each is added
  const [one, other] = [swapped, pack.replace('cart.ts:2 ', 'cart.ts:23 ')].map((text) => {
    writeFileSync(join(dir, 'pack.md'), text)
    return add(dir)
  })

  // Then each stops at the first row, and nothing is written
  for (const { status, stdout } of [one, other]) {
    assert.equal(status, 1)
    assert.match(stdout, /^STOP: MT-1: its finding doesn't name web\/src\/cart\.ts:2, the survivor at its place/)
  }
  assert.equal(existsSync(join(dir, FILE)), false)
})

test('each verdict is read as a triager may spell it, and one it was unsure of, or that is a gap with none kept, leaves no file', () => {
  // Given the same survivor under each spelling
  const kept = (cell) => {
    const dir = project([[...GUARD.slice(0, 3), cell]])
    const { status, stdout } = add(dir)
    assert.equal(status, 0, stdout)
    return existsSync(join(dir, FILE)) ? rowsOf(dir)[0].split(' | ').slice(3, 5) : null
  }

  // When each is added, then its verdict and evidence are read, and a gap writes nothing
  assert.deepEqual(kept('Presentation only: the design doc says nothing'), ['presentation only', 'the design doc says nothing'])
  assert.deepEqual(kept('**Presentation-only** — the design doc says nothing'), ['presentation only', 'the design doc says nothing'])
  assert.deepEqual(kept('Killed by an out of scope layer: e2e/cart.spec.ts'), ['killed by an out-of-scope layer', 'e2e/cart.spec.ts'])
  assert.equal(kept('UNSURE: a run on a phone would say'), null)
  assert.equal(kept('Real-gap: left to #12'), null)
})

test('a cell that says its verdict stands keeps the row there is, and never puts back one a person deleted', () => {
  for (const cell of ['standing: reduce from 0 returns 0', 'standing: equivalent — reduce from 0', 'Equivalent: standing: reduce from 0']) {
    // Given a pack whose cell quotes the standing row, in one of the forms a triager uses
    const dir = project([GUARD])
    add(dir)
    sweepOf(dir, [[...GUARD.slice(0, 3), cell]])

    // When it is added, and again once a person deleted the row to overturn it
    const there = add(dir)
    const rows = rowsOf(dir)
    writeFileSync(join(dir, FILE), readFileSync(join(dir, FILE), 'utf8').replace(`${GUARD_ROW}\n`, ''))
    const gone = add(dir)

    // Then the row stands as it was, and once deleted isn't put back
    assert.deepEqual([there.status, rows], [0, [GUARD_ROW]], cell)
    assert.equal(gone.status, 0, cell)
    assert.match(gone.stdout, /^MT-1: not kept, since docs\/known-survivors\/web\.md no longer holds the verdict/m)
    assert.deepEqual(rowsOf(dir), [])
  }
})

test("each stack's triager is read by its own rows", () => {
  // Given a pack holding two stacks' triagers, one survivor each
  const dir = project([GUARD], { files: { 'api/src/main/kotlin/Order.kt': CART } })
  const web = readFileSync(join(dir, 'pack.md'), 'utf8')
  sweepOf(dir, [[3, 3, 'Math → x', 'Equivalent: every price is 0']], { name: 'kotlin-spring-api', file: 'api/src/main/kotlin/Order.kt' })
  const api = readFileSync(join(dir, 'pack.md'), 'utf8')
  const last = (text, start) => text.split('\n').filter((line) => line.startsWith(start)).at(-1)
  writeFileSync(join(dir, 'pack.md'), api.replace(last(api, '| mutant-triager'), `${last(web, '| mutant-triager')}\n${last(api, '| mutant-triager')}`).replace(last(api, '| MT-1'), `${last(web, '| MT-1')}\n${last(api, '| MT-1').replace('MT-1', 'MT-2')}`))

  // When the verdicts are added
  const { status, stdout } = add(dir)

  // Then each stack's file holds its own
  assert.equal(status, 0, stdout)
  assert.deepEqual(rowsOf(dir), [GUARD_ROW])
  assert.match(readFileSync(join(dir, 'docs/known-survivors/api.md'), 'utf8'), /^\| api\/src\/main\/kotlin\/Order\.kt .*every price is 0/m)
})

test('asked from a folder that is not the project, it stops rather than say that nothing stands', () => {
  // Given a project with a standing verdict and its survivors file's full path
  const dir = project([GUARD])
  add(dir)
  const survivors = join(dir, '.git/skrymer-ai/mutation/react-web.survivors.tsv')

  // When it is asked for from the scripts' folder, and from the project
  const elsewhere = runScript(SCRIPT, dirname(SCRIPT), ['standing', survivors])
  const here = runScript(SCRIPT, dir, ['standing', survivors])

  // Then the first stops and says where to run it, and the second names the file
  assert.equal(elsewhere.status, 1)
  assert.match(elsewhere.stdout, /^STOP: .*web\/src\/cart\.ts.*Run this from the project root/)
  assert.equal(here.stdout, `${FILE}\n`)
})
