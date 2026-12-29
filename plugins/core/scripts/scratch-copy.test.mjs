import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'scratch-copy.mjs')

/** The scratch copy the script makes of the repo [dir] is in, in the temp dir [into], one of the test's own. */
function copyOf(dir, into = tempDir('scratch-')) {
  const { status, stdout, stderr } = runScript(SCRIPT, dir, [], { TMPDIR: into })
  assert.equal(status, 0, stdout + stderr)
  return { copy: stdout.trimEnd(), note: stderr }
}

test('the copy holds what git knows, uncommitted work included, and nothing git ignores or a deleted file', () => {
  // Given a branch with an edit, an untracked file, a deleted one, a tracked link, an executable and an ignored build folder
  const dir = gitProject({ '.gitignore': 'build/\n', 'src/cart.ts': 'old\n', 'src/gone.ts': 'gone\n', gradlew: '#!/bin/sh\n' }, { 'src/cart.ts': 'new\n', 'src/é new.ts': 'untracked\n', 'src/gone.ts': null, 'build/big.bin': 'x' })
  chmodSync(join(dir, 'gradlew'), 0o755)
  symlinkSync('src', join(dir, 'lib'))

  // When it is copied
  const { copy } = copyOf(dir)

  // Then each is there as it stands, the link a link and the script runnable, and the rest is left out
  assert.equal(readFileSync(join(copy, 'src/cart.ts'), 'utf8'), 'new\n')
  assert.ok(existsSync(join(copy, 'src/é new.ts')))
  assert.ok(lstatSync(join(copy, 'lib')).isSymbolicLink())
  assert.ok(statSync(join(copy, 'gradlew')).mode & 0o100)
  assert.deepEqual([existsSync(join(copy, 'src/gone.ts')), existsSync(join(copy, 'build')), existsSync(join(copy, '.git'))], [false, false, false])
})

test('the copy resolves the installed packages, and what a run writes beside them stays in the copy', () => {
  // Given a web root whose node_modules holds a package, a scoped one, a runner's cache and the installer's record
  const dir = gitProject({
    '.gitignore': 'node_modules/\n',
    'web/package.json': '{ "type": "module" }\n',
    'web/run.mjs': "import { fee } from 'fees'\nimport { tax } from '@acme/tax'\nconsole.log(fee + tax)\n",
  })
  writeFiles(dir, {
    'web/node_modules/fees/package.json': '{ "type": "module", "exports": "./index.js" }\n',
    'web/node_modules/fees/index.js': 'export const fee = 2\n',
    'web/node_modules/@acme/tax/package.json': '{ "type": "module", "exports": "./index.js" }\n',
    'web/node_modules/@acme/tax/index.js': 'export const tax = 3\n',
    'web/node_modules/.vite/results.json': 'real\n',
    'web/node_modules/.tmp/tsbuildinfo': 'real\n',
    'web/node_modules/.prisma/client.js': 'real\n',
    'web/node_modules/.bin/run': 'real\n',
    'web/node_modules/.pnpm/lock.yaml': 'real\n',
    'web/node_modules/.modules.yaml': 'real\n',
  })

  // When the copy runs code that imports both, and a runner there writes its cache and the installer's record
  const { copy, note } = copyOf(dir)
  const run = spawnSync('node', ['run.mjs'], { cwd: join(copy, 'web'), encoding: 'utf8' })
  const written = ['.vite/results.json', '.tmp/tsbuildinfo', '.prisma/client.js', '.modules.yaml']
  for (const folder of ['.vite', '.tmp', '.prisma']) mkdirSync(join(copy, 'web/node_modules', folder), { recursive: true })
  for (const file of written) writeFileSync(join(copy, 'web/node_modules', file), 'copy\n')

  // Then the packages resolve without being copied, the real node_modules is as it was, and pnpm's own way in is named
  assert.equal(run.stdout, '5\n', run.stderr)
  assert.ok(lstatSync(join(copy, 'web/node_modules/fees')).isSymbolicLink())
  for (const file of ['.bin/run', '.pnpm/lock.yaml']) assert.equal(readFileSync(join(copy, 'web/node_modules', file), 'utf8'), 'real\n')
  for (const file of written) assert.equal(readFileSync(join(dir, 'web/node_modules', file), 'utf8'), 'real\n')
  assert.match(note, /pnpm_config_verify_deps_before_run=false/)
})

test("a workspace's own packages lead to the copy, so a mutant in one is what the others' tests run", () => {
  // Given a workspace whose app has its sibling package linked into its node_modules, as pnpm and npm do
  const dir = gitProject({ '.gitignore': 'node_modules/\n', 'app/package.json': '{}\n', 'packages/money/package.json': '{}\n', 'packages/money/index.js': 'real\n' })
  mkdirSync(join(dir, 'app/node_modules/@acme'), { recursive: true })
  symlinkSync('../../../packages/money', join(dir, 'app/node_modules/@acme/money'))
  symlinkSync('../../..', join(dir, 'app/node_modules/@acme/shop'))

  // When it is copied
  const { copy } = copyOf(dir)

  // Then the app's links lead to the copied package, and to the copy's top for the one that is the repo itself
  assert.equal(realpathSync(join(copy, 'app/node_modules/@acme/shop')), realpathSync(copy))
  assert.equal(realpathSync(join(copy, 'app/node_modules/@acme/money')), realpathSync(join(copy, 'packages/money')))
})

test('a package from outside the repo leads to where it is, whatever lies beside the copy', () => {
  // Given a repo that links a package from a folder beside it, and a folder of that name beside the copy
  const parent = tempDir('beside-')
  const dir = join(parent, 'app')
  writeFiles(parent, { 'money/index.js': 'real\n', 'app/.gitignore': 'node_modules/\n', 'app/package.json': '{}\n' })
  git(dir, 'init', '-q')
  mkdirSync(join(dir, 'node_modules'))
  symlinkSync('../../money', join(dir, 'node_modules/money'))
  const into = tempDir('scratch-')
  writeFiles(into, { 'money/index.js': 'another\n' })

  // When it is copied
  const { copy } = copyOf(dir, into)

  // Then the copy's link leads to the package
  assert.equal(readFileSync(join(copy, 'node_modules/money/index.js'), 'utf8'), 'real\n')
})

test('a node_modules that is itself a link is read through, and a nested checkout is left out', () => {
  // Given a worktree whose node_modules links another checkout's, which git lists as untracked, and a repo inside it
  const dir = gitProject({ '.gitignore': 'node_modules/\n', 'package.json': '{}\n' })
  const other = tempDir('installed-')
  writeFiles(other, { 'node_modules/fees/index.js': 'x\n' })
  symlinkSync(join(other, 'node_modules'), join(dir, 'node_modules'))
  mkdirSync(join(dir, 'nested'))
  git(join(dir, 'nested'), 'init', '-q')
  writeFileSync(join(dir, 'nested', 'a.txt'), 'a\n')

  // When it is copied
  const { copy } = copyOf(dir)

  // Then its node_modules is a folder of the copy's own holding the package, and the nested repo isn't there
  assert.ok(lstatSync(join(copy, 'node_modules')).isDirectory())
  assert.ok(existsSync(join(copy, 'node_modules/fees/index.js')))
  assert.equal(existsSync(join(copy, 'nested', 'a.txt')), false)
})

test('a file that may not be read, as a sandbox leaves in a checkout, is left out and named', { skip: process.getuid?.() === 0 && 'root reads every file' }, () => {
  // Given an untracked file nobody may read beside one that can be
  const dir = gitProject({ 'a.txt': 'a\n' }, { '.bash_profile': '' })
  chmodSync(join(dir, '.bash_profile'), 0o000)

  // When it is copied
  const { copy, note } = copyOf(dir)

  // Then the rest is there, and the note names the one that isn't
  assert.deepEqual(readdirSync(copy), ['a.txt'])
  assert.match(note, /Left out, as it can't be read: \.bash_profile/)
})

test('outside a repo it stops, and leaves no copy behind', () => {
  // Given a folder that is in no repo
  const dir = tempDir('no-repo-')
  const tmp = tempDir('scratch-')

  // When a copy is asked for
  const { status, stdout } = runScript(SCRIPT, dir, [], { TMPDIR: tmp, GIT_CEILING_DIRECTORIES: dirname(dir) })

  // Then it says why
  assert.deepEqual([status, stdout, readdirSync(tmp)], [1, 'STOP: not in a git repo, so there is no telling what to copy.\n', []])
})
