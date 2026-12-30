import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { pathWith } from './server-stubs.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(HERE, 'save-parts.mjs')
const CART = 'export const total = (a, b) => a + b\n'
const ISSUE = `# Cart

## Acceptance criteria

- [ ] \`total\` adds "two" prices, at $HOME's $(rate) or \\1.
- [ ] A cart shows \`a|b\`, and it's emptied after a sale.
`
const head = '## Ledger: #7\n\n| id | criterion | verdict | evidence |\n|---|---|---|---|\n'
const ADDS = '| AC-1 | `total` adds "two" prices, at $HOME\'s $(rate) or \\1. |'
const SHOWS = '| AC-2.a | A cart shows `a\\|b` |'
const EMPTIED = "| AC-2.b | it's emptied after a sale. |"
const EMPTY = `${head}${ADDS}  |  |\n${SHOWS}  |  |\n${EMPTIED}  |  |\n`
const mutation = (id, find) => `\`\`\`json\n${JSON.stringify({ id, file: 'cart.mjs', find, replace: '' })}\n\`\`\`\n`
const ANSWERED = `${head}${ADDS} MET (test: adds) |  |\n${SHOWS} MET (probe: a) |  |\n${EMPTIED}  |  |\n\n## Mutations\n\n${mutation('AC-1', ' + b')}`

/** A project with the issue in a folder of its own, a config and a cart. */
const project = (issue = ISSUE) =>
  realpathSync(gitProject({ '.claude/skrymer-ai.config.mjs': "export default { signOff: { gates: ['code-review'] }, tracker: { kind: 'local' } }\n", 'docs/issues/7 cart.md': issue }, { 'cart.mjs': CART }))
const LOCAL = 'docs/issues/7 cart.md'
const partsDir = (dir) => join(dir, '.git', 'skrymer-ai', 'parts')
const listAt = (dir) => join(partsDir(dir), 'docs-issues-7-cart.md')

/** Runs the command as the skill gives it: in bash, with [list] in a quoted heredoc. */
function save(dir, list, issue = LOCAL, env = {}) {
  const command = `node '${SCRIPT}' '${issue}' <<'END'\n${list}END\n`
  const { status, stdout, stderr } = spawnSync('/bin/bash', ['-c', command], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } })
  return { status, stdout, out: stdout + stderr }
}

test('a list with no answers is saved as it was given, and the run says where', () => {
  // Given an issue whose criteria hold backticks, quotes, a dollar, a backslash and a pipe
  const dir = project()

  // When its list is given with every answer empty
  const run = save(dir, EMPTY)

  // Then the file holds it sign for sign, and the output gives its path and nothing to prove
  assert.equal(run.status, 0, run.out)
  assert.equal(readFileSync(listAt(dir), 'utf8'), EMPTY)
  assert.match(run.stdout, /0 of its 3 rows are answered/)
  assert.ok(run.stdout.includes(listAt(dir)), run.stdout)
  assert.doesNotMatch(run.stdout, /red-proof/)
})

test('an answered list replaces the empty one, and the run gives the command that proves it', () => {
  // Given a saved list with no answers
  const dir = project()
  save(dir, EMPTY)

  // When it is given again with one row tested, one probed and one still open
  const run = save(dir, ANSWERED)

  // Then it is saved, and the command names the list and its label
  assert.equal(run.status, 0, run.out)
  assert.equal(readFileSync(listAt(dir), 'utf8'), ANSWERED)
  assert.match(run.stdout, /2 of its 3 rows are answered/)
  assert.ok(run.stdout.includes(`red-proof.mjs --ledger ${listAt(dir)} --label parts-docs-issues-7-cart\n`), run.stdout)
})

test('a list with a fault is refused with what to correct, and the saved one stays', () => {
  // Given a saved list, and one fault at a time in the next
  const dir = project()
  save(dir, ANSWERED)
  const faults = [
    [ANSWERED.replace("it's emptied after a sale.", 'the cart is emptied'), /AC-2\.b: "the cart is emptied" isn't in criterion 2, which reads/],
    [EMPTY.replace(`${ADDS}  |  |\n`, ''), /criterion 1: no row of the list is of it/],
    [EMPTY.replace('AC-2.b', 'AC-3'), /AC-3: the issue has no criterion 3/],
    [EMPTY.replace('AC-2.b', 'AC-2.a'), /AC-2\.a: 2 rows share the id/],
    [EMPTY.replace('AC-2.b', 'AC-2'), /AC-2: AC-2 has a row of its own beside the rows it is split in/],
    [ANSWERED.replace('MET (probe: a)', 'to do'), /AC-2\.a: it has no answer/],
    [ANSWERED.replace('MET (probe: a)', 'MET (test: shows)'), /AC-2\.a: it names no mutation/],
    [`${ANSWERED.replace('MET (probe: a)', 'MET (test: shows)')}${mutation('AC-2.a', ' + b')}`, /AC-2\.a: it has the same mutation as AC-1/],
    [`${ANSWERED}\`\`\`json\n{ "id":\n\`\`\`\n`, /Mutations: a Mutations block is not JSON/],
    ['', /criterion 1: no row/],
  ]
  for (const [list, message] of faults) {
    // When it is given
    const run = save(dir, list)

    // Then nothing is saved, and the run names the row and what is wrong
    assert.equal(run.status, 1, String(message))
    assert.match(run.stdout, message)
    assert.match(run.stdout, /nothing was saved/)
    assert.equal(readFileSync(listAt(dir), 'utf8'), ANSWERED)
  }
})

test('text a mutation no longer finds is the recorder’s to say, so the rest can still be saved', () => {
  // Given a list whose mutation replaces text that isn't in the code
  const dir = project()
  const list = ANSWERED.replace(' + b', ' - b')

  // When it is given
  const run = save(dir, list)

  // Then it is saved
  assert.equal(run.status, 0, run.out)
  assert.equal(readFileSync(listAt(dir), 'utf8'), list)
})

test('words no row quotes are named, and the list is saved', () => {
  // Given a list that leaves out half a criterion
  const dir = project()

  // When it is given
  const run = save(dir, EMPTY.replace(`${EMPTIED}  |  |\n`, ''))

  // Then it is saved, with the words it leaves out
  assert.equal(run.status, 0, run.out)
  assert.match(run.stdout, /criterion 2: no row quotes ", and its emptied after a sale\."/)
})

test('an issue that can’t be read, or has no checklist, gets no list', () => {
  // Given a project whose issue has no checklist
  const dir = project('# Cart\n\nIt adds.\n')

  // When a list is given for it, for one that isn't there, and for none
  const [none, gone] = [save(dir, EMPTY), save(dir, EMPTY, 'gone.md')]
  const unnamed = runScript(SCRIPT, dir)

  // Then each is refused, saying why, and nothing is made
  assert.deepEqual([none.status, gone.status, unnamed.status], [1, 1, 1])
  assert.match(none.stdout, /no checklist of acceptance criteria in its body/)
  assert.match(gone.stdout, /gone\.md" could not be read/)
  assert.match(unnamed.stdout, /usage: /)
  assert.equal(existsSync(partsDir(dir)), false)
})

test('it writes the one file, and not through a link put in its place', () => {
  // Given a link to the code where the list goes
  const dir = project()
  mkdirSync(partsDir(dir), { recursive: true })
  symlinkSync(join(dir, 'cart.mjs'), listAt(dir))

  // When the list is given
  const run = save(dir, EMPTY)

  // Then the code is as it was, the list is a file, and nothing else is there
  assert.equal(run.status, 0, run.out)
  assert.equal(readFileSync(join(dir, 'cart.mjs'), 'utf8'), CART)
  assert.equal(readFileSync(listAt(dir), 'utf8'), EMPTY)
  assert.deepEqual(readdirSync(partsDir(dir)), ['docs-issues-7-cart.md'])
  assert.equal(git(dir, 'status', '--porcelain'), git(project(), 'status', '--porcelain'))
})

test('a GitHub issue is read from its body, by its number with or without a #', () => {
  // Given issue 12 on GitHub
  const dir = realpathSync(gitProject({ '.claude/skrymer-ai.config.mjs': "export default { signOff: { gates: ['code-review'] } }\n" }, { 'a.md': 'a\n' }))
  const path = pathWith(['gh'], { isolated: true })
  writeFiles(path, { 'body.txt': ISSUE })
  writeFileSync(join(path, 'gh'), `#!/bin/sh\ncase "$*" in *"issue view 12 --json body --jq .body") /bin/cat "${path}/body.txt" ;; *) exit 1 ;; esac\n`)
  chmodSync(join(path, 'gh'), 0o755)

  // When its list is given each way
  // Then it is saved by its number
  for (const issue of ['12', '#12']) {
    const run = save(dir, EMPTY, issue, { PATH: path })
    assert.equal(run.status, 0, run.out)
    assert.ok(run.stdout.includes(join(partsDir(dir), '12.md')), run.stdout)
  }
})

test('a project git does not see saves nothing, and leaves nothing beside it', () => {
  // Given a project whose git folder is no repo
  const dir = project()
  const before = readdirSync(dirname(dir)).filter((name) => name.startsWith(basename(dir)))

  // When its list is given
  const run = save(dir, EMPTY, LOCAL, { GIT_DIR: join(dir, 'no-repo') })

  // Then it is refused with why, and the folder above holds nothing new
  assert.equal(run.status, 1, run.out)
  assert.match(run.stdout, /STOP: nothing was saved\.\n- git finds no repo here/)
  assert.deepEqual(readdirSync(dirname(dir)).filter((name) => name.startsWith(basename(dir))), before)
})
