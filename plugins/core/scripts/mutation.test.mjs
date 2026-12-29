import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { eventsFile, readEvents } from './events.mjs'
import { gitProject as fixture, git, runScript } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'mutation.mjs')

/**
 * A stand-in engine: run in the stack root, it records the arguments it was given, then copies
 * `engine-report` (beside it) to the report path, unless there is none.
 */
const ENGINE = `
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
const [report, ...args] = process.argv.slice(2)
writeFileSync('engine-args.json', JSON.stringify(args))
console.log('engine ran')
if (existsSync('engine-report')) {
  mkdirSync(dirname(report), { recursive: true })
  copyFileSync('engine-report', report)
}
`

/** A project config enabling kotlin-spring under `api` and react under `web`, each running the stand-in engine. */
const CONFIG = `
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: {
    'kotlin-spring': { roots: ['api'], mutation: { run: ['node', 'engine.mjs', 'out/mutations.xml', '-PmutationTargets={targets}'], report: 'out/mutations.xml' } },
    react: { roots: ['web'], mutation: { run: ['node', 'engine.mjs', 'out/mutation.json', '--mutate', '{targets}'], report: 'out/mutation.json' } },
  },
})
`

const BASE = {
  '.claude/skrymer-ai.config.mjs': CONFIG,
  'api/engine.mjs': ENGINE,
  'web/engine.mjs': ENGINE,
  'api/build.gradle.kts': '',
  'web/package.json': '{ "dependencies": { "react": "^19.0.0" } }\n',
  'api/src/main/kotlin/acme/shop/Order.kt': 'package acme.shop\n\nclass Order\n',
  'web/src/utils/cart.ts': 'export const total = 0\n',
  'README.md': '# acme\n',
}

const IGNORE = '.gitignore'

/** A project from [base] on a feature branch with [branch] uncommitted on top, ignoring what the stand-in engine leaves. */
const gitProject = (branch = {}, base = BASE) => fixture({ ...base, [IGNORE]: 'engine-args.json\nout/\nengine-report\n' }, branch)

/** Runs the sweep script in [dir] with [args], without a memory cap so the result is the same on any machine. */
function sweep(dir, ...args) {
  return runScript(SCRIPT, dir, args, { SKRYMER_AI_MUTATION_CAP: 'off' })
}

const outFile = (dir, name) => join(dir, '.git', 'skrymer-ai', 'mutation', name)

const pitestReport = (...rows) => `<?xml version="1.0" encoding="UTF-8"?>
<mutations>
${rows
  .map(
    ([detected, status, line]) =>
      `<mutation detected='${detected}' status='${status}'><sourceFile>Order.kt</sourceFile><mutatedClass>acme.shop.Order</mutatedClass><lineNumber>${line}</lineNumber><mutator>org.pitest.mutationtest.engine.gregor.mutators.NegateConditionalsMutator</mutator><description>negated conditional</description></mutation>`
  )
  .join('\n')}
</mutations>
`

test('the plan names each stack the branch touches and skips the rest with a note', () => {
  // Given a branch that changes Kotlin source and the README, and nothing under the React root
  const dir = gitProject({ 'api/src/main/kotlin/acme/shop/Order.kt': 'package acme.shop\n\nclass Order(val id: Int)\n', 'README.md': '# acme shop\n' })

  // When the plan runs
  const { status, out } = sweep(dir)

  // Then kotlin-spring is scoped to the changed file with its run command, and react is skipped naming the change count
  assert.equal(status, 0, out)
  assert.match(out, /kotlin-spring \(api\): 1 file/)
  assert.match(out, /api\/src\/main\/kotlin\/acme\/shop\/Order\.kt/)
  assert.match(out, /mutation\.mjs run kotlin-spring api/)
  assert.match(out, /react \(web\): SKIP — none of the 2 files the branch changed is mutable source/)
})

test('the plan leaves out tests, deleted files and files outside the source globs, and counts untracked ones', () => {
  // Given a branch that adds an untracked hook, edits a colocated test, deletes a util and touches a config
  const dir = gitProject(
    { 'web/src/utils/cart.test.ts': 'test()\n', 'web/src/hooks/useCart.ts': 'export {}\n', 'web/src/utils/cart.ts': null, 'web/package.json': '{ "dependencies": { "react": "^19.1.0" } }\n' },
    { ...BASE, 'web/src/utils/cart.test.ts': '' }
  )

  // When the plan runs
  const { status, out } = sweep(dir)

  // Then only the untracked hook is in react's scope
  assert.equal(status, 0, out)
  assert.match(out, /react \(web\): 1 file/)
  assert.match(out, /web\/src\/hooks\/useCart\.ts/)
  assert.doesNotMatch(out, /cart\.test\.ts|utils\/cart\.ts|package\.json/)
})

test('a branch with no change at all stops the plan instead of skipping every stack', () => {
  // Given a feature branch identical to its base
  const dir = gitProject()

  // When the plan runs
  const { status, out } = sweep(dir)

  // Then it stops, saying the branch holds no change
  assert.equal(status, 1)
  assert.match(out, /STOP: the branch holds no change since/)
  assert.doesNotMatch(out, /SKIP/)
})

test('a repo without origin stops the plan, saying the base is unresolved', () => {
  // Given a project with a change but no origin to measure it from
  const dir = gitProject({ 'README.md': '# changed\n' })
  git(dir, 'remote', 'remove', 'origin')

  // When the plan runs
  const { status, out } = sweep(dir)

  // Then it stops on the missing baseline rather than reporting an empty scope
  assert.equal(status, 1)
  assert.match(out, /STOP: .*no baseline to compare with/)
})

test('a sweep writes the undetected mutants of the changed lines, stamped with HEAD and git status in its log', () => {
  // Given a branch changing lines 3 to 5 of Order.kt, and an engine whose report has two undetected mutants and one killed
  const dir = gitProject({
    'api/src/main/kotlin/acme/shop/Order.kt': 'package acme.shop\n\nclass Order(\n  val id: Int\n)\n',
    'api/engine-report': pitestReport(['false', 'SURVIVED', 3], ['true', 'KILLED', 3], ['false', 'NO_COVERAGE', 5]),
  })

  // When kotlin-spring's sweep runs
  const { status, out } = sweep(dir, 'run', 'kotlin-spring')

  // Then the engine got the pitest targets, the survivors file holds the two rows, and the log carries the stamp
  assert.equal(status, 0, out)
  const args = JSON.parse(readFileSync(join(dir, 'api', 'engine-args.json'), 'utf8'))
  assert.deepEqual(args, ['-PmutationTargets=acme.shop.Order,acme.shop.Order$*,acme.shop.OrderKt'])
  assert.equal(
    readFileSync(outFile(dir, 'kotlin-spring-api.survivors.tsv'), 'utf8'),
    'api/src/main/kotlin/acme/shop/Order.kt:3\tNegateConditionals → negated conditional\tSURVIVED\n' +
      'api/src/main/kotlin/acme/shop/Order.kt:5\tNegateConditionals → negated conditional\tNO_COVERAGE\n'
  )
  const log = readFileSync(outFile(dir, 'kotlin-spring-api.log'), 'utf8')
  assert.match(log, new RegExp(`HEAD: ${git(dir, 'rev-parse', 'HEAD')}`))
  assert.match(log, / M api\/src\/main\/kotlin\/acme\/shop\/Order\.kt/)
  assert.match(log, /engine ran/)
  assert.match(out, /3 mutants, 1 detected, 2 undetected/)
})

test('a line of the change hands over one mutant, the same for the same report, and an untouched line none', () => {
  // Given a file whose second line the branch changed and whose fourth it left, each with undetected mutants, and a report that lists them in another order
  const mutant = (line, mutatorName, replacement) => ({ mutatorName, replacement, status: 'Survived', location: { start: { line } } })
  const mutants = [mutant(2, 'StringLiteral', '""'), mutant(2, 'EqualityOperator', '<='), mutant(2, 'ConditionalExpression', 'true'), mutant(4, 'BooleanLiteral', 'false')]
  const report = (list) => JSON.stringify({ files: { 'src/utils/cart.ts': { mutants: list } } })
  const base = { ...BASE, 'web/src/utils/cart.ts': 'const a = 1\nconst b = 1\nconst c = 1\nconst d = 1\n' }
  const survivors = [mutants, mutants.toReversed()].map((list) => {
    const dir = gitProject({ 'web/src/utils/cart.ts': 'const a = 1\nconst b = 2\nconst c = 1\nconst d = 1\n', 'web/engine-report': report(list) }, base)

    // When each is swept
    const { status, out } = sweep(dir, 'run', 'react', 'web')

    // Then the output counts what was held back
    assert.equal(status, 0, out)
    assert.match(out, /4 mutants, 0 detected, 4 undetected\n {2}to judge: 1, one per changed line; held back: 1 on lines the branch didn't change, 2 on a line that already has one/)
    return readFileSync(outFile(dir, 'react-web.survivors.tsv'), 'utf8')
  })

  // And both hand over the same one, which changes logic rather than a literal
  assert.deepEqual(survivors, Array(2).fill('web/src/utils/cart.ts:2\tConditionalExpression → true\tSurvived\n'))
})

test('the lines beside a deletion count as changed, a moved line doesn’t, and a new or oddly named file counts whole', () => {
  // Given a guard deleted from between two lines, a file moved with one line changed, one only moved, a new file, and one git quotes the name of
  const four = 'const a = 1\nconst b = 1\nconst c = 1\nconst d = 1\nconst e = 1\nconst f = 1\n'
  const base = { ...BASE, 'web/src/utils/cart.ts': four, 'web/src/utils/old.ts': four.replaceAll('const', 'let'), 'web/src/utils/still.ts': four.replaceAll('const', 'var'), 'web/src/utils/q"x.ts': 'const a = 1\n' }
  const files = { 'cart.ts': four.replace('const c = 1\n', ''), 'old.ts': null, 'moved.ts': four.replaceAll('const', 'let').replace('let e = 1', 'let e = 2'), 'still.ts': null, 'rested.ts': four.replaceAll('const', 'var'), 'new.ts': '++ b/x\nconst z = 1\n', 'q"x.ts': 'const a = 2\n' }
  const mutants = [1, 2, 3, 4, 5, 6].map((line) => ({ mutatorName: 'BooleanLiteral', replacement: 'x', status: 'Survived', location: { start: { line } } }))
  const report = JSON.stringify({ files: Object.fromEntries(['cart.ts', 'moved.ts', 'rested.ts', 'new.ts', 'q"x.ts'].map((name) => [`src/utils/${name}`, { mutants: mutants.slice(0, name === 'new.ts' ? 2 : name === 'q"x.ts' ? 1 : 5) }])) })
  const dir = gitProject({ ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`web/src/utils/${name}`, text])), 'web/engine-report': report }, base)
  git(dir, 'add', '-A', 'web/src')

  // When the branch is swept
  const { status, out } = sweep(dir, 'run', 'react', 'web')

  // Then the survivors are those lines
  assert.equal(status, 0, out)
  const lines = readFileSync(outFile(dir, 'react-web.survivors.tsv'), 'utf8').trim().split('\n').map((line) => /utils\/(.*?)\t/.exec(line)[1])
  assert.deepEqual(lines.sort(), ['cart.ts:2', 'cart.ts:3', 'moved.ts:5', 'new.ts:1', 'new.ts:2', 'q"x.ts:1'])
})

test('a re-sweep reads the changed lines of a file whose name git quotes', () => {
  // Given a swept file with a quote and an accent in its name, and a fix to its second line
  const undetected = [1, 2].map((line) => ({ mutatorName: 'BooleanLiteral', replacement: 'x', status: 'Survived', location: { start: { line } } }))
  const dir = swept({ 'web/src/utils/sø"x.ts': 'const a = 1\nconst b = 1\n', 'web/engine-report': JSON.stringify({ files: { 'src/utils/sø"x.ts': { mutants: undetected } } }) })
  write(dir, 'web/src/utils/sø"x.ts', 'const a = 1\nconst b = 3\n')

  // When it is swept again
  const { status, out } = sweep(dir, 'run', 'react', 'web', '--re-sweep')

  // Then the fixed line is handed over
  assert.equal(status, 0, out)
  assert.equal(readFileSync(outFile(dir, 'react-web-2.survivors.tsv'), 'utf8'), 'web/src/utils/sø"x.ts:2\tBooleanLiteral → x\tSurvived\n')
})

test('a mutant of a condition over several lines counts when any of them changed, and one of a whole function only where nothing else covers the line', () => {
  // Given a branch that changes the last line of a condition inside a function
  const text = (limit) => `export const open = (a, b) => {\n  return (\n    a &&\n    b > ${limit}\n  )\n}\n`
  const spans = [['LogicalOperator', 3, 4], ['BlockStatement', 1, 6], ['ConditionalExpression', 2, 3]]
  const mutants = spans.map(([mutatorName, line, end]) => ({ mutatorName, replacement: 'x', status: 'Survived', location: { start: { line }, end: { line: end } } }))
  const dir = gitProject({ 'web/src/utils/cart.ts': text(1), 'web/engine-report': JSON.stringify({ files: { 'src/utils/cart.ts': { mutants } } }) }, { ...BASE, 'web/src/utils/cart.ts': text(0) })

  // When it is swept
  const { status, out } = sweep(dir, 'run', 'react', 'web')

  // Then the condition's mutant is handed over alone
  assert.equal(status, 0, out)
  assert.equal(readFileSync(outFile(dir, 'react-web.survivors.tsv'), 'utf8'), 'web/src/utils/cart.ts:3\tLogicalOperator → x\tSurvived\n')
})

test("a sweep keeps each survivor's mutated text beside the survivors file, in its order, and a sweep of another branch clears it", () => {
  // Given a branch with a survivor on one line and one over several
  const mutant = (mutatorName, line, end) => ({ mutatorName, replacement: 'x', status: 'Survived', location: { start: { line }, end: { line: end } } })
  const report = JSON.stringify({ files: { 'src/utils/cart.ts': { mutants: [mutant('NumericLiteral', 1, 1), mutant('LogicalOperator', 3, 4)] } } })
  const dir = gitProject({ 'web/src/utils/cart.ts': '  const limit = 2\nexport const open = (a, b) =>\n  a &&\n  b > limit\n', 'web/engine-report': report })

  // When it is swept
  const { status, out } = sweep(dir, 'run', 'react', 'web')

  // Then each line of the survivors file has its text, the one over several lines by its first line and a digest
  assert.equal(status, 0, out)
  const texts = JSON.parse(readFileSync(outFile(dir, 'react-web.mutated.json'), 'utf8'))
  assert.equal(texts.length, readFileSync(outFile(dir, 'react-web.survivors.tsv'), 'utf8').trim().split('\n').length)
  assert.equal(texts[0], 'const limit = 2')
  assert.match(texts[1], /^a && … \(2 lines, [0-9a-f]{12}\)$/)

  // And a second branch's first sweep leaves none of a numbered one's
  writeFileSync(outFile(dir, 'react-web-2.mutated.json'), '[]')
  git(dir, 'switch', '-qc', 'second')
  assert.equal(sweep(dir, 'run', 'react', 'web').status, 0)
  assert.equal(existsSync(outFile(dir, 'react-web-2.mutated.json')), false)
})

test('a re-sweep hands over only the lines changed since the last sweep', () => {
  // Given a file swept with two changed lines, and a fix to the second of them
  const undetected = [1, 2].map((line) => ({ mutatorName: 'BooleanLiteral', replacement: 'x', status: 'Survived', location: { start: { line } } }))
  const dir = swept({ 'web/src/utils/cart.ts': 'const a = 1\nconst b = 1\n', 'web/engine-report': JSON.stringify({ files: { 'src/utils/cart.ts': { mutants: undetected } } }) })
  assert.equal(readFileSync(outFile(dir, 'react-web.survivors.tsv'), 'utf8').split('\n').filter(Boolean).length, 2)
  write(dir, 'web/src/utils/cart.ts', 'const a = 1\nconst b = 3\n')

  // When it is swept again for the fix
  const { status, out } = sweep(dir, 'run', 'react', 'web', '--re-sweep')

  // Then only the fixed line is handed over
  assert.equal(status, 0, out)
  assert.equal(readFileSync(outFile(dir, 'react-web-2.survivors.tsv'), 'utf8'), 'web/src/utils/cart.ts:2\tBooleanLiteral → x\tSurvived\n')
  assert.match(out, /held back: 1 on lines not changed since the last sweep, 0 on a line that already has one/)
})

test('a sweep on an issue’s branch logs its stack, kind and the engine’s exit', () => {
  // Given a change on a branch of issue 42
  const dir = gitProject({ 'web/src/utils/cart.ts': 'export const total = 1\n', 'web/engine-report': JSON.stringify({ files: { 'src/utils/cart.ts': { mutants: [{ mutatorName: 'BooleanLiteral', status: 'Killed', location: { start: { line: 1 } } }] } } }) })
  git(dir, 'switch', '-qc', '42-cart-total')

  // When react's sweep runs
  const { status, out } = sweep(dir, 'run', 'react', 'web')

  // Then the issue's event log holds it
  assert.equal(status, 0, out)
  const [{ type, stack, kind, exit, ms }] = readEvents(eventsFile(join(dir, '.git'), '42'))
  assert.deepEqual({ type, stack, kind, exit, timed: ms > 0 }, { type: 'mutation', stack: 'react (web)', kind: 'full', exit: 0, timed: true })
})

test('a sweep with nothing undetected writes an empty survivors file', () => {
  // Given a branch changing a util, and an engine whose report has only a killed mutant
  const report = JSON.stringify({ schemaVersion: '1.0', files: { 'src/utils/cart.ts': { mutants: [{ mutatorName: 'BooleanLiteral', replacement: 'false', status: 'Killed', location: { start: { line: 1 } } }] } } })
  const dir = gitProject({ 'web/src/utils/cart.ts': 'export const total = 1\n', 'web/engine-report': report })

  // When react's sweep runs, naming its root
  const { status, out } = sweep(dir, 'run', 'react', 'web')

  // Then the engine got the file as its --mutate list and the survivors file is empty
  assert.equal(status, 0, out)
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'web', 'engine-args.json'), 'utf8')), ['--mutate', 'src/utils/cart.ts'])
  assert.equal(readFileSync(outFile(dir, 'react-web.survivors.tsv'), 'utf8'), '')
  assert.match(out, /1 mutant, 1 detected, 0 undetected/)
})

test('a sweep whose scope resolves to no files is an error and runs no engine', () => {
  // Given a branch that changes only the README
  const dir = gitProject({ 'README.md': '# acme shop\n' })

  // When kotlin-spring's sweep runs
  const { status, out } = sweep(dir, 'run', 'kotlin-spring')

  // Then it fails, saying the scope is empty, and the engine never ran
  assert.equal(status, 1)
  assert.match(out, /kotlin-spring \(api\): the scope resolved to no files/)
  assert.equal(existsSync(join(dir, 'api', 'engine-args.json')), false)
})

test('a report left by an earlier sweep is never read as this one’s', () => {
  // Given a stale report from an earlier sweep, and an engine that writes none this time
  const dir = gitProject({ 'api/src/main/kotlin/acme/shop/Order.kt': 'package acme.shop\n\nclass Order(val id: Int)\n', 'api/out/mutations.xml': pitestReport(['false', 'SURVIVED', 3]) })

  // When kotlin-spring's sweep runs
  const { status, out } = sweep(dir, 'run', 'kotlin-spring')

  // Then it fails for want of a report and writes no survivors file
  assert.equal(status, 1)
  assert.match(out, /the engine wrote no report at api\/out\/mutations\.xml/)
  assert.equal(existsSync(outFile(dir, 'kotlin-spring-api.survivors.tsv')), false)
})

test('a report with no mutants is an error, never a zero-mutant pass', () => {
  // Given an engine whose report holds no mutants at all
  const dir = gitProject({ 'api/src/main/kotlin/acme/shop/Order.kt': 'package acme.shop\n\nclass Order(val id: Int)\n', 'api/engine-report': pitestReport() })

  // When kotlin-spring's sweep runs
  const { status, out } = sweep(dir, 'run', 'kotlin-spring')

  // Then it fails, saying the engine made no mutants over a non-empty scope
  assert.equal(status, 1)
  assert.match(out, /the engine made no mutants over 1 file/)
})

test('a sweep for a pack the project does not enable names the ones it can run', () => {
  // Given a project with a change
  const dir = gitProject({ 'README.md': '# acme shop\n' })

  // When a sweep is asked for a pack outside the config
  const { status, out } = sweep(dir, 'run', 'web-e2e')

  // Then it fails, listing the stacks that have an engine
  assert.equal(status, 1)
  assert.match(out, /no stack "web-e2e" with a mutation engine\. Stacks: kotlin-spring \(api\), react \(web\)/)
})

test('the plan leaves out prototypes, named or in a prototype folder', () => {
  // Given a react root whose branch changes a component, a prototype beside it and a file in a prototype folder
  const config = `export default {
  stacks: { react: { roots: ['web'], mutation: { run: ['node', 'engine.mjs', 'out/mutation.json', '--mutate', '{targets}'], report: 'out/mutation.json' } } },
}
`
  const base = { '.claude/skrymer-ai.config.mjs': config, 'web/engine.mjs': ENGINE, 'web/package.json': '{}', 'README.md': '# acme\n' }
  const dir = gitProject(
    {
      'web/src/checkout/Cart.tsx': 'export {}\n',
      'web/src/checkout/Cart.prototype.tsx': 'export {}\n',
      'web/src/prototype/Basket.tsx': 'export {}\n',
    },
    base
  )

  // When the plan runs
  const { status, out } = sweep(dir)

  // Then only the component is in react's scope
  assert.equal(status, 0, out)
  assert.match(out, /react \(web\): 1 file/)
  assert.doesNotMatch(out, /prototype/)
})

test('the plan leaves out what the TDD gate ignores: a pack’s stories and generated code, and the project’s own list', () => {
  // Given a react root whose branch changes a component, its story, a generated route tree and a generated API schema the project ignores
  const config = `export default {
  stacks: { react: { roots: ['web'], mutation: { run: ['node', 'engine.mjs', 'out/mutation.json', '--mutate', '{targets}'], report: 'out/mutation.json' } } },
  tdd: { ignore: ['web/src/api/schema.ts'] },
}
`
  const base = { '.claude/skrymer-ai.config.mjs': config, 'web/engine.mjs': ENGINE, 'web/package.json': '{}', 'README.md': '# acme\n' }
  const dir = gitProject(
    {
      'web/src/components/Button.tsx': 'export {}\n',
      'web/src/components/Button.stories.tsx': 'export {}\n',
      'web/src/routeTree.gen.ts': 'export {}\n',
      'web/src/api/schema.ts': 'export {}\n',
    },
    base
  )

  // When the plan runs
  const { status, out } = sweep(dir)

  // Then only the component is in react's scope
  assert.equal(status, 0, out)
  assert.match(out, /react \(web\): 1 file/)
  assert.doesNotMatch(out, /stories|routeTree|schema/)
})

/** An engine that writes its report, then dies as one killed for memory does. */
const DYING_ENGINE = `${ENGINE}\nprocess.kill(process.pid, 'SIGKILL')\n`

const strykerReport = (...statuses) =>
  JSON.stringify({ schemaVersion: '1.0', files: { 'src/utils/cart.ts': { mutants: statuses.map((status) => ({ mutatorName: 'BooleanLiteral', replacement: 'false', status, location: { start: { line: 1 } } })) } } })

/** A Stryker report with, for each file under `web`, one mutant per status given. */
const reportOf = (files) => JSON.stringify({ files: Object.fromEntries(Object.entries(files).map(([file, statuses]) => [file, JSON.parse(strykerReport(...statuses)).files['src/utils/cart.ts']])) })

/** A project whose react stack has two uncommitted files on the branch, swept in full. */
function swept(branch = {}, base = BASE) {
  const dir = gitProject(
    { 'web/src/utils/cart.ts': 'export const total = 1\n', 'web/src/utils/tax.ts': 'export const rate = 1\n', 'web/engine-report': reportOf({ 'src/utils/cart.ts': ['Survived'], 'src/utils/tax.ts': ['Killed'] }), ...branch },
    base
  )
  const { status, out } = sweep(dir, 'run', 'react', 'web')
  assert.equal(status, 0, out)
  return dir
}

function commit(dir) {
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'change')
}

const write = (dir, path, text) => writeFileSync(join(dir, path), text)
const engineArgs = (dir, root = 'web') => JSON.parse(readFileSync(join(dir, root, 'engine-args.json'), 'utf8'))

test('a re-sweep mutates only the files changed since the last sweep, committed or not, and keeps the earlier results', () => {
  // Given two files swept in full on a branch that shares its name with a tag, then committed, and a fix to one
  const dir = swept()
  git(dir, 'tag', 'feature')
  const full = readFileSync(outFile(dir, 'react-web.survivors.tsv'), 'utf8')
  commit(dir)
  write(dir, 'web/src/utils/tax.ts', 'export const rate = 2\n')

  // When the plan and the sweep are run again for what changed
  const plan = sweep(dir, '--re-sweep')
  const { status, out } = sweep(dir, 'run', 'react', 'web', '--re-sweep')

  // Then both take the fixed file alone, and the results are numbered beside the full sweep's
  assert.match(plan.out, /react \(web\): 1 file, stryker\n {2}web\/src\/utils\/tax\.ts\n {2}run: node .* run react web --re-sweep\n/)
  assert.equal(status, 0, out)
  assert.deepEqual(engineArgs(dir), ['--mutate', 'src/utils/tax.ts'])
  assert.match(out, /a re-sweep of 1 file out of 2/)
  assert.match(out, /react-web-2\.survivors\.tsv/)
  assert.match(readFileSync(outFile(dir, 'react-web-2.log'), 'utf8'), /kind: re-sweep of 1 file out of 2/)
  assert.equal(readFileSync(outFile(dir, 'react-web.survivors.tsv'), 'utf8'), full)

  // When the first file is fixed too, and then the branch is swept in full again
  write(dir, 'web/src/utils/cart.ts', 'export const total = 3\n')
  sweep(dir, 'run', 'react', 'web', '--re-sweep')
  const third = engineArgs(dir)
  const again = sweep(dir, 'run', 'react', 'web')

  // Then the third took that file alone, and the full one has a name of its own too, with every earlier result kept
  assert.deepEqual(third, ['--mutate', 'src/utils/cart.ts'])
  assert.deepEqual(engineArgs(dir), ['--mutate', 'src/utils/cart.ts,src/utils/tax.ts'])
  assert.match(again.out, /react-web-4\.survivors\.tsv/)
  for (const name of ['react-web', 'react-web-2', 'react-web-3']) assert.equal(existsSync(outFile(dir, `${name}.survivors.tsv`)), true, name)
})

test('a re-sweep hands pitest the changed classes alone', () => {
  // Given two Kotlin files on the branch, swept in full, and a fix to one
  const dir = gitProject({
    'api/src/main/kotlin/acme/shop/Order.kt': 'package acme.shop\n\nclass Order(val id: Int)\n',
    'api/src/main/kotlin/acme/shop/Tax.kt': 'package acme.shop\n\nclass Tax\n',
    'api/engine-report': pitestReport(['true', 'KILLED', 3]),
  })
  sweep(dir, 'run', 'kotlin-spring')
  write(dir, 'api/src/main/kotlin/acme/shop/Tax.kt', 'package acme.shop\n\nclass Tax(val rate: Int)\n')

  // When it is swept again
  const { status, out } = sweep(dir, 'run', 'kotlin-spring', '--re-sweep')

  // Then pitest got Tax and not Order
  assert.equal(status, 0, out)
  assert.deepEqual(engineArgs(dir, 'api'), ['-PmutationTargets=acme.shop.Tax,acme.shop.Tax$*,acme.shop.TaxKt'])
})

test('a file the project config kept out of the full sweep is in the re-sweep once it no longer does', () => {
  // Given a full sweep that left tax.ts out, as the config ignores it
  const ignoring = CONFIG.replace('defineConfig({', "defineConfig({\n  tdd: { ignore: ['web/src/utils/tax.ts'] },")
  const dir = swept({}, { ...BASE, '.claude/skrymer-ai.config.mjs': ignoring })
  assert.deepEqual(engineArgs(dir), ['--mutate', 'src/utils/cart.ts'])

  // When the config stops ignoring it and the stack is swept again
  write(dir, '.claude/skrymer-ai.config.mjs', CONFIG)
  const { status, out } = sweep(dir, 'run', 'react', 'web', '--re-sweep')

  // Then the file is swept, though it didn't change
  assert.equal(status, 0, out)
  assert.deepEqual(engineArgs(dir), ['--mutate', 'src/utils/tax.ts'])
})

test('a re-sweep with only a test changed is no sweep, and says when the full one is due', () => {
  // Given a full sweep, then a change to a test alone
  const dir = swept()
  write(dir, 'web/src/utils/cart.test.ts', "import './cart'\n")

  // When the plan and the sweep are run again for what changed
  const plan = sweep(dir, '--re-sweep')
  const { status, out } = sweep(dir, 'run', 'react', 'web', '--re-sweep')

  // Then the plan skips the stack and the sweep stops, both saying what a weakened test needs
  assert.match(plan.out, /react \(web\): SKIP — every file in scope is as the last sweep covered it.*removed or weakened a test.*without --re-sweep/)
  assert.equal(status, 1)
  assert.match(out, /STOP: react \(web\): every file in scope .*nothing to sweep again.*removed or weakened a test.*without --re-sweep/)
})

test('a file a re-sweep is the first to find unmeasured is named, taken once more, and then left alone', () => {
  // Given a full sweep that measured two files, then a change of both that leaves one of them types alone
  const dir = swept()
  write(dir, 'web/src/utils/cart.ts', 'export const total = 2\n')
  write(dir, 'web/src/utils/tax.ts', 'export type Rate = number\n')
  write(dir, 'web/engine-report', reportOf({ 'src/utils/cart.ts': ['Killed'], 'src/utils/tax.ts': ['Ignored', 'CompileError'] }))

  // When it is swept again twice, the second time over the types alone, and planned after each
  const first = sweep(dir, 'run', 'react', 'web', '--re-sweep')
  const due = sweep(dir, '--re-sweep')
  write(dir, 'web/engine-report', reportOf({ 'src/utils/tax.ts': ['Ignored', 'CompileError'] }))
  const second = sweep(dir, 'run', 'react', 'web', '--re-sweep')
  const settled = sweep(dir, '--re-sweep')

  // Then both name the file, not as a pass, it alone is due after the first, and nothing after the second
  for (const { status, out } of [first, second]) {
    assert.equal(status, 0, out)
    assert.match(out, /NOT MEASURED: no mutant ran in web\/src\/utils\/tax\.ts \(1 failed to compile, 1 ignored\)\. .*This is not a pass/)
  }
  assert.match(due.out, /react \(web\): 1 file, stryker\n {2}web\/src\/utils\/tax\.ts\n/)
  assert.match(settled.out, /react \(web\): SKIP/)
})

test('a file whose mutants crashed isn’t settled by an engine that finds no test, and one that failed to compile keeps its reason', () => {
  // Given a full sweep that left a file with crashed mutants, or with ones that failed to compile, and an engine that then finds no test
  const outcomes = [['RuntimeError'], ['CompileError']].map((statuses) => {
    const dir = swept({ 'web/engine-report': reportOf({ 'src/utils/cart.ts': ['Killed'], 'src/utils/tax.ts': statuses }) })
    rmSync(join(dir, 'web/out'), { recursive: true })
    write(dir, 'web/engine.mjs', "console.error('ConfigError: No tests were executed')\nprocess.exitCode = 1\n")

    // When it is swept again
    return sweep(dir, 'run', 'react', 'web', '--re-sweep')
  })

  // Then the crash still stops the sweep, and the other is named with what became of its mutants
  assert.equal(outcomes[0].status, 1)
  assert.match(outcomes[0].out, /the engine found no unit test that loads/)
  assert.equal(outcomes[1].status, 0, outcomes[1].out)
  assert.match(outcomes[1].out, /tax\.ts \(all 1 failed to compile\)/)
})

test('the survivors of a file whose mutants crashed in the last sweep are judged over all the lines the branch changed', () => {
  // Given a file whose mutants all crashed in a sweep after a change of its second line
  const dir = swept({ 'web/src/utils/cart.ts': 'const a = 1\nconst b = 1\n', 'web/engine-report': reportOf({ 'src/utils/cart.ts': ['Killed'], 'src/utils/tax.ts': [] }) })
  write(dir, 'web/src/utils/cart.ts', 'const a = 1\nconst b = 2\n')
  write(dir, 'web/engine-report', reportOf({ 'src/utils/cart.ts': ['RuntimeError', 'Killed'], 'src/utils/tax.ts': [] }))
  sweep(dir, 'run', 'react', 'web', '--re-sweep')
  write(dir, 'web/src/utils/cart.ts', 'const a = 1\nconst b = 3\n')
  write(dir, 'web/src/utils/tax.ts', 'export const rate = 2\n')
  write(dir, 'web/engine-report', reportOf({ 'src/utils/cart.ts': ['RuntimeError'], 'src/utils/tax.ts': ['Killed'] }))
  sweep(dir, 'run', 'react', 'web', '--re-sweep')

  // When the crash is gone, and a mutant on the line that hadn't changed since survives
  write(dir, 'web/engine-report', reportOf({ 'src/utils/cart.ts': ['Survived'] }))
  const { status, out } = sweep(dir, 'run', 'react', 'web', '--re-sweep')
  const plan = sweep(dir, '--re-sweep')

  // Then it is handed over, and nothing is left to sweep
  assert.equal(status, 0, out)
  assert.match(out, /1 mutant, 0 detected, 1 undetected/)
  assert.match(readFileSync(outFile(dir, 'react-web-4.survivors.tsv'), 'utf8'), /cart\.ts:1\t/)
  assert.match(plan.out, /react \(web\): SKIP/)
})

test('a re-sweep with no finished sweep on this branch is refused, and the plan has the full one', () => {
  // Given a branch whose full sweep failed, and one swept under another branch's name
  const failed = gitProject({ 'web/src/utils/cart.ts': 'export const total = 1\n' })
  sweep(failed, 'run', 'react', 'web')
  const moved = swept()
  sweep(moved, 'run', 'react', 'web')
  git(moved, 'switch', '-qc', 'next')

  for (const dir of [failed, moved]) {
    // When the plan and a re-sweep are run
    const plan = sweep(dir, '--re-sweep')
    const { status, out } = sweep(dir, 'run', 'react', 'web', '--re-sweep')

    // Then both ask for the full sweep
    assert.match(plan.out, /react \(web\): no sweep of this stack finished on this branch[^]*\n {2}run: node .* run react web\n/)
    assert.equal(status, 1)
    assert.match(out, /no sweep of this stack finished on this branch.*without --re-sweep/)
  }

  // When the new branch is swept in full
  const { out } = sweep(moved, 'run', 'react', 'web')

  // Then its names start over, and the other branch's are gone
  assert.match(out, /react-web\.survivors\.tsv/)
  assert.equal(existsSync(outFile(moved, 'react-web-2.survivors.tsv')), false)
})

test('a re-sweep never takes the name of another stack', () => {
  // Given stacks at web and web-2, both swept, and a fix in web
  const two = CONFIG.replace("roots: ['web']", "roots: ['web', 'web-2']")
  const second = { 'web-2/engine.mjs': ENGINE, 'web-2/package.json': BASE['web/package.json'] }
  const dir = swept({ 'web-2/src/a.ts': 'export const a = 1\n', 'web-2/engine-report': strykerReport('Survived') }, { ...BASE, ...second, '.claude/skrymer-ai.config.mjs': two })
  sweep(dir, 'run', 'react', 'web-2')
  const other = readFileSync(outFile(dir, 'react-web-2.log'), 'utf8')
  write(dir, 'web/src/utils/tax.ts', 'export const rate = 2\n')

  // When web is swept again
  const { status, out } = sweep(dir, 'run', 'react', 'web', '--re-sweep')

  // Then its results go to the next free name, and web-2's stand
  assert.equal(status, 0, out)
  assert.match(out, /react-web-3\.survivors\.tsv/)
  assert.equal(readFileSync(outFile(dir, 'react-web-2.log'), 'utf8'), other)
})

test('a sweep names each file where no mutant ran, and why, and the next re-sweep takes it again', () => {
  // Given a full sweep of two files, one of them left unmeasured in each way a report can show
  const TAX = 'web/src/utils/tax.ts'
  const ways = {
    'all 2 crashed': ['RuntimeError', 'RuntimeError'],
    'all 1 failed to compile': ['CompileError'],
    'all 2 ignored': ['Ignored', 'Ignored'],
    '1 crashed, 1 failed to compile': ['CompileError', 'RuntimeError'],
    'the engine made none': [],
  }
  for (const [why, statuses] of Object.entries(ways)) {
    const dir = swept({ 'web/engine-report': reportOf({ 'src/utils/cart.ts': ['Killed'], 'src/utils/tax.ts': statuses }) })

    // When it is read, and planned again
    const { out } = sweep(dir, 'run', 'react', 'web')
    const plan = sweep(dir, '--re-sweep')

    // Then the one file is named with the reason, and is the only one still due
    assert.match(out, /1 mutant, 1 detected, 0 undetected/, why)
    assert.ok(out.includes(`  NOT MEASURED: no mutant ran in ${TAX} (${why}). `), `${why}: ${out}`)
    assert.match(plan.out, /react \(web\): 1 file, stryker\n {2}web\/src\/utils\/tax\.ts\n/, why)
  }
})

test('a file with every mutant measured is named by no sweep', () => {
  // Given a full sweep of two files with a mutant each that ran, one of them beside a crashed one
  const dir = swept({ 'web/engine-report': reportOf({ 'src/utils/cart.ts': ['Killed'], 'src/utils/tax.ts': ['Timeout', 'RuntimeError'] }) })

  // When it is swept once more, and planned again
  const { out } = sweep(dir, 'run', 'react', 'web')
  const plan = sweep(dir, '--re-sweep')

  // Then neither file is named, and none is due
  assert.doesNotMatch(out, /NOT MEASURED/)
  assert.match(plan.out, /react \(web\): SKIP/)
})

test('a file a re-sweep again finds nothing to mutate in is named once more, and then left alone until it changes', () => {
  // Given a full sweep that made no mutants in one of two files, and an engine that then finds no test that loads it
  const dir = swept({ 'web/engine-report': reportOf({ 'src/utils/cart.ts': ['Killed'], 'src/utils/tax.ts': [] }) })
  rmSync(join(dir, 'web/engine-report'))
  rmSync(join(dir, 'web/out'), { recursive: true })
  write(dir, 'web/engine.mjs', "console.error('ConfigError: No tests were executed')\nprocess.exitCode = 1\n")

  // When it is swept again and planned, and planned once more after a change to it
  const again = sweep(dir, 'run', 'react', 'web', '--re-sweep')
  const settled = sweep(dir, '--re-sweep')
  write(dir, 'web/src/utils/tax.ts', 'export const rate = 3\n')
  const changed = sweep(dir, '--re-sweep')
  const logic = sweep(dir, 'run', 'react', 'web', '--re-sweep')

  // Then the re-sweep finishes and names it, it is due only once changed, and then needs a test that loads it
  assert.equal(again.status, 0, again.out)
  assert.match(again.out, /NOT MEASURED: no mutant ran in web\/src\/utils\/tax\.ts/)
  assert.match(settled.out, /react \(web\): SKIP/)
  assert.match(changed.out, /react \(web\): 1 file, stryker/)
  assert.equal(logic.status, 1)
  assert.match(logic.out, /the engine found no unit test that loads/)
})

test('a file whose mutants all crashed stays due after a re-sweep that measured another', () => {
  // Given a full sweep, and a change to both files that leaves one with only crashed mutants
  const dir = swept()
  write(dir, 'web/src/utils/cart.ts', 'export const total = 2\n')
  write(dir, 'web/src/utils/tax.ts', 'export const rate = 2\n')
  write(dir, 'web/engine-report', reportOf({ 'src/utils/cart.ts': ['Killed'], 'src/utils/tax.ts': ['RuntimeError'] }))

  // When it is swept again and planned
  const { status, out } = sweep(dir, 'run', 'react', 'web', '--re-sweep')
  const plan = sweep(dir, '--re-sweep')

  // Then the file is named, and still due
  assert.equal(status, 0, out)
  assert.match(out, /NOT MEASURED: no mutant ran in web\/src\/utils\/tax\.ts \(all 1 crashed\)/)
  assert.match(plan.out, /react \(web\): 1 file, stryker\n {2}web\/src\/utils\/tax\.ts\n/)
})

test('a full sweep whose mutants all failed to compile says so, not that the engine made none', () => {
  // Given a report with two mutants, neither of which compiled
  const dir = gitProject({ 'web/src/utils/cart.ts': 'export const total = 1\n', 'web/engine-report': strykerReport('CompileError', 'CompileError') })

  // When it is swept in full
  const { status, out } = sweep(dir, 'run', 'react', 'web')

  // Then it stops, naming what became of them
  assert.equal(status, 1)
  assert.match(out, /none of the 2 mutants the engine made ran against the tests \(all 2 failed to compile\), so nothing was measured/)
})

test('a Kotlin mutant pitest could not load or run is no detected one, and names its file when none other ran', () => {
  // Given two Kotlin files, one with a killed and a crashed mutant, the other with one that crashed and one the JVM refused
  const files = { 'api/src/main/kotlin/acme/shop/Order.kt': 'package acme.shop\n\nclass Order(val id: Int)\n', 'api/src/main/kotlin/acme/shop/Tax.kt': 'package acme.shop\n\nclass Tax(val rate: Int)\n' }
  const tax = pitestReport(['true', 'RUN_ERROR', 3], ['true', 'NON_VIABLE', 3]).replaceAll('Order', 'Tax').match(/<mutation d.*<\/mutation>/gs)[0]
  const report = pitestReport(['true', 'KILLED', 3], ['true', 'RUN_ERROR', 3]).replace('\n</mutations>', `\n${tax}\n</mutations>`)
  const dir = gitProject({ ...files, 'api/engine-report': report })

  // When kotlin-spring's sweep runs
  const { status, out } = sweep(dir, 'run', 'kotlin-spring')

  // Then only the killed one counts, and the other file is named
  assert.equal(status, 0, out)
  assert.match(out, /1 mutant, 1 detected, 0 undetected/)
  assert.match(out, /NOT MEASURED: no mutant ran in api\/src\/main\/kotlin\/acme\/shop\/Tax\.kt \(1 crashed, 1 failed to compile\)/)
})

test('a re-sweep that measured nothing, or whose engine died, covers no file, and the next one takes it again', () => {
  // Given ways a sweep of a fix can end without measuring it
  const endings = {
    'every mutant failed to run': [{ 'web/engine-report': strykerReport('RuntimeError', 'RuntimeError') }, /none of the 2 mutants the engine made ran against the tests/],
    'the engine was killed after it wrote a report': [{ 'web/engine.mjs': DYING_ENGINE }, /the engine was stopped before it finished/],
    'the report is cut short': [{ 'web/engine-report': strykerReport('Killed').slice(0, -20) }, /the report at web\/out\/mutation\.json can't be read/],
  }
  for (const [name, [files, reason]] of Object.entries(endings)) {
    const dir = swept()
    write(dir, 'web/src/utils/tax.ts', 'export const rate = 2\n')
    for (const [path, text] of Object.entries(files)) write(dir, path, text)

    // When it is swept again, and planned once more
    const { status, out } = sweep(dir, 'run', 'react', 'web', '--re-sweep')
    const plan = sweep(dir, '--re-sweep')

    // Then the sweep stops with the reason, and the file is still due
    assert.equal(status, 1, name)
    assert.match(out, reason, name)
    assert.match(plan.out, /react \(web\): 1 file, stryker\n {2}web\/src\/utils\/tax\.ts/, name)
  }
})

test('a Kotlin fix with nothing to mutate finishes its re-sweep, though pitest writes no report, and a full sweep like it stops', () => {
  // Given a Kotlin stack swept in full, a fix that leaves an interface, and pitest failing as it does over one
  const order = 'api/src/main/kotlin/acme/shop/Order.kt'
  const dir = gitProject({ [order]: 'package acme.shop\n\nclass Order(val id: Int)\n', 'api/engine-report': pitestReport(['true', 'KILLED', 3]) })
  sweep(dir, 'run', 'kotlin-spring')
  write(dir, order, 'package acme.shop\n\ninterface Order\n')
  write(dir, 'api/engine.mjs', "console.error('org.pitest.help.PitHelpError: No mutations found. This probably means there is an issue')\nprocess.exitCode = 1\n")

  // When it is swept again, and in full
  const again = sweep(dir, 'run', 'kotlin-spring', '--re-sweep')
  const full = sweep(dir, 'run', 'kotlin-spring')

  // Then the re-sweep finishes and names the file, and the full sweep doesn't finish
  assert.equal(again.status, 0, again.out)
  assert.match(again.out, /NOT MEASURED: no mutant ran in api\/src\/main\/kotlin\/acme\/shop\/Order\.kt/)
  assert.equal(full.status, 1)
  assert.match(full.out, /the engine wrote no report/)
})

test('a re-sweep of a file no unit test loads stops with what to do, and the file stays due; another failure is still the engine\u2019s', () => {
  // Given a React stack swept in full, a fix to its entry file, and Stryker failing as it does when no test loads what it mutates, or for another reason
  const failWith = (said) => {
    const dir = swept()
    write(dir, 'web/src/main.tsx', 'export const retries = 2\n')
    write(dir, 'web/engine.mjs', `console.error(${JSON.stringify(said)})\nprocess.exitCode = 1\n`)
    return [sweep(dir, 'run', 'react', 'web', '--re-sweep'), sweep(dir, '--re-sweep')]
  }

  // When each is swept again, and planned after that
  const [untested, plan] = failWith('ConfigError: No tests were executed. Stryker will exit prematurely. Please check your configuration.')
  const [failed] = failWith('ConfigError: There were failed tests in the initial test run.')

  // Then the first says that no test loads the file and what to do, and doesn't count it as covered
  assert.equal(untested.status, 1)
  assert.match(untested.out, /STOP: react \(web\): the engine found no unit test that loads web\/src\/main\.tsx, .* the test setup is broken.* by hand/)
  assert.match(plan.out, /web\/src\/main\.tsx/)
  // And the other says only that there is no report
  assert.equal(failed.status, 1)
  assert.match(failed.out, /the engine wrote no report/)
  assert.doesNotMatch(failed.out, /no unit test/)
})

test('a sweep on a detached HEAD, on an earlier branch of the same name, or with a damaged record is not built on', () => {
  // Given a full sweep whose record no longer stands for this branch
  const undone = {
    'a detached HEAD': (dir) => {
      commit(dir)
      git(dir, 'switch', '-q', '--detach')
      sweep(dir, 'run', 'react', 'web')
    },
    'a branch made again': (dir) => {
      commit(dir)
      sweep(dir, 'run', 'react', 'web')
      git(dir, 'switch', '-q', 'main')
      git(dir, 'branch', '-qD', 'feature')
      git(dir, 'switch', '-qc', 'feature')
      write(dir, 'web/src/utils/cart.ts', 'export const total = 1\n')
    },
    'a damaged record': (dir) => write(dir, '.git/skrymer-ai/mutation/react-web.swept.json', ''),
  }
  for (const [name, undo] of Object.entries(undone)) {
    const dir = swept()
    undo(dir)

    // When a re-sweep and a full sweep are run
    const again = sweep(dir, 'run', 'react', 'web', '--re-sweep')
    const full = sweep(dir, 'run', 'react', 'web')

    // Then the re-sweep is refused, and the full sweep runs under the stack's own name
    assert.match(again.out, /no sweep of this stack finished on this branch/, name)
    assert.equal(full.status, 0, `${name}: ${full.out}`)
    assert.match(full.out, /react-web\.survivors\.tsv/, name)
  }
})

test('a sweep that fails on another branch takes the first branch’s record with its results', () => {
  // Given a branch swept in full, and another whose sweep wrote no report
  const dir = swept()
  commit(dir)
  git(dir, 'switch', '-qc', 'next')
  write(dir, 'web/engine.mjs', '')
  sweep(dir, 'run', 'react', 'web')

  // When the first branch is planned again
  git(dir, 'checkout', '-q', '--', '.')
  git(dir, 'switch', '-q', 'feature')
  const { out } = sweep(dir, '--re-sweep')

  // Then its sweep is due in full, as its results are gone
  assert.match(out, /react \(web\): no sweep of this stack finished on this branch/)
})

test('a mutant of a whole body or literal is judged for a changed line no other mutant covers, the shortest one', () => {
  // Given a line added inside a function in a template string, with two wide mutants over it, and one changed line that has its own
  const text = (body) => `export const page = () => {\n  const a = 1\n  return \`\n    ${body}\n  \`\n}\n`
  const mutant = (mutatorName, line, end = line) => ({ mutatorName, replacement: 'x', status: 'Survived', location: { start: { line }, end: { line: end } } })
  const mutants = [mutant('BlockStatement', 1, 6), mutant('StringLiteral', 3, 5), mutant('NumericLiteral', 2)]
  const dir = gitProject({ 'web/src/utils/page.ts': text('new').replace('a = 1', 'a = 2'), 'web/engine-report': JSON.stringify({ files: { 'src/utils/page.ts': { mutants } } }) }, { ...BASE, 'web/src/utils/page.ts': text('old') })

  // When it is swept
  const { status, out } = sweep(dir, 'run', 'react', 'web')

  // Then the string stands for its line, and the function, whose lines are covered, for none
  assert.equal(status, 0, out)
  assert.equal(readFileSync(outFile(dir, 'react-web.survivors.tsv'), 'utf8'), 'web/src/utils/page.ts:2\tNumericLiteral → x\tSurvived\nweb/src/utils/page.ts:3\tStringLiteral → x\tSurvived\n')
  assert.match(out, /held back: 0 on lines the branch didn't change, 1 on a line that already has one/)
})

test('of two mutants on a line the one that changes logic is judged, though a literal’s comes first by name', () => {
  // Given a line with an emptied array and a flipped condition
  const mutants = ['ArrayDeclaration', 'ConditionalExpression'].map((mutatorName) => ({ mutatorName, replacement: 'x', status: 'Survived', location: { start: { line: 1 } } }))
  const dir = gitProject({ 'web/src/utils/cart.ts': 'x\n', 'web/engine-report': JSON.stringify({ files: { 'src/utils/cart.ts': { mutants } } }) }, BASE)

  // When it is swept
  sweep(dir, 'run', 'react', 'web')

  // Then the condition is
  assert.match(readFileSync(outFile(dir, 'react-web.survivors.tsv'), 'utf8'), /^web\/src\/utils\/cart\.ts:1\tConditionalExpression/)
})

test('a changed line that only a longer mutant of another line covers has that one judged too', () => {
  // Given a chain over five lines whose first and fourth changed, with a survivor of the whole and one of its first line
  const text = (first, fourth) => `const a = ${first}\n  .x()\n  .y()\n  .${fourth}()\n  .z()\n`
  const mutant = (mutatorName, end) => ({ mutatorName, replacement: 'x', status: 'Survived', location: { start: { line: 1 }, end: { line: end } } })
  const mutants = [mutant('MethodExpression', 5), mutant('ArithmeticOperator', 1)]
  const dir = gitProject({ 'web/src/utils/cart.ts': text('b', 'q'), 'web/engine-report': JSON.stringify({ files: { 'src/utils/cart.ts': { mutants } } }) }, { ...BASE, 'web/src/utils/cart.ts': text('a', 'p') })

  // When it is swept
  const { out } = sweep(dir, 'run', 'react', 'web')

  // Then both are handed over
  assert.match(out, /to judge: 2, /)
})

test('many survivors over one changed line, each starting on a line of its own, are handed over as one', () => {
  // Given a chain whose last line changed, with a survivor from each line before it to the end
  const text = (last) => `const a = b\n  .x()\n  .y()\n  .z()\n  .${last}()\n`
  const mutants = [1, 2, 3, 4].map((line) => ({ mutatorName: 'MethodExpression', replacement: 'x', status: 'Survived', location: { start: { line }, end: { line: 5 } } }))
  const dir = gitProject({ 'web/src/utils/cart.ts': text('q'), 'web/engine-report': JSON.stringify({ files: { 'src/utils/cart.ts': { mutants } } }) }, { ...BASE, 'web/src/utils/cart.ts': text('p') })

  // When it is swept
  // Then one is to judge
  assert.match(sweep(dir, 'run', 'react', 'web').out, /to judge: 1, /)
})

/** A branch changing the React root, whose Stryker config names [tempDirName], with [left], files the sweep finds untracked in the root, made after the commit. */
function sweepable(tempDirName, left = {}, base = {}) {
  const dir = gitProject({ 'web/src/utils/cart.ts': 'export const total = 1\n' }, { ...BASE, 'web/stryker.config.json': JSON.stringify({ tempDirName }), 'web/engine-report': strykerReport('Killed'), ...base })
  for (const [path, text] of Object.entries(left)) {
    mkdirSync(dirname(join(dir, 'web', path)), { recursive: true })
    writeFileSync(join(dir, 'web', path), text)
  }
  return dir
}

/** Whether each of [paths] is still in the React root of [dir] once its sweep has run. */
function leftAfterSweep(dir, ...paths) {
  const { status, out } = sweep(dir, 'run', 'react')
  assert.equal(status, 0, out)
  return paths.map((path) => existsSync(join(dir, 'web', path)))
}

test('a sweep clears the copies a stopped run left before the engine runs, and leaves the root of a pack naming no scratch folder', () => {
  // Given a React root and a Kotlin one, each with a sandbox a stopped run left, and engines that record what they find
  const engine = `${ENGINE}writeFileSync('found.json', JSON.stringify(existsSync('.stryker-tmp/sandbox-aB3xY9')))\n`
  const dir = gitProject(
    { 'web/src/utils/cart.ts': 'export const total = 1\n', 'api/src/main/kotlin/acme/shop/Order.kt': 'package acme.shop\n\nclass Order(val id: Int)\n' },
    { ...BASE, 'web/engine.mjs': engine, 'api/engine.mjs': engine, 'web/engine-report': strykerReport('Killed') }
  )
  for (const root of ['web', 'api']) {
    mkdirSync(join(dir, root, '.stryker-tmp/sandbox-aB3xY9/src'), { recursive: true })
    writeFileSync(join(dir, root, '.stryker-tmp/sandbox-aB3xY9/src/cart.ts'), 'export const total = 0\n')
  }

  // When each stack's sweep runs
  sweep(dir, 'run', 'react')
  sweep(dir, 'run', 'kotlin-spring')

  // Then React's engine finds its copy gone, the emptied folder with it, and the Kotlin root's is as it was
  assert.equal(readFileSync(join(dir, 'web/found.json'), 'utf8'), 'false')
  assert.equal(existsSync(join(dir, 'web/.stryker-tmp')), false)
  assert.equal(readFileSync(join(dir, 'api/found.json'), 'utf8'), 'true')
})

test('a sweep leaves everything in the scratch folder but the engine\'s copies: untracked notes, a folder near in name, and the originals an in-place run backed up', () => {
  // Given a folder that holds a copy a stopped run left, beside the user's own files and a backup
  const dir = sweepable('tmp', { 'tmp/sandbox-aB3xY9/a.ts': '', 'tmp/notes.md': 'mine', 'tmp/sandbox-notes/a.md': 'mine', 'tmp/backup-aB3xY9/cart.ts': 'the only original' })

  // When the sweep runs
  const [copy, notes, near, backup] = leftAfterSweep(dir, 'tmp/sandbox-aB3xY9', 'tmp/notes.md', 'tmp/sandbox-notes/a.md', 'tmp/backup-aB3xY9/cart.ts')

  // Then only the copy went
  assert.deepEqual({ copy, notes, near, backup }, { copy: false, notes: true, near: true, backup: true })
})

test('a sweep leaves an empty scratch folder it cleared nothing from', () => {
  // Given a folder of the user's with nothing in it
  const dir = sweepable('tmp')
  mkdirSync(join(dir, 'web/tmp'))

  // When the sweep runs
  // Then it is still there
  assert.deepEqual(leftAfterSweep(dir, 'tmp'), [true])
})

test('a sweep touches nothing in node_modules or .git, though a folder there is named as a copy is', () => {
  // Given a root whose Stryker config names its installed packages, one of them sandbox-runner, and one its own repository
  const packages = sweepable('node_modules', { 'node_modules/sandbox-runner/index.js': '', 'node_modules/react/index.js': '' })
  const repository = sweepable('.git', { '.git/sandbox-aB3xY9/HEAD': '', '.git/HEAD': '' })

  // When each sweep runs
  // Then every package and the repository are there
  assert.deepEqual(leftAfterSweep(packages, 'node_modules/sandbox-runner/index.js', 'node_modules/react/index.js'), [true, true])
  assert.deepEqual(leftAfterSweep(repository, '.git/sandbox-aB3xY9/HEAD', '.git/HEAD'), [true, true])
})

test('a sweep follows no link: not a scratch folder that leads outside the root or to the root itself, nor a copy that is one', () => {
  // Given a scratch folder under a link to a folder outside, one that is a link to the root, and one holding a link named as a copy is
  const outside = tempDir('mutation-outside-')
  mkdirSync(join(outside, 'sub/sandbox-aB3xY9'), { recursive: true })
  writeFileSync(join(outside, 'sub/sandbox-aB3xY9/mine.ts'), '')
  const away = sweepable('link/sub')
  symlinkSync(outside, join(away, 'web/link'))
  const itself = sweepable('self', { 'sandbox-aB3xY9/mine.ts': '' })
  symlinkSync('.', join(itself, 'web/self'))
  const entry = sweepable('tmp', { 'tmp/keep.md': '' })
  symlinkSync(join(outside, 'sub'), join(entry, 'web/tmp/sandbox-aB3xY9'))

  // When each sweep runs
  // Then what each link leads to is as it was, and the link too
  assert.deepEqual(leftAfterSweep(away, 'link/sub/sandbox-aB3xY9/mine.ts'), [true])
  assert.deepEqual(leftAfterSweep(itself, 'sandbox-aB3xY9/mine.ts'), [true])
  assert.deepEqual(leftAfterSweep(entry, 'tmp/sandbox-aB3xY9/sandbox-aB3xY9/mine.ts'), [true])
})

test('a sweep leaves a folder named as a copy is when git tracks a file in it, and runs when the scratch folder is a file', () => {
  // Given a committed folder of that name in the source, and a file where the scratch folder would be
  const tracked = sweepable('src', {}, { 'web/src/sandbox-aB3xY9/cart.ts': 'export const a = 1\n' })
  const file = sweepable('tmp', { tmp: 'mine' })

  // When each sweep runs
  // Then both are still there
  assert.deepEqual(leftAfterSweep(tracked, 'src/sandbox-aB3xY9/cart.ts', 'src/utils/cart.ts'), [true, true])
  assert.deepEqual(leftAfterSweep(file, 'tmp'), [true])
})
