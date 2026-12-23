import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decisionProblems, publishedAt, readDecisions, standingAnswers } from './decisions.mjs'
import { gitProject, runScript } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'decisions.mjs')

/** An entry [id] of a decisions file, with [fields] in place of its own; a field given as null is left out. */
function entry(id, fields = {}) {
  const all = { Finding: 'CR-1, code-reviewer: "a negative quantity is accepted"', Decided: 'refuse it', Why: 'the lower limit does', 'Other options': 'accept it', Commit: 'none', Undo: 'nothing to undo', ...fields }
  const lines = Object.entries(all).filter(([, value]) => value !== null).map(([name, value]) => `- **${name}:** ${value}`)
  return `## ${id}: May a quantity be negative?\n\n${lines.join('\n')}\n\n`
}

const problemsOf = (...entries) => {
  const file = join(tempDir('decisions-'), 'decisions.md')
  writeFileSync(file, `# Decisions\n\n${entries.join('')}`)
  return decisionProblems(readDecisions(file))
}

/** A project on a [kind] tracker holding `pack/decisions.md` with [entries], and a gh that logs what it was sent and answers as [gh] says. */
function project(entries, { kind = 'github', gh = `process.stdout.write('https://github.com/acme/shop/issues/50\\n')` } = {}) {
  const dir = gitProject({ '.claude/skrymer-ai.config.mjs': `export default { tracker: { kind: '${kind}' } }\n`, 'pack/decisions.md': `# Ours\n\n${entries.join('')}` })
  const stub = join(tempDir('decisions-gh-'), 'gh.mjs')
  writeFileSync(stub, `import { appendFileSync, readFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(`${stub}.log`)}, JSON.stringify({ args: process.argv.slice(2), body: readFileSync(0, 'utf8') }) + '\\n')\n${gh}\n`)
  const publish = (...args) => runScript(SCRIPT, dir, ['publish', 'pack/decisions.md', '--title', 'Cart limits', ...args], { SKRYMER_AI_GH: `node ${stub}` })
  const calls = () => (existsSync(`${stub}.log`) ? readFileSync(`${stub}.log`, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])
  return { dir, file: join(dir, 'pack/decisions.md'), publish, calls }
}

test('a decision with every field is whole, and each missing one is named', () => {
  // Given a whole entry, one lacking two fields, and one with an empty field
  // When each is checked
  // Then only the last two are faulted, by name
  assert.deepEqual(problemsOf(entry('D-1')), [])
  assert.match(problemsOf(entry('D-1', { Undo: null, Why: null }))[0], /^D-1: the decision has no Why, Undo, and the user can't review it without/)
  assert.match(problemsOf(entry('D-1', { Finding: '' }))[0], /has no Finding,/)
  assert.match(problemsOf(entry('D-1').replace('May a quantity be negative?', ''))[0], /has no question,/)
})

test('each decision has its own id and its own commit', () => {
  // Given two entries sharing an id, two sharing a commit under a short and a long hash, two that changed nothing, and one whose commit is prose
  // When each pair is checked
  // Then the shared id, the shared commit and the prose are named, and two with none are fine
  assert.deepEqual(problemsOf(entry('D-1'), entry('D-1')), ['D-1: two decisions share this id.'])
  assert.match(problemsOf(entry('D-1', { Commit: '1a2b3c4' }), entry('D-2', { Commit: '1a2b3c4d5e' }))[0], /^D-2: shares commit 1a2b3c4d5e with D-1\./)
  assert.deepEqual(problemsOf(entry('D-1'), entry('D-2'), entry('D-3', { Commit: '1a2b3c4' })), [])
  assert.match(problemsOf(entry('D-1', { Commit: 'the last one' }))[0], /its Commit reads "the last one"/)
})

test('publishing creates one issue, then updates it, and says how many decisions wait', () => {
  // Given two decisions, one of them already answered
  const { file, publish, calls } = project([entry('D-1'), entry('D-2', { 'Your answer': '"fine"' })])

  // When they are published, changed and published again
  const first = publish()
  const published = publishedAt(file)
  appendFileSync(file, entry('D-3'))
  const stale = publishedAt(file)
  const second = publish()

  // Then the issue is made once and edited once, whole, and a change unpublished is told from one published
  assert.deepEqual([first.status, first.stdout], [0, "1 of 2 decisions waits for the user's review: https://github.com/acme/shop/issues/50\n"])
  assert.deepEqual([second.status, second.stdout], [0, "2 of 3 decisions wait for the user's review: https://github.com/acme/shop/issues/50\n"])
  assert.deepEqual([published, stale, publishedAt(file)], ['https://github.com/acme/shop/issues/50', null, 'https://github.com/acme/shop/issues/50'])
  const [created, edited] = calls()
  assert.deepEqual(created.args, ['issue', 'create', '--title', 'Decisions to review: Cart limits', '--body-file', '-'])
  assert.deepEqual(edited.args.slice(0, 3), ['issue', 'edit', 'https://github.com/acme/shop/issues/50'])
  assert.match(created.body, /^The sign-off took these decisions itself.*None of them is approved until you have looked at it\.[\s\S]*## D-1: May a quantity/)
  assert.doesNotMatch(created.body, /# Ours/)
  assert.match(edited.body, /## D-3:/)
})

test('a local tracker gets them as a file at the path given', () => {
  // Given a local tracker
  const { dir, file, publish, calls } = project([entry('D-1')], { kind: 'local' })

  // When they are published with no path, then with one, then again
  const [none, at, again] = [publish(), publish('--to', 'docs/issues/12-decisions.md'), publish()]

  // Then the first is refused, and the others write the file and never ask gh
  assert.deepEqual([none.status, at.status, again.status], [1, 0, 0])
  assert.match(none.stdout, /^STOP: a local tracker keeps its issues as files: name this one with --to/)
  assert.match(readFileSync(join(dir, 'docs/issues/12-decisions.md'), 'utf8'), /^# Decisions to review: Cart limits\n[\s\S]*## D-1/)
  assert.equal(publishedAt(file), 'docs/issues/12-decisions.md')
  assert.deepEqual(calls(), [])
})

test('nothing is published that the user could not review, or that gh refused', () => {
  // Given an entry with no undo, a file with no entry, and a gh that fails or prints no link
  const cases = [
    [project([entry('D-1', { Undo: null })]), /^STOP: the decisions can't be reviewed as they stand:\n- D-1: the decision has no Undo/],
    [project([]), /^STOP: pack\/decisions\.md holds no decision/],
    [project([entry('D-1')], { gh: `process.stderr.write('not signed in'); process.exitCode = 4` }), /^STOP: gh couldn't create the decisions issue: not signed in/],
    [project([entry('D-1')], { gh: '' }), /^STOP: gh created the decisions issue and printed no link/],
  ]
  for (const [{ file, publish }, message] of cases) {
    // When each is published
    const { status, stdout } = publish()

    // Then it stops, saying why, and nothing counts as published
    assert.equal(status, 1)
    assert.match(stdout, message)
    assert.equal(publishedAt(file), null)
  }
})

test('a standing answer is a dated line in the user’s words', () => {
  // Given a list with two answers, one undated line and a heading
  const text = '# Standing answers\n\n- 2026-12-23: "always fix a regression"\n- "log a cosmetic finding"\n- 2026-12-24: "keep the API stable"  \n'

  // When it is read
  // Then only the dated ones count
  assert.deepEqual(standingAnswers(text), ['always fix a regression', 'keep the API stable'])
})
