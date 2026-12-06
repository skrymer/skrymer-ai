import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { tempDir } from './temp-dir.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'format.mjs')

/** A temp project holding [config] as its project config and the [files] it names, each empty. */
function fixtureProject(config, files = []) {
  const dir = tempDir('format-project-')
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), '')
  }
  if (config !== undefined) {
    mkdirSync(join(dir, '.claude'))
    writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), config)
  }
  return dir
}

const configOf = (body) => `
import { defineConfig } from 'skrymer-ai'

export default defineConfig(${body})
`

const reactConfig = configOf(`{ stacks: { react: { roots: ['acme-web'] } } }`)

/**
 * A directory of stand-in commands, one per name in [commands], each appending its working
 * directory and arguments to a log, and exiting with [exitCode]. The log reads back as one
 * `{ cwd, args }` per run.
 */
function fakeCommands(commands, exitCode = 0) {
  const bin = tempDir('format-bin-')
  const log = join(bin, 'runs.jsonl')
  for (const command of commands) {
    const script = join(bin, command)
    writeFileSync(
      script,
      `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), args: [${JSON.stringify(command)}, ...process.argv.slice(2)] }) + '\\n')
process.exit(${exitCode})
`
    )
    chmodSync(script, 0o755)
  }
  const runs = () =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : []
  return { bin, runs }
}

/** Runs the hook after a [tool] of [file] in [project], with [bin] first on the PATH. */
function runHook(project, file, bin, tool = 'Write') {
  const result = spawnSync('node', [HOOK], {
    input: JSON.stringify({
      hook_event_name: 'PostToolUse',
      tool_name: tool,
      tool_input: { file_path: join(project, file) },
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project, PATH: `${bin}${delimiter}${process.env.PATH}` },
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout }
}

const prettier = ['pnpm', 'exec', 'prettier', '--write', '--log-level', 'warn']

test('editing a JSON file under a react root runs prettier alone', () => {
  // Given
  const project = fixtureProject(reactConfig, ['acme-web/i18n/en.json'])
  const { bin, runs } = fakeCommands(['pnpm'])

  // When
  runHook(project, 'acme-web/i18n/en.json', bin, 'Edit')

  // Then
  assert.deepEqual(runs(), [{ cwd: join(project, 'acme-web'), args: [...prettier, join(project, 'acme-web/i18n/en.json')] }])
})

test('writing a .tsx file under a react root runs prettier then eslint on it, in the root', () => {
  // Given a project with a react root at acme-web/ holding a component
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] } } }`), ['acme-web/src/components/InvoiceList.tsx'])
  const { bin, runs } = fakeCommands(['pnpm'])

  // When the component is written
  const { status } = runHook(project, 'acme-web/src/components/InvoiceList.tsx', bin)

  // Then prettier and then eslint --fix run on it, in the root
  assert.equal(status, 0)
  const file = join(project, 'acme-web/src/components/InvoiceList.tsx')
  assert.deepEqual(runs(), [
    { cwd: join(project, 'acme-web'), args: [...prettier, file] },
    { cwd: join(project, 'acme-web'), args: ['pnpm', 'exec', 'eslint', '--fix', file] },
  ])
})

test('a file outside every root is untouched', () => {
  // Given
  const project = fixtureProject(reactConfig, ['acme-web/src/App.tsx', 'acme-docs/Overview.tsx'])
  const { bin, runs } = fakeCommands(['pnpm'])

  // When
  const { status } = runHook(project, 'acme-docs/Overview.tsx', bin)

  // Then
  assert.equal(status, 0)
  assert.deepEqual(runs(), [])
})

test('a file under a root that no format group covers is untouched', () => {
  // Given
  const project = fixtureProject(reactConfig, ['acme-web/public/logo.svg'])
  const { bin, runs } = fakeCommands(['pnpm'])

  // When
  runHook(project, 'acme-web/public/logo.svg', bin)

  // Then
  assert.deepEqual(runs(), [])
})

test('a stack’s own format runs in place of its pack’s', () => {
  // Given
  const project = fixtureProject(
    configOf(`{ stacks: { react: { roots: ['acme-web'], format: [{ files: ['**/*.tsx'], run: [['biome', 'format', '--write']] }] } } }`),
    ['acme-web/src/App.tsx']
  )
  const { bin, runs } = fakeCommands(['pnpm', 'biome'])

  // When
  runHook(project, 'acme-web/src/App.tsx', bin)

  // Then
  assert.deepEqual(runs(), [
    { cwd: join(project, 'acme-web'), args: ['biome', 'format', '--write', join(project, 'acme-web/src/App.tsx')] },
  ])
})

test('a formatter that fails still lets the next one run, and the hook never blocks', () => {
  // Given
  const project = fixtureProject(reactConfig, ['acme-web/src/App.tsx'])
  const { bin, runs } = fakeCommands(['pnpm'], 2)

  // When
  const { status, stdout } = runHook(project, 'acme-web/src/App.tsx', bin)

  // Then
  assert.equal(status, 0)
  assert.equal(JSON.parse(stdout).decision, undefined)
  assert.equal(runs().length, 2)
})

test('a formatter that is not installed is skipped without an error', () => {
  // Given
  const project = fixtureProject(
    configOf(`{ stacks: { react: { roots: ['acme-web'], format: [{ files: ['**/*.tsx'], run: [['acme-no-such-formatter']] }] } } }`),
    ['acme-web/src/App.tsx']
  )
  const { bin } = fakeCommands([])

  // When
  const { status, stdout } = runHook(project, 'acme-web/src/App.tsx', bin)

  // Then
  assert.equal(status, 0)
  assert.equal(stdout, '')
})

test('a project without a config, or with one that does not validate, formats nothing', () => {
  // Given
  const bare = fixtureProject(undefined, ['acme-web/src/App.tsx'])
  const broken = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'], format: 'prettier' } } }`), [
    'acme-web/src/App.tsx',
  ])
  const { bin, runs } = fakeCommands(['pnpm'])

  // When
  const results = [runHook(bare, 'acme-web/src/App.tsx', bin), runHook(broken, 'acme-web/src/App.tsx', bin)]

  // Then
  assert.deepEqual(
    results.map(({ status }) => status),
    [0, 0]
  )
  assert.deepEqual(runs(), [])
})

test('a file that is gone by the time the hook runs is not formatted', () => {
  // Given
  const project = fixtureProject(reactConfig, ['acme-web/src/App.tsx'])
  const { bin, runs } = fakeCommands(['pnpm'])

  // When
  runHook(project, 'acme-web/src/Gone.tsx', bin)

  // Then
  assert.deepEqual(runs(), [])
})

/**
 * A stand-in pnpm whose `eslint --fix` prints [report] and exits with [exit], as ESLint does when
 * errors it can't fix are left; every other command it runs succeeds silently.
 */
function fakePnpm(report = '', exit = report ? 1 : 0) {
  const bin = tempDir('format-bin-')
  writeFileSync(
    join(bin, 'pnpm'),
    `#!/usr/bin/env node
const args = process.argv.slice(2)
if (args[1] === 'eslint') { process.stdout.write(${JSON.stringify(report)}); process.exit(${exit}) }
`
  )
  chmodSync(join(bin, 'pnpm'), 0o755)
  return bin
}

const contextOf = (stdout) => JSON.parse(stdout).hookSpecificOutput.additionalContext

const UNUSED = `
/acme-web/src/utils/total.ts
  3:24  error  'items' is defined but never used  @typescript-eslint/no-unused-vars

✖ 1 problem (1 error, 0 warnings)
`

test('lint errors left after the fix reach Claude as context naming the rule and line, without blocking a stub', () => {
  // Given a red step's stub whose unused parameter ESLint can't fix
  const project = fixtureProject(reactConfig, ['acme-web/src/utils/total.ts'])

  // When the stub is written
  const { status, stdout } = runHook(project, 'acme-web/src/utils/total.ts', fakePnpm(UNUSED))

  // Then the hook exits 0 without a block and hands the error on as context
  assert.equal(status, 0)
  const output = JSON.parse(stdout)
  assert.equal(output.decision, undefined)
  assert.equal(output.hookSpecificOutput.hookEventName, 'PostToolUse')
  assert.match(contextOf(stdout), /lint errors are left in src\/utils\/total\.ts/)
  assert.match(contextOf(stdout), /3:24 {2}error {2}'items' is defined but never used {2}@typescript-eslint\/no-unused-vars/)
})

test('a clean lint adds nothing', () => {
  // Given a file ESLint passes
  const project = fixtureProject(reactConfig, ['acme-web/src/App.tsx'])

  // When it is written
  const { status, stdout } = runHook(project, 'acme-web/src/App.tsx', fakePnpm())

  // Then the hook says nothing
  assert.equal(status, 0)
  assert.equal(stdout, '')
})

const UNRESOLVED = `
/acme-web/src/utils/total.test.ts
  1:23  error  Unable to resolve path to module './total'  import/no-unresolved

✖ 1 problem (1 error, 0 warnings)
`

test('a test importing a module that does not exist yet gets the hint to write its stub first', () => {
  // Given a test whose import doesn't resolve, and a source file with the same error
  const project = fixtureProject(reactConfig, ['acme-web/src/utils/total.test.ts', 'acme-web/src/utils/other.ts'])

  // When each is written
  const test = runHook(project, 'acme-web/src/utils/total.test.ts', fakePnpm(UNRESOLVED))
  const source = runHook(project, 'acme-web/src/utils/other.ts', fakePnpm(UNRESOLVED))

  // Then only the test gets the stub-first hint
  assert.match(contextOf(test.stdout), /write the stub it imports first/)
  assert.doesNotMatch(contextOf(source.stdout), /write the stub it imports first/)
})

test('a linter that is not installed gives a system message and no block, run bare or through a package manager', () => {
  // Given roots whose linter is missing: a bare command, and eslint behind pnpm and behind npm
  const bare = fixtureProject(
    configOf(`{ stacks: { react: { roots: ['acme-web'], format: [{ files: ['**/*.tsx'], run: [['acme-no-such-linter']], report: true }] } } }`),
    ['acme-web/src/App.tsx']
  )
  const managed = fixtureProject(reactConfig, ['acme-web/src/App.tsx'])
  const pnpm = fakePnpm(' ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL  Command "eslint" not found\n', 254)
  const npm = fakePnpm('npm error npx canceled due to missing packages and no YES option: ["eslint"]\n', 1)

  // When a file is written in each
  const results = [runHook(bare, 'acme-web/src/App.tsx', fakePnpm()), runHook(managed, 'acme-web/src/App.tsx', pnpm), runHook(managed, 'acme-web/src/App.tsx', npm)]

  // Then each exits 0, names the missing linter and hands Claude no lint report
  for (const { status, stdout } of results) {
    assert.equal(status, 0)
    const output = JSON.parse(stdout)
    assert.equal(output.decision, undefined)
    assert.match(output.systemMessage, /^skrymer-ai: (acme-no-such-linter|eslint) is not installed in acme-web/)
    assert.equal(output.hookSpecificOutput, undefined)
  }
})

test('a lint that cannot run, such as a broken ESLint config, gets a system message naming why', () => {
  // Given an ESLint that exits 2 on a config error
  const project = fixtureProject(reactConfig, ['acme-web/src/App.tsx'])

  // When a file is written
  const { status, stdout } = runHook(project, 'acme-web/src/App.tsx', fakePnpm('Oops! Something went wrong! :(\nESLint couldn\'t find the config "acme" to extend from.\n', 2))

  // Then the user is told the lint couldn't run, and Claude gets no report
  assert.equal(status, 0)
  const output = JSON.parse(stdout)
  assert.match(output.systemMessage, /^skrymer-ai: pnpm exec eslint --fix could not lint in acme-web \(exit 2\): Oops! Something went wrong! :\(\.$/)
  assert.equal(output.hookSpecificOutput, undefined)
})
