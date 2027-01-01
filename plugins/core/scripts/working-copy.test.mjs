import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'
import { removeOldProofs } from './working-copy.mjs'

const SCRIPTS = dirname(fileURLToPath(import.meta.url))
const HOUR = 60 * 60 * 1000
const AS_ROOT = process.getuid() === 0 && 'root writes and removes everything'

/** A folder standing in for `/var/tmp`, one for the system's temp folder, and the env that names them with no `TMPDIR`. */
function folders() {
  const [disk, system] = [tempDir('disk-'), tempDir('system-')].map((dir) => realpathSync(dir))
  return { disk, system, env: { TMPDIR: '', TMP: system, SKRYMER_AI_VAR_TMP: disk } }
}

/** A project whose one test fails, or passes, on `a + b`, and prints where it ran. */
function project() {
  return realpathSync(
    gitProject({
      '.claude/skrymer-ai.config.mjs': "export default { stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-name-pattern', '{test}'] } } }\n",
      'web/cart.mjs': 'export const total = (a, b) => a + b\n',
      'web/cart.test.mjs': "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from './cart.mjs'\n\ntest('adds', () => {\n  console.log(`ran in ${process.cwd()}`)\n  assert.equal(total(1, 2), 3)\n})\n",
    })
  )
}

const redProof = (dir, env) => runScript(join(SCRIPTS, 'red-proof.mjs'), dir, ['CR-1', '--file', 'web/cart.mjs', '--find', 'a + b', '--replace', 'a - b', '--test', 'adds'], env)

/** Runs the scripts beside the proof that make a copy. */
function copiesMadeByOthers(dir, env) {
  assert.equal(runScript(join(SCRIPTS, 'scratch-copy.mjs'), dir, [], env).status, 0)
  assert.equal(runScript(join(SCRIPTS, 'arbiter-tree.mjs'), dir, ['--commit', 'HEAD'], env).status, 0)
}

/** Where the four scripts, run in [dir] with [env], each made their copy. */
function copiesMade(dir, env) {
  const slots = ['what', 'issue', 'stack', 'verify', 'app', 'targets', 'driving', 'heuristics', 'inputs', 'claims'].flatMap((slot) => ['--slot', `${slot}=x`])
  const proof = redProof(dir, env)
  const scratch = runScript(join(SCRIPTS, 'scratch-copy.mjs'), dir, [], env)
  const tree = runScript(join(SCRIPTS, 'arbiter-tree.mjs'), dir, ['--commit', git(dir, 'rev-parse', 'HEAD')], env)
  const brief = runScript(join(SCRIPTS, 'brief.mjs'), dir, ['break-it-tester', ...slots], env)
  for (const { status, out } of [proof, scratch, tree, brief]) assert.equal(status, 0, out)
  return [
    dirname(dirname(/ran in (.+)/.exec(readFileSync(join(dir, '.git/skrymer-ai/red/CR-1.log'), 'utf8'))[1])),
    dirname(scratch.stdout.trim()),
    dirname(tree.stdout.trim()),
    dirname(/^Your input files: (.+?), /m.exec(brief.stdout)[1]),
  ]
}

const kinds = (dir) => readdirSync(dir).map((name) => name.replace(/-[^-]+$/, '')).sort()

/** A folder named [name] in [dir] as a killed proof leaves one, last changed [hours] ago, and private to the user as mkdtemp makes it. */
function left(dir, name, hours, mode = 0o700) {
  const copy = join(dir, name)
  writeFiles(copy, { 'web/cart.mjs': 'x\n' })
  chmodSync(copy, mode)
  age(copy, hours)
  return copy
}

const age = (path, hours) => utimesSync(path, new Date(Date.now() - hours * HOUR), new Date(Date.now() - hours * HOUR))

test('each script makes its copy on disk when TMPDIR is not set, and what a run removes at its end is gone', () => {
  // Given a project, and no TMPDIR
  const dir = project()
  const { disk, system, env } = folders()

  // When each of the four scripts runs
  const made = copiesMade(dir, env)

  // Then all are in the folder on disk, the proof's copy and the archive are gone, and nothing is in the system's
  assert.deepEqual(made, [disk, disk, disk, disk])
  assert.deepEqual(kinds(disk), ['break-it-inputs', `skrymer-ai-arbiter-${git(dir, 'rev-parse', 'HEAD').slice(0, 12)}`, 'skrymer-ai-scratch'])
  assert.deepEqual(readdirSync(system), [])
})

test('each script makes its copy in TMPDIR when that is set', () => {
  // Given a project, and a TMPDIR of the caller's own
  const dir = project()
  const { disk, env } = folders()
  const own = realpathSync(tempDir('own-'))

  // When each of the four scripts runs
  const made = copiesMade(dir, { ...env, TMPDIR: own })

  // Then all are in it, and nothing is in the folder on disk
  assert.deepEqual(made, [own, own, own, own])
  assert.deepEqual(readdirSync(disk), [])
})

test("each script makes its copy in the system's temp folder when the one on disk is missing", () => {
  // Given a machine without the folder on disk
  const dir = project()
  const { disk, system, env } = folders()

  // When each of the four scripts runs
  const made = copiesMade(dir, { ...env, SKRYMER_AI_VAR_TMP: join(disk, 'gone') })

  // Then all are in the system's temp folder, and the missing one isn't made
  assert.deepEqual(made, [system, system, system, system])
  assert.deepEqual(readdirSync(disk), [])
})

test("each script makes its copy in the system's temp folder when the one on disk can't be written", { skip: AS_ROOT }, () => {
  // Given a folder on disk the user may only read
  const dir = project()
  const { disk, system, env } = folders()
  chmodSync(disk, 0o555)

  // When each of the four scripts runs
  const made = copiesMade(dir, env)

  // Then all are in the system's temp folder
  assert.deepEqual(made, [system, system, system, system])
})

test("a proof first removes the proofs' copies on disk that were left over a day ago, and no other script's however old", () => {
  // Given a proof's copy left 25 hours ago, one 23 hours ago, and old copies of the other scripts
  const dir = project()
  const { disk, env } = folders()
  const old = left(disk, 'red-proof-aB3xY9', 25)
  const kept = [left(disk, 'red-proof-Zz1Yy2', 23), ...['skrymer-ai-scratch-aB3xY9', 'skrymer-ai-arbiter-0123456789ab-aB3xY9', 'break-it-inputs-aB3xY9'].map((name) => left(disk, name, 1000))]

  // When the other scripts run, and then a proof
  copiesMadeByOthers(dir, env)
  const before = existsSync(old)
  const { status, out } = redProof(dir, env)

  // Then only the proof removed anything, and only the old proof's copy
  assert.equal(status, 0, out)
  assert.deepEqual([before, existsSync(old)], [true, false])
  for (const copy of kept) assert.ok(existsSync(join(copy, 'web/cart.mjs')), copy)
})

test('a proof whose TMPDIR is set removes nothing, there or on disk', () => {
  // Given an old proof's copy in the folder on disk and in a TMPDIR of the caller's own
  const dir = project()
  const { disk, env } = folders()
  const own = tempDir('own-')
  const copies = [disk, own].map((folder) => left(folder, 'red-proof-aB3xY9', 1000))

  // When a proof runs
  const { status, out } = redProof(dir, { ...env, TMPDIR: own })

  // Then both are there
  assert.equal(status, 0, out)
  assert.deepEqual(copies.map((copy) => existsSync(copy)), [true, true])
})

test('a proof whose TMPDIR is the folder on disk removes the old copies there', () => {
  // Given an old proof's copy in the folder on disk, which TMPDIR names too, with a slash at its end
  const dir = project()
  const { disk, env } = folders()
  const old = left(disk, 'red-proof-aB3xY9', 25)

  // When a proof runs
  const { status, out } = redProof(dir, { ...env, TMPDIR: `${disk}/` })

  // Then the copy is gone
  assert.equal(status, 0, out)
  assert.equal(existsSync(old), false)
})

test('the clean-up leaves whatever is not a copy a proof made', () => {
  // Given old entries named much like a copy: other prefixes, other endings, a folder made by hand, a file, and links to a folder and to a real old copy elsewhere
  const { disk } = folders()
  const elsewhere = tempDir('elsewhere-')
  const real = left(elsewhere, 'red-proof-aB3xY9', 1000)
  const names = ['my-red-proof-aB3xY9', 'my-proofs-aB3xY9', 'red-proofs-aB3xY9', 'red-proof', 'red-proof-', 'red-proof-notes-2026', 'red-proof-aB3xY9.bak', 'desktop-red-proof-aB3xY9']
  for (const name of names) left(disk, name, 1000)
  left(disk, 'red-proof-backup', 1000, 0o755)
  writeFileSync(join(disk, 'red-proof-aFile1'), 'x\n', { mode: 0o700 })
  age(join(disk, 'red-proof-aFile1'), 1000)
  symlinkSync(real, join(disk, 'red-proof-aLink1'))
  const before = readdirSync(disk).sort()

  // When the old proofs are removed
  removeOldProofs(disk)

  // Then every one is there, and so is what the link leads to
  assert.deepEqual(readdirSync(disk).sort(), before)
  assert.ok(existsSync(join(real, 'web/cart.mjs')))
})

test("the clean-up leaves another user's copy", () => {
  // Given an old copy, and a user who doesn't own it
  const { disk } = folders()
  const copy = left(disk, 'red-proof-aB3xY9', 1000)

  // When the old proofs are removed as that user, then as the owner
  removeOldProofs(disk, { uid: process.getuid() + 1 })
  const asOther = existsSync(join(copy, 'web/cart.mjs'))
  removeOldProofs(disk)

  // Then only the owner's run removed it
  assert.deepEqual([asOther, existsSync(copy)], [true, false])
})

test('the clean-up takes the links in a copy and never what they lead to', () => {
  // Given an old copy linking a project's node_modules, a package in it, a file, a folder above it and nothing at all
  const { disk } = folders()
  const project = tempDir('installed-')
  writeFiles(project, { 'node_modules/fees/index.js': 'real\n', 'notes.txt': 'real\n' })
  const copy = left(disk, 'red-proof-aB3xY9', 0)
  mkdirSync(join(copy, 'api/node_modules'), { recursive: true })
  symlinkSync(join(project, 'node_modules'), join(copy, 'web/node_modules'), 'dir')
  symlinkSync(join(project, 'node_modules/fees'), join(copy, 'api/node_modules/fees'), 'dir')
  symlinkSync(join(project, 'notes.txt'), join(copy, 'notes.txt'))
  symlinkSync(project, join(copy, 'project'), 'dir')
  symlinkSync('/nonexistent-x', join(copy, 'dangling'))
  age(copy, 25)

  // When the old proofs are removed
  removeOldProofs(disk)

  // Then the copy is gone, and the project is whole
  assert.equal(lstatSync(copy, { throwIfNoEntry: false }), undefined)
  assert.equal(readFileSync(join(project, 'node_modules/fees/index.js'), 'utf8'), 'real\n')
  assert.equal(readFileSync(join(project, 'notes.txt'), 'utf8'), 'real\n')
})

test("a copy that can't be removed stops neither the proof nor the removal of the next", { skip: AS_ROOT }, (t) => {
  // Given two old copies, the first in the folder's order holding a folder that may not be changed
  const dir = project()
  const { disk, env } = folders()
  const [stuck, next] = ['red-proof-aaaaaa', 'red-proof-bbbbbb'].map((name) => left(disk, name, 25))
  chmodSync(join(stuck, 'web'), 0o555)
  t.after(() => chmodSync(join(stuck, 'web'), 0o755))

  // When a proof runs
  const { status, out } = redProof(dir, env)

  // Then it proves its red, and the other copy is gone
  assert.equal(status, 0, out)
  assert.deepEqual([existsSync(stuck), existsSync(next)], [true, false])
})
