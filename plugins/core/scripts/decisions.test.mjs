import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appliedAnswers, decisionProblems, decisionsFile, publishedAt, publishedState, readDecisions, standingAnswers, unmetIn } from './decisions.mjs'
import { logEvent } from './events.mjs'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { endSignOff, saveRound, saveVersions } from './sign-off-state.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'decisions.mjs')

/** An entry [id] of a decisions file, with [fields] in place of its own, one answered kept as decided; a field given as null is left out. */
function entry(id, fields = {}) {
  const all = { Finding: 'CR-1, code-reviewer: "a negative quantity is accepted"', Decided: 'refuse it', Why: 'the lower limit does', 'Other options': 'accept it', Commit: 'none', Undo: 'nothing to undo', ...(fields['Your answer'] && { Outcome: 'kept' }), ...fields }
  const lines = Object.entries(all).filter(([, value]) => value !== null).map(([name, value]) => `- **${name}:** ${value}`)
  return `## ${id}: May a quantity be negative?\n\n${lines.join('\n')}\n\n`
}

const fileOf = (text) => {
  const file = join(tempDir('decisions-'), 'decisions.md')
  writeFileSync(file, text)
  return file
}
const problemsOf = (...entries) => decisionProblems(readDecisions(fileOf(`# Decisions\n\n${entries.join('')}`)))

/** A gh whose one issue, 50, holds what was last sent to it. */
const KEEPS = `const sent = readFileSync(log, 'utf8').trim().split('\\n').map((line) => JSON.parse(line)).filter(({ args }) => args[1] !== 'view').at(-1)
process.stdout.write(process.argv[3] === 'view' ? JSON.stringify({ title: sent.args[sent.args.indexOf('--title') + 1], body: sent.body, createdAt: '2026-01-01T00:00:00Z', url: 'https://github.com/acme/shop/issues/50' }) : 'https://github.com/acme/shop/issues/50\\n')`

/** A project on a [kind] tracker on a branch of issue 12 whose decisions file holds [entries], and a gh that logs what it was sent and answers as [gh] says. */
function project(entries, { kind = 'github', gh = KEEPS } = {}) {
  const dir = gitProject({ '.claude/skrymer-ai.config.mjs': `export default { tracker: { kind: '${kind}' } }\n` })
  git(dir, 'switch', '-qc', '12-cart-limits')
  const file = join(dir, '.git/skrymer-ai/decisions/12.md')
  writeFiles(dir, { '.git/skrymer-ai/decisions/12.md': `# Ours\n\n${entries.join('')}` })
  const stub = join(tempDir('decisions-gh-'), 'gh.mjs')
  writeFileSync(stub, `import { appendFileSync, readFileSync } from 'node:fs'\nconst log = ${JSON.stringify(`${stub}.log`)}\nappendFileSync(log, JSON.stringify({ args: process.argv.slice(2), body: readFileSync(0, 'utf8') }) + '\\n')\n${gh}\n`)
  const publish = (...args) => runScript(SCRIPT, dir, ['publish', '--title', 'Cart limits', ...args], { SKRYMER_AI_GH: `node ${stub}` })
  const calls = () => (existsSync(`${stub}.log`) ? readFileSync(`${stub}.log`, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])
  const run = (...args) => runScript(SCRIPT, dir, args, { SKRYMER_AI_GH: `node ${stub}` })
  return { dir, file, publish, calls, run, stub }
}

/** A gh whose `issue view` shows an issue of this [title] and [body], and whose other commands print a link. */
const VIEWED = (title, body) => `process.stdout.write(process.argv[3] === 'view' ? ${JSON.stringify(JSON.stringify({ title, body, createdAt: '2026-01-01T00:00:00Z' }))} : 'https://github.com/acme/shop/issues/50\\n')`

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
  // Given two decisions
  const { file, publish, calls } = project([entry('D-1'), entry('D-2')])

  // When they are published, one is answered and another added, and they are published again
  const first = publish()
  const published = publishedAt(file)
  writeFileSync(file, `${readFileSync(file, 'utf8').trimEnd()}\n- **Your answer:** "fine"\n- **Outcome:** kept\n\n${entry('D-3')}`)
  const stale = publishedAt(file)
  const second = publish()

  // Then the issue is made once and edited once, whole, and a change unpublished is told from one published
  assert.deepEqual([first.status, first.stdout], [0, "2 of 2 decisions wait for the user's review: https://github.com/acme/shop/issues/50\n"])
  assert.deepEqual([second.status, second.stdout], [0, "2 of 3 decisions wait for the user's review: https://github.com/acme/shop/issues/50\n"])
  assert.deepEqual([published, stale, publishedAt(file)], ['https://github.com/acme/shop/issues/50', null, 'https://github.com/acme/shop/issues/50'])
  const [created, , edited] = calls()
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
    [project([]), /^STOP: \S+12\.md holds no decision/],
    [project([entry('D-1')], { gh: `process.stderr.write('not signed in'); process.exitCode = 4` }), /^STOP: gh couldn't create the decisions issue: not signed in/],
    [project([entry('D-1')], { gh: '' }), /^STOP: gh created the decisions issue and printed no link/],
    [project([entry('D-1')], { gh: `process.stdout.write('done!')` }), /^STOP: gh created the decisions issue and printed no link.* --to <its link>/],
    [project([entry('D-1', { 'Your answer': '"fine"' })]), /D-1: holds an answer of the user's, and was never published for them to see/],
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
  // Given a list with three answers, one in curly quotes, an undated line and a heading
  const text = '# Standing answers\n\n- 2026-12-23: "always fix a regression"\n- "log a cosmetic finding"\n- 2026-12-24: "keep the API stable"  \n* 2026-12-25: “don’t rename a field”.\n'

  // When it is read
  // Then only the dated ones count
  assert.deepEqual(standingAnswers(text), ['always fix a regression', 'keep the API stable', "don't rename a field"])
})

test('each feature has its own file and issue, which a later session, worktree or branch of it goes on with', () => {
  // Given a published decision of issue 12, a second branch of it in a worktree, and a branch of issue 31 and one of none
  const { dir, publish, calls } = project([entry('D-1')])
  assert.equal(publish().status, 0)
  const second = join(tempDir('worktree-'), 'w')
  git(dir, 'worktree', 'add', '-qb', '12-part-two', second)

  // When each one's file is asked for, and issue 31's decisions are published
  const paths = [decisionsFile(second)]
  for (const branch of ['31-rounding', 'tidy/names']) {
    git(dir, 'switch', '-qc', branch)
    paths.push(decisionsFile(dir))
  }
  git(dir, 'switch', '-q', '31-rounding')
  const at = runScript(SCRIPT, dir, ['path']).stdout.trim()
  writeFileSync(at, entry('D-1'))
  publish()

  // Then issue 12's is one file, and the other's a new issue
  assert.deepEqual(paths.map((path) => path.split('/.git/')[1]), ['12', '31', 'tidy-names'].map((name) => `skrymer-ai/decisions/${name}.md`))
  assert.equal(at, paths[1])
  assert.deepEqual(calls().map(({ args }) => args[1]), ['create', 'create'])
})

test('a clone that lost the record goes on with the issue it is given, and an unreadable record is none', () => {
  // Given decisions whose record is broken, one of them answered, and the issue that holds it
  const { dir, file, publish, calls } = project([entry('D-1', { 'Your answer': '"fine"' })], { gh: VIEWED('Decisions to review: Cart limits', entry('D-1')) })
  writeFiles(dir, { '.git/skrymer-ai/decisions/12.published.json': '{' })

  // When they are published to something that is no link, and to an issue
  const [wrong, right] = [publish('--to', 'docs/12.md'), publish('--to', 'https://github.com/acme/shop/issues/9')]

  // Then only the link is used, for good
  assert.match(wrong.stdout, /^STOP: on GitHub the decisions are an issue: --to is the link/)
  assert.equal(right.status, 0, right.stdout)
  assert.deepEqual(calls().map(({ args }) => args.slice(1, 3)), ['view', 'edit'].map((verb) => [verb, 'https://github.com/acme/shop/issues/9']))
  assert.equal(publishedAt(file), 'https://github.com/acme/shop/issues/9')
})

test('on GitHub only a decisions issue is ever edited', () => {
  // Given the feature's own issue
  const { publish, calls } = project([entry('D-1')], { gh: VIEWED('Cart limits', '- [ ] An empty cart') })

  // When the decisions are published to it
  const { status, stdout } = publish('--to', 'https://github.com/acme/shop/issues/12')

  // Then it stops, and nothing was sent but the look at it
  assert.equal(status, 1)
  assert.match(stdout, /^STOP: https:\/\/github\.com\/acme\/shop\/issues\/12 is "Cart limits", not a decisions issue/)
  assert.deepEqual(calls().map(({ args }) => args[1]), ['view'])
})

test('another feature’s decisions issue isn’t overwritten', () => {
  // Given a decisions issue of another feature
  const { publish, calls } = project([entry('D-1')], { gh: VIEWED('Decisions to review: Refunds', entry('D-1')) })

  // When this one's are published to it
  const { status, stdout } = publish('--to', 'https://github.com/acme/shop/issues/99')

  // Then it stops at the look
  assert.equal(status, 1)
  assert.match(stdout, /is "Decisions to review: Refunds", and this feature's would be "Decisions to review: Cart limits"/)
  assert.deepEqual(calls().map(({ args }) => args[1]), ['view'])
})

test('an answer counts only once the sign-off that asked is over, and holds what it was given to', () => {
  // Given a decision published in a running sign-off
  const { dir, file, publish } = project([entry('D-1')])
  const log = (type) => logEvent(type, { ends: true }, { by: 'test', cwd: dir, session: 's' })
  const answered = (decided = 'refuse it') => writeFileSync(file, `# Ours\n\n${entry('D-1', { Decided: decided, 'Your answer': '"fine"' })}`)
  log('sign-off-plan')
  publish()

  // When it is answered while that runs, once it is over, and then changed under the answer, in the next sign-off
  answered()
  const during = publish()
  log('sign-off-done')
  const after = publish()
  log('sign-off-plan')
  const next = publish()
  answered('accept it')
  const changed = publish()

  // Then only the answer to what they saw, after it, is taken
  assert.match(during.stdout, /D-1: holds an answer of the user's, and the sign-off that decided it still runs/)
  assert.match(after.stdout, /^0 of 1 decision wait/)
  assert.equal(next.status, 0, next.stdout)
  assert.match(changed.stdout, /D-1: what was decided changed under the user's answer, "\\?"fine\\?"", which was to "refuse it"/)
})

test('a published decision can’t be dropped, and one with a mistyped heading isn’t folded into another', () => {
  // Given two published decisions
  const { file, publish } = project([entry('D-1'), entry('D-2')])
  publish()

  // When one is taken out, and when its heading changes
  writeFileSync(file, `# Ours\n\n${entry('D-1')}`)
  const dropped = publish()
  writeFileSync(file, `# Ours\n\n${entry('D-1')}${entry('D-2').replace('## D-2:', '### D-2:')}`)
  const mistyped = publish()

  // Then each is refused
  assert.match(dropped.stdout, /- D-2: was published for the user's review, and its entry is gone/)
  assert.match(mistyped.stdout, /- "### D-2: May a quantity be negative\?": an entry's heading reads "## D-<n>: <the question>"/)
})

test('a deleted issue is made again, and keeps what was answered', () => {
  // Given a published and answered decision, whose issue is gone
  const { file, publish, calls } = project([entry('D-1')], { gh: `if (process.argv[3] === 'view') { process.stderr.write('not found'); process.exit(1) }\nprocess.stdout.write('https://github.com/acme/shop/issues/50\\n')` })
  publish()
  writeFileSync(file, `# Ours\n\n${entry('D-1', { 'Your answer': '"fine"' })}`)

  // When it is published again, as told
  const [failed, made] = [publish(), publish('--recreate')]

  // Then a new issue holds it, answer included
  assert.match(failed.stdout, /If \S+ is gone, publish again with --recreate/)
  assert.match(made.stdout, /^0 of 1 decision wait/)
  assert.deepEqual(calls().map(({ args }) => args[1]), ['create', 'view', 'create'])
})

test('decisions go to no tracker while the config can’t say which', () => {
  // Given a local tracker beside an error, and a misspelt kind
  for (const config of [`{ tracker: { kind: 'local' }, stacks: { gone: {} } }`, `{ tracker: { kind: 'locl' } }`, `{ tracker: 'local' }`]) {
    const { dir, publish, calls } = project([entry('D-1')])
    writeFiles(dir, { '.claude/skrymer-ai.config.mjs': `export default ${config}\n` })

    // When they are published
    const { status, stdout } = publish()

    // Then it stops, and gh is sent nothing
    assert.equal(status, 1)
    assert.match(stdout, /^STOP: the project config has errors, so the tracker isn't known:\n- /)
    assert.deepEqual(calls(), [])
  }
})

test('an example ahead of the entries stays out of the issue', () => {
  // Given a file that shows the form in a code block first
  const { publish, calls } = project([`\`\`\`\n${entry('D-9')}\`\`\`\n\n`, entry('D-1')])

  // When it is published
  publish()

  // Then the issue starts at the first entry
  assert.doesNotMatch(calls()[0].body, /D-9|\`\`\`/)
  assert.match(calls()[0].body, /## D-1/)
})

test('publishing to a local tracker never overwrites another file', () => {
  // Given the feature's own issue at the path named
  const { dir, publish } = project([entry('D-1')], { kind: 'local' })
  writeFiles(dir, { 'docs/issues/12.md': '# Cart limits\n' })

  // When the decisions are published there
  const { status, stdout } = publish('--to', 'docs/issues/12.md')

  // Then it stops, and the issue is as it was
  assert.equal(status, 1)
  assert.match(stdout, /^STOP: docs\/issues\/12\.md holds something else/)
  assert.equal(readFileSync(join(dir, 'docs/issues/12.md'), 'utf8'), '# Cart limits\n')
})

test('entries are read whatever their line endings, bullets and bold, and an example in a code block is none', () => {
  // Given an entry in another typography, after an example
  const text = `\`\`\`\n${entry('D-9')}\`\`\`\n${entry('D-1')}`.replaceAll('- **', '* **').replaceAll(':** ', '**: ').replaceAll('\n', '\r\n')

  // When it is read
  const entries = readDecisions(fileOf(text))

  // Then it alone is there, whole
  assert.deepEqual(entries.map(({ id }) => id), ['D-1'])
  assert.deepEqual(decisionProblems(entries), [])
})

test('what standing answers settled is published apart, and is no decision to review', () => {
  // Given only findings a standing answer settled, with a line of another section after them
  const { file, publish, calls } = project(['## Settled by your standing answers\n\n- CR-2: “keep the API stable” — left it\n\n## Notes\n\n- CR-3: "x" — y\n'])

  // When they are read and published
  const applied = appliedAnswers(file)
  const { stdout } = publish()

  // Then each has its row and answer, and nothing waits
  assert.deepEqual(applied, [{ id: 'CR-2', answer: 'keep the API stable' }])
  assert.match(stdout, /^0 of 0 decisions wait for/)
  assert.match(calls()[0].body, /## Settled by your standing answers\n\n- CR-2/)
})

const ISSUE = 'https://github.com/acme/shop/issues/50'
/** Runs decisions.mjs in [dir] with [args], against a gh that answers `list` and `view` with [issues]. */
function withIssues(dir, issues, ...args) {
  const stub = join(tempDir('decisions-gh-'), 'gh.mjs')
  const all = issues.map(({ title, body, url = ISSUE }) => ({ title, body, url, createdAt: '2026-01-01T00:00:00Z' }))
  writeFileSync(stub, `const issues = ${JSON.stringify(all)}\nconst [, command, at] = process.argv.slice(2)\nif (command === 'list' && !process.argv.join(' ').includes('--author @me')) process.exit(1)\nprocess.stdout.write(command === 'list' ? JSON.stringify(issues) : command === 'view' ? JSON.stringify(issues.find(({ url }) => url.endsWith('/' + at.split('/').at(-1)))) : at)\n`)
  return runScript(SCRIPT, dir, args, { SKRYMER_AI_GH: `node ${stub}` })
}

test('a review after the merge finds the feature’s file by its decisions issue, from any branch, and publishes to it', () => {
  // Given a feature's decisions published, and the checkout back on another branch
  const { dir, file, publish } = project([entry('D-1')])
  publish()
  git(dir, 'switch', '-q', '-')
  const env = [{ title: 'Decisions to review: Cart limits', body: entry('D-1') }]

  // When the file is asked for by link, by number, and by an issue of something else, and an answer is published by it
  const [byLink, byNumber] = [ISSUE, '#50'].map((of) => withIssues(dir, env, 'path', '--of', of).stdout.trim())
  const other = withIssues(dir, [{ title: 'Cart limits', body: '', url: `${ISSUE}1` }], 'path', '--of', `${ISSUE}1`)
  appendFileSync(file, '- **Your answer:** "fine"\n- **Outcome:** kept\n')
  const again = withIssues(dir, env, 'publish', '--of', ISSUE)

  // Then both name the feature's file, the other is refused, and the answer is out with no title given again
  assert.deepEqual([byLink, byNumber], [file, file])
  assert.match(other.stdout, /is "Cart limits", not a decisions issue/)
  assert.deepEqual([again.status, again.stdout], [0, `0 of 1 decision wait for the user's review: ${ISSUE}\n`])
})

test('a clone that never held the decisions gets the file from the issue, and can publish an answer', () => {
  // Given a clone with no decisions file, and the issue another one published
  const dir = gitProject({ 'a.md': 'a\n' })
  const issues = [{ title: 'Decisions to review: Cart limits', body: `Read this first.\n\n${entry('D-1')}` }]

  // When the file is asked for, answered and published
  const file = withIssues(dir, issues, 'path', '--of', ISSUE).stdout.trim()
  const text = readFileSync(file, 'utf8')
  writeFileSync(file, `${text.trimEnd()}\n- **Your answer:** "fine"\n- **Outcome:** kept\n`)
  const { status, stdout } = withIssues(dir, issues, 'publish', '--of', ISSUE)

  // Then it holds the entry alone, and the answer is out
  assert.ok(text.startsWith('## D-1: '), text)
  assert.equal(status, 0, stdout)
  assert.match(stdout, /^0 of 1 decision wait/)
})

test('the answered decisions of every feature are listed with what came of a proposal, and none nobody answered', () => {
  // Given two features with an answered decision each, one of them declined as a standing answer, a third nobody answered, and a standing answer on the default branch
  const dir = gitProject({ 'docs/standing-answers.md': '- 2026-12-01: "always half up"\n' }, { 'a.md': 'a\n' })
  const feature = (name, n, fields) => ({ title: `Decisions to review: ${name}`, url: `${ISSUE}${n}`, body: entry('D-1', fields) })
  const issues = [feature('Cart', 1, { 'Your answer': '"fine"', 'Standing answer': 'declined: "refuse it"' }), feature('Refunds', 2, { 'Your answer': '"yes"' }), feature('Tax', 3, {}), { title: 'Not one', url: ISSUE, body: entry('D-1', { 'Your answer': '"no"' }) }]

  // When they are listed, and when one feature alone has one
  const { stdout } = withIssues(dir, issues, 'answered')
  const one = withIssues(dir, issues.slice(1), 'answered').stdout

  // Then the two are there whole, the others not, and one alone says there is nothing to propose
  assert.equal(
    stdout,
    `Cart (${ISSUE}1)\n  D-1: May a quantity be negative?\n    Decided: refuse it\n    Your answer: "fine"\n    Standing answer: declined: "refuse it"\nRefunds (${ISSUE}2)\n  D-1: May a quantity be negative?\n    Decided: refuse it\n    Your answer: "yes"\nStanding answers:\n  "always half up"\n`
  )
  assert.match(one, /^Only one feature has an answered decision, and a standing answer takes two: there is nothing to propose\.$/m)
})

test('on a local tracker the answered decisions are read from this repo’s own files', () => {
  // Given two features published to files, one answered since
  const { dir, file, publish } = project([entry('D-1')], { kind: 'local' })
  publish('--to', '.scratch/cart/decisions.md')
  appendFileSync(file, '- **Your answer:** "fine"\n- **Outcome:** kept\n')
  publish()
  git(dir, 'switch', '-qc', '13-refunds')
  writeFiles(dir, { '.git/skrymer-ai/decisions/13.md': entry('D-1') })

  // When they are listed, and the file asked for by its path
  const listed = runScript(SCRIPT, dir, ['answered']).stdout
  const path = runScript(SCRIPT, dir, ['path', '--of', '.scratch/cart/decisions.md']).stdout.trim()

  // Then the answered one is there, with what is missing for a proposal
  assert.match(listed, /^Cart limits \(\.scratch\/cart\/decisions\.md\)\n {2}D-1: /)
  assert.match(listed, /^Only one feature has an answered decision/m)
  assert.match(listed, /^No standing answers in docs\/standing-answers\.md\.$/m)
  assert.equal(path, file)
})

/** A second clone of the project at [dir], whose gh is the same [stub]. */
function cloneOf(dir, stub) {
  const clone = join(tempDir('clone-'), 'c')
  git(dir, 'clone', '-q', dir, clone)
  return { clone, run: (...args) => runScript(SCRIPT, clone, args, { SKRYMER_AI_GH: `node ${stub}` }) }
}
const answer = (file, id, words) => writeFileSync(file, readFileSync(file, 'utf8').replace(new RegExp(`(## ${id}:[\\s\\S]*?\\*\\*Undo:.*\\n)`), `$1- **Your answer:** "${words}"\n- **Outcome:** kept\n`))

test('an answer published from one clone is never lost to another’s older copy', () => {
  // Given two decisions published, and the first answered from another clone, by a link to a comment
  const { dir, file, publish, run, stub, calls } = project([entry('D-1'), entry('D-2')])
  publish()
  const other = cloneOf(dir, stub)
  const theirs = other.run('path', '--of', `${ISSUE}#issuecomment-9`).stdout.trim()
  answer(theirs, 'D-1', 'fine')
  const first = other.run('publish', '--of', `${ISSUE}#issuecomment-9`)

  // When the first clone answers the second in the file it is given
  assert.equal(run('path', '--of', `${ISSUE}/`).stdout.trim(), file)
  answer(file, 'D-2', 'yes')
  const second = run('publish', '--of', '50')

  // Then both answers are out, and the feature's file has one name in both clones
  assert.match(first.stdout, /^1 of 2 decisions waits/)
  assert.match(second.stdout, /^0 of 2 decisions wait/)
  assert.match(calls().at(-1).body, /"fine"[\s\S]*"yes"/)
  assert.ok(theirs.endsWith('/.git/skrymer-ai/decisions/12.md'), theirs)
})

test('a file changed here and published elsewhere since is put aside, with nothing sent', () => {
  // Given a decision answered from another clone, and a new one logged in this
  const { dir, file, publish, stub, calls } = project([entry('D-1')])
  publish()
  const other = cloneOf(dir, stub)
  answer(other.run('path', '--of', ISSUE).stdout.trim(), 'D-1', 'fine')
  other.run('publish', '--of', ISSUE)
  appendFileSync(file, entry('D-2'))
  const sent = calls().filter(({ args }) => args[1] === 'edit').length

  // When this one publishes, and again once its own is put back
  const { status, stdout } = publish()
  const aside = /own copy is at (\S+\.txt)\./.exec(stdout)?.[1]
  const between = [calls().filter(({ args }) => args[1] === 'edit').length, readFileSync(file, 'utf8').includes('"fine"'), readFileSync(aside, 'utf8').includes('## D-2')]
  appendFileSync(file, `\n${entry('D-2')}`)
  const again = publish()

  // Then it stopped with both copies kept, and then holds both
  assert.equal(status, 1)
  assert.deepEqual(between, [sent, true, true])
  assert.match(again.stdout, /^1 of 2 decisions waits/)
  assert.match(calls().at(-1).body, /"fine"[\s\S]*## D-2/)
})

test('answers wait for the sign-off of the feature they are of, whatever branch they are published from', () => {
  // Given a decision published in a running sign-off of issue 12, and the checkout on a branch of issue 31 whose own runs
  const { dir, file, publish, run } = project([entry('D-1')])
  const log = (type) => logEvent(type, { ends: true }, { by: 'test', cwd: dir, session: 's' })
  log('sign-off-plan')
  publish()
  answer(file, 'D-1', 'fine')
  git(dir, 'switch', '-qc', '31-rounding')
  const during = run('publish', '--of', ISSUE)

  // When 12's is over and 31's starts
  git(dir, 'switch', '-q', '12-cart-limits')
  log('sign-off-done')
  git(dir, 'switch', '-q', '31-rounding')
  log('sign-off-plan')
  const after = run('publish', '--of', ISSUE)

  // Then only the first is refused
  assert.match(during.stdout, /the sign-off that decided it still runs/)
  assert.match(after.stdout, /^0 of 1 decision wait/)
})

test('a link into another repo is no issue of this one', () => {
  // Given a feature published at issue 50 here, and another repo's issue 50, of the same feature number
  const { dir, publish } = project([entry('D-1')])
  publish()
  const url = 'https://github.com/other/fork/issues/50'

  // When the other's is asked for
  const { status, stdout } = withIssues(dir, [{ title: 'Decisions to review: Theirs', body: `<!-- feature: 12 -->\n\n${entry('D-1')}`, url }], 'path', '--of', url)

  // Then this one's file isn't given for it, nor written over
  assert.equal(status, 1)
  assert.match(stdout, /12\.md holds decisions of the same feature, published at https:\/\/github\.com\/acme/)
})

test('decisions issues of more than a megabyte are listed', () => {
  // Given two answered features whose issues are long
  const dir = gitProject({ 'a.md': 'a\n' })
  const issues = [1, 2].map((n) => ({ title: `Decisions to review: F${n}`, url: `${ISSUE}${n}`, body: `${entry('D-1', { 'Your answer': '"fine"' })}\n${'x'.repeat(800_000)}` }))

  // When they are listed
  const { status, stdout } = withIssues(dir, issues, 'answered')

  // Then both are there
  assert.equal(status, 0, stdout.slice(0, 200))
  assert.match(stdout, /^F1 [\s\S]*^F2 /m)
})

test('on a local tracker another clone reviews from the committed file, and standing answers need no origin', () => {
  // Given a published and committed decisions file with a standing answer on main, in a clone without a remote
  const { dir, publish } = project([entry('D-1')], { kind: 'local' })
  writeFiles(dir, { 'docs/standing-answers.md': '- 2026-12-01: "always half up"\n' })
  publish('--to', 'docs/issues/12-decisions.md')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'decisions')
  const { clone, run } = cloneOf(dir, 'none')
  git(clone, 'switch', '-qC', 'main')
  git(clone, 'remote', 'remove', 'origin')

  // When it is answered there, and what is answered is listed with this clone's file and without
  const file = run('path', '--of', './docs/issues/12-decisions.md').stdout.trim()
  answer(file, 'D-1', 'fine')
  const published = run('publish', '--of', 'docs/issues/12-decisions.md')
  const own = run('answered').stdout
  rmSync(dirname(file), { recursive: true })

  // Then the answer is in the file, and both lists hold it once, with the standing answer
  assert.match(published.stdout, /^0 of 1 decision wait/)
  assert.match(readFileSync(join(clone, 'docs/issues/12-decisions.md'), 'utf8'), /"fine"/)
  assert.equal(own.match(/Your answer/g).length, 1)
  assert.match(own, /^Standing answers:\n {2}"always half up"$/m)
  assert.equal(run('answered').stdout, own)
})

test('words under what a standing answer settled are no answer to the decision above', () => {
  // Given a decision, and the user's words under a line a standing answer settled
  const text = `${entry('D-1')}## Settled by your standing answers\n\n- CR-2: "always half up" — rounded half up\n- **Your answer:** "no, round down"\n`

  // When the entries are read
  const [{ fields }] = readDecisions(fileOf(text))

  // Then the decision still waits
  assert.equal(fields['Your answer'], undefined)
})

test('one feature published twice is one case', () => {
  // Given an answered feature whose issue was made again while the old one stayed
  const dir = gitProject({ 'a.md': 'a\n' })
  const issues = [2, 1].map((n) => ({ title: 'Decisions to review: Cart', url: `${ISSUE}${n}`, body: `<!-- feature: 12 -->\n\n${entry('D-1', { 'Your answer': `"answer ${n}"` })}` }))

  // When they are listed
  const { stdout } = withIssues(dir, issues, 'answered')

  // Then the newest alone counts
  assert.match(stdout, /answer 2/)
  assert.doesNotMatch(stdout, /answer 1/)
  assert.match(stdout, /^Only one feature has an answered decision/m)
})

test('an answer to a file the record doesn’t know was in step is published at once', () => {
  // Given a published decision whose record lost what it published, looked up since
  const { file, publish, run } = project([entry('D-1')])
  publish()
  const record = file.replace('.md', '.published.json')
  const { said, ...rest } = JSON.parse(readFileSync(record, 'utf8'))
  writeFileSync(record, JSON.stringify({ ...rest, hash: '' }))
  run('path', '--of', ISSUE)

  // When it is answered and published
  answer(file, 'D-1', 'fine')
  const { status, stdout } = run('publish', '--of', ISSUE)

  // Then nothing is put aside
  assert.equal(said.length, 1)
  assert.equal(status, 0, stdout)
})

test('an answer the user gave is never dropped, nor written over from a clone that didn’t know it', () => {
  // Given an answered and published decision, and clones whose own entry has no answer, or another
  const { dir, file, publish, stub, calls } = project([entry('D-1')])
  publish()
  answer(file, 'D-1', 'fine')
  publish()
  const sent = calls().length
  const from = (fields) => {
    const { clone, run } = cloneOf(dir, stub)
    git(clone, 'switch', '-qC', '12-cart-limits')
    writeFileSync(run('path').stdout.trim(), entry('D-1', fields))
    return run('publish', '--title', 'Cart limits', '--to', ISSUE)
  }

  // When each clone publishes to the issue, and the first drops the answer
  const [none, other] = [from({ Decided: 'accept it' }), from({ 'Your answer': '"no"' })]
  writeFileSync(file, entry('D-1'))
  const dropped = publish()

  // Then each stops with their words, and nothing was sent
  for (const { status, stdout } of [none, dropped]) {
    assert.equal(status, 1)
    assert.match(stdout, /D-1: the user answered it, "fine", and the entry here lacks their words/)
  }
  assert.match(other.stdout, /D-1: the user answered it, "fine".*Where they have changed their mind since, keep both/)
  assert.ok(calls().slice(sent).every(({ args }) => args[1] === 'view'))
})

test('an emptied issue gives a new clone no decision, and a padded one keeps its feature’s name', () => {
  // Given an issue someone emptied, and one with space added to each line
  const dir = gitProject({ 'a.md': 'a\n' })
  const pathOf = (body) => withIssues(dir, [{ title: 'Decisions to review: Cart', body }], 'path', '--of', ISSUE).stdout.trim()

  // When each one's file is asked for
  const padded = pathOf(`<!-- feature: 12 -->  \r\n\r\n${entry('D-1')}`)
  rmSync(dirname(padded), { recursive: true })
  const emptied = pathOf('gone')

  // Then the names hold, and the emptied one's file is empty
  assert.ok(padded.endsWith('/12.md'), padded)
  assert.equal(readFileSync(emptied, 'utf8'), '')
})

test('a clone that published the feature elsewhere can’t write over the answers of the issue it moves to, and the user may change their mind', () => {
  // Given an answered issue, and a clone whose own record says it published the same decision to another
  const { dir, file, publish, stub, calls } = project([entry('D-1')])
  const { clone, run } = cloneOf(dir, stub)
  git(clone, 'remote', 'set-head', 'origin', 'main')
  git(clone, 'switch', '-qC', '12-cart-limits')
  const own = run('path').stdout.trim()
  writeFileSync(own, entry('D-1'))
  run('publish', '--title', 'Cart limits')
  const record = own.replace(/md$/, 'published.json')
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), link: `${ISSUE}1` }))
  publish()
  answer(file, 'D-1', 'fine')
  publish()
  const move = (fields) => {
    writeFileSync(own, entry('D-1', fields))
    return run('publish', '--to', ISSUE)
  }

  // When it moves there without their words, with others, with what was decided changed, and with both answers
  const refused = [move({}), move({ 'Your answer': '"no"' }), move({ 'Your answer': '“fine”', Decided: 'accept it' })]
  const both = move({ 'Your answer': '"no"', 'Earlier answer': '“fine”' })

  // Then only the last is published, and the old words can't be dropped after it
  assert.deepEqual(refused.map(({ status }) => status), [1, 1, 1])
  assert.match(refused[2].stdout, /D-1: what was decided changed under the user's answer/)
  assert.equal(both.status, 0, both.stdout)
  assert.match(calls().filter(({ args }) => args[1] === 'edit').at(-1).body, /Your answer:\*\* "no"[^]*Earlier answer:\*\* “fine”/)
  assert.match(move({ 'Your answer': '"no"' }).stdout, /D-1: the user answered it, "fine"/)
})

test('on a local tracker, publishing to a file another clone wrote keeps the answers in it', () => {
  // Given a decisions file with an answer, and a clone whose own copy of the decision has none
  const dir = gitProject({ '.claude/skrymer-ai.config.mjs': "export default { stacks: {}, tracker: { kind: 'local' } }\n", 'tickets/decisions.md': `# Decisions to review: Cart\n\n<!-- feature: 12 -->\n\n${entry('D-1', { 'Your answer': '"fine"' })}` })
  git(dir, 'switch', '-qC', '12-cart')
  const run = (...args) => runScript(SCRIPT, dir, args)
  writeFileSync(run('path').stdout.trim(), entry('D-1'))

  // When it is published there
  const { status, stdout } = run('publish', '--title', 'Cart', '--to', 'tickets/decisions.md')

  // Then it stops, and the file holds their words
  assert.equal(status, 1)
  assert.match(stdout, /D-1: the user answered it, "fine"/)
  assert.match(readFileSync(join(dir, 'tickets/decisions.md'), 'utf8'), /"fine"/)
})

test('an answer says whether what was decided is kept or overturned, and nothing else does', () => {
  // Given a published decision
  const { file, publish } = project([entry('D-1')])
  publish()
  const given = (fields) => {
    writeFileSync(file, `# Ours\n\n${entry('D-1', fields)}`)
    return publish()
  }

  // When it is published answered with no outcome, with another word, kept beside the commit that overturned it, and with an outcome and no answer
  const answer = { 'Your answer': '"no, accept it"' }
  const refused = [given({ ...answer, Outcome: null }), given({ ...answer, Outcome: 'changed' }), given({ ...answer, 'Overturned by': '1a2b3c4' }), given({ Outcome: 'overturned' })]
  const whole = given({ ...answer, Outcome: 'overturned' })

  // Then each is refused with what to write, and one overturned with no commit yet is taken
  assert.deepEqual(refused.map(({ status }) => status), [1, 1, 1, 1])
  assert.match(refused[0].stdout, /^- D-1: the user answered it, and its entry doesn't say what became of the decision\. Add "- \*\*Outcome:\*\* overturned" when their answer asks for any change to it, else "- \*\*Outcome:\*\* kept"\. If their words don't say which, ask them\.$/m)
  assert.match(refused[1].stdout, /D-1: its Outcome reads "changed"; it is kept or overturned\./)
  assert.match(refused[2].stdout, /D-1: its Outcome reads kept, and it names a commit that overturned it\./)
  assert.match(refused[3].stdout, /D-1: has an Outcome or a commit that overturned it, and no answer of the user's/)
  assert.deepEqual([whole.status, publishedState(file).entries['D-1'].outcome], [0, 'overturned'])
})

test('an outcome holds as long as the answer it came from', () => {
  // Given a decision the user overturned, published
  const { file, publish } = project([entry('D-1')])
  publish()
  const given = (fields) => {
    writeFileSync(file, `# Ours\n\n${entry('D-1', fields)}`)
    return publish()
  }
  given({ 'Your answer': '"no, accept it"', Outcome: 'overturned' })

  // When it is kept under the same answer, when the outcome is dropped, and when the user changed their mind
  const [flipped, dropped] = [given({ 'Your answer': '"no, accept it"' }), given({ 'Your answer': '"no, accept it"', Outcome: null })]
  const changed = given({ 'Your answer': '"refuse it after all"', 'Earlier answer': '"no, accept it"' })

  // Then only the new answer brings a new outcome
  for (const { stdout } of [flipped, dropped]) assert.match(stdout, /D-1: its Outcome was overturned under the user's answer, "no, accept it"\. Put it back/)
  assert.equal(changed.status, 0, changed.stdout)
})

test('an answer published before outcomes were kept is not refused for having none', () => {
  // Given a decision whose answer an older release published with no outcome, and a second one
  const { file, publish } = project([entry('D-1'), entry('D-2')])
  publish()
  const old = entry('D-1', { 'Your answer': '"fine"', Outcome: null })
  const state = JSON.parse(readFileSync(file.replace('.md', '.published.json'), 'utf8'))
  state.entries['D-1'].answer = '"fine"'
  writeFileSync(file.replace('.md', '.published.json'), JSON.stringify(state))

  // When it is published beside a new answer with an outcome, and beside one without
  writeFileSync(file, `# Ours\n\n${old}${entry('D-2', { 'Your answer': '"yes"', Outcome: null })}`)
  const without = publish()
  writeFileSync(file, `# Ours\n\n${old}${entry('D-2', { 'Your answer': '"yes"' })}`)
  const whole = publish()

  // Then only the new answer owes one
  assert.doesNotMatch(without.stdout, /D-1/)
  assert.match(without.stdout, /D-2: the user answered it, and its entry doesn't say what became of the decision/)
  assert.equal(whole.status, 0, whole.stdout)
})

test('a local decisions file asked for by another name is refused with the paths there are', () => {
  // Given a local tracker with one feature's decisions published
  const { publish, run } = project([entry('D-1')], { kind: 'local' })
  publish('--to', '.scratch/cart/decisions.md')

  // When it is asked for by the feature's number
  const { status, stdout } = run('path', '--of', '12')

  // Then the refusal names its path
  assert.equal(status, 1)
  assert.match(stdout, /^STOP: there is no decisions file at 12\. On a local tracker --of takes the path of the published file: \.scratch\/cart\/decisions\.md\.$/m)
})

test('a changed answer owes a new outcome, an unanswered decision names no commit that overturned it, and one missing outcome is one problem', () => {
  // Given an answer an older release published with no outcome
  const { file, publish } = project([entry('D-1')])
  publish()
  const at = file.replace('.md', '.published.json')
  const state = JSON.parse(readFileSync(at, 'utf8'))
  const given = (published, fields) => {
    writeFileSync(at, JSON.stringify({ ...state, entries: { 'D-1': { ...state.entries['D-1'], ...published } } }))
    writeFileSync(file, `# Ours\n\n${entry('D-1', fields)}`)
    return publish().stdout.split('\n').filter((line) => line.startsWith('- '))
  }

  // When the answer changes with none, when an unanswered one names a commit, and when an outcome is dropped
  const changed = given({ answer: '"fine"' }, { 'Your answer': '"no"', 'Earlier answer': '"fine"', Outcome: null })
  const unanswered = given({}, { 'Overturned by': '1a2b3c4' })
  const dropped = given({ answer: '"fine"', outcome: 'kept' }, { 'Your answer': '"fine"', Outcome: null })

  // Then each is refused once, for its own reason
  assert.deepEqual([changed.length, unanswered.length, dropped.length], [1, 1, 1])
  assert.match(changed[0], /D-1: the user answered it, and its entry doesn't say what became of the decision/)
  assert.match(unanswered[0], /D-1: has an Outcome or a commit that overturned it, and no answer of the user's/)
  assert.match(dropped[0], /D-1: its Outcome was kept under the user's answer, "fine"\. Put it back/)
})

test('an outcome published from one clone holds in another', () => {
  // Given a decision overturned and published, and a second clone that has read it
  const { dir, file, publish, stub } = project([entry('D-1')])
  publish()
  writeFileSync(file, `# Ours\n\n${entry('D-1', { 'Your answer': '"no"', Outcome: 'overturned' })}`)
  publish()
  const { run } = cloneOf(dir, stub)
  const theirs = run('path', '--of', 'https://github.com/acme/shop/issues/50').stdout.trim()

  // When that clone makes it kept
  writeFileSync(theirs, readFileSync(theirs, 'utf8').replace('**Outcome:** overturned', '**Outcome:** kept'))
  const { status, stdout } = run('publish', '--of', 'https://github.com/acme/shop/issues/50')

  // Then it is refused
  assert.equal(status, 1)
  assert.match(stdout, /D-1: its Outcome was overturned under the user's answer, "no"/)
})

test('an answer an older release published to another issue owes no outcome here either', () => {
  // Given a decision this clone published unanswered, and an issue that holds it answered with no outcome
  const answered = entry('D-1', { 'Your answer': '"fine"', Outcome: null })
  const { file, publish } = project([entry('D-1')], { gh: VIEWED('Decisions to review: Cart limits', answered) })
  publish()
  writeFileSync(file, `# Ours\n\n${answered}`)

  // When it is published to that issue
  const { status, stdout } = publish('--to', 'https://github.com/acme/shop/issues/99')

  // Then it is taken
  assert.equal(status, 0, stdout)
})

test('an outcome another issue holds for another answer is not taken for this one', () => {
  // Given an answer this clone published with no outcome, as an older release did, and an issue that holds an earlier answer as kept
  const newer = { 'Your answer': '"no"', 'Earlier answer': '"fine"', Outcome: null }
  const { file, publish } = project([entry('D-1')], { gh: VIEWED('Decisions to review: Cart limits', entry('D-1', { 'Your answer': '"fine"', Outcome: 'kept' })) })
  publish()
  const at = file.replace('.md', '.published.json')
  const state = JSON.parse(readFileSync(at, 'utf8'))
  writeFileSync(at, JSON.stringify({ ...state, entries: { 'D-1': { ...state.entries['D-1'], answer: '"no"', earlier: '"fine"' } } }))
  writeFileSync(file, `# Ours\n\n${entry('D-1', newer)}`)

  // When it is published to that issue
  const { status, stdout } = publish('--to', 'https://github.com/acme/shop/issues/99')

  // Then the older outcome isn't asked back
  assert.equal(status, 0, stdout)
})

/** Runs `write` in the project [dir] with [text] on its stdin, as the feature's own file or by [args]. */
const written = ({ dir, stub }, text, ...args) => {
  const run = spawnSync(process.execPath, [SCRIPT, 'write', ...args], { cwd: dir, input: text, encoding: 'utf8', env: { ...process.env, SKRYMER_AI_GH: `node ${stub}` } })
  return { status: run.status, stdout: run.stdout + run.stderr }
}

test('the script logs a decision itself, in a file it makes, before what standing answers settled', () => {
  // Given a feature with no decisions file yet
  const own = project([])
  rmSync(own.file)

  // When a decision, a standing answer's row and another decision are written
  const first = written(own, entry('D-1'))
  const applied = written(own, '## Settled by your standing answers\n\n- CR-4: "always fix a regression" — fixed the total\n')
  const second = written(own, entry('D-2', { Why: 'it\'s "simpler" and costs $5 `less`' }))

  // Then each is whole, in its own section, and publishing takes them
  assert.deepEqual([first.status, applied.status, second.status], [0, 0, 0], first.stdout + applied.stdout + second.stdout)
  assert.match(first.stdout, /^wrote D-1 to \S+12\.md\n$/)
  const entries = readDecisions(own.file)
  assert.deepEqual(entries.map(({ id }) => id), ['D-1', 'D-2'])
  assert.equal(entries[1].fields.Why, 'it\'s "simpler" and costs $5 `less`')
  assert.deepEqual(appliedAnswers(own.file), [{ id: 'CR-4', answer: 'always fix a regression' }])
  assert.equal(own.publish().status, 0)
})

test('an answer and what follows it are set on the entry there is, the rest of the file kept as it was', () => {
  // Given two published decisions, the first with a finding that runs over two lines, and an example in a code block
  const own = project([entry('D-1').replace('is accepted"', 'is accepted,\n  and so is zero"'), entry('D-2'), '```\n## D-1: an example\n- **Your answer:** "no"\n```\n'])
  own.publish()
  const before = readFileSync(own.file, 'utf8')

  // When an answer is written, then changed, then the commit that overturned it added, and that taken off again
  const answered = written(own, '## D-1\n- **Your answer:** "fine"\n- **Outcome:** kept\n')
  const once = readFileSync(own.file, 'utf8')
  own.publish()
  const changed = written(own, '## D-1: May a quantity be negative?\n\n- **Your answer:** "no"\n- **Earlier answer:** "fine"\n- **Outcome:** overturned\n- **Overturned by:** 1a2b3c4\n')
  const dropped = written(own, '## D-1\n- **Overturned by:**\n')

  // Then each line is there once, and nothing else changed
  assert.deepEqual([answered.status, changed.status, dropped.status], [0, 0, 0], answered.stdout + changed.stdout + dropped.stdout)
  assert.equal(once.replace('- **Your answer:** "fine"\n- **Outcome:** kept\n', ''), before)
  const [first, second] = readDecisions(own.file)
  assert.deepEqual([first.fields['Your answer'], first.fields['Earlier answer'], first.fields.Outcome, first.fields['Overturned by']], ['"no"', '"fine"', 'overturned', undefined])
  assert.equal(second.fields['Your answer'], undefined)
  assert.equal(readFileSync(own.file, 'utf8').match(/Outcome/g).length, 1)
  assert.match(readFileSync(own.file, 'utf8'), /and so is zero/)
})

test('a field written anew takes its old lines with it', () => {
  // Given a decision whose reason runs over two lines
  const own = project([entry('D-1', { Why: 'the lower limit does,\n  and the old one did' })])

  // When its reason is written anew
  const { status, stdout } = written(own, '## D-1\n- **Why:** the design says so\n')

  // Then nothing of the old reason is left
  assert.equal(status, 0, stdout)
  assert.match(readFileSync(own.file, 'utf8'), /\*\*Why:\*\* the design says so\n- \*\*Other options/)
})

test('what publishing would refuse is refused before it is written, and changes nothing', () => {
  // Given two decisions, the first published, the second not
  const own = project([entry('D-1', { Commit: '1a2b3c4' })])
  own.publish()
  assert.equal(written(own, entry('D-2')).status, 0)
  const before = readFileSync(own.file, 'utf8')
  const refused = [
    ['## D-1\n- **Your answer:** "fine"\n', /D-1: the user answered it, and its entry doesn't say what became of the decision/],
    ['## D-2\n- **Your answer:** "fine"\n- **Outcome:** kept\n', /D-2: holds an answer of the user's, and was never published/],
    [entry('D-3', { Undo: null }), /D-3: the decision has no Undo/],
    [entry('D-3', { Commit: '1a2b3c4' }), /D-3: shares commit 1a2b3c4 with D-1/],
    [entry('D-1').replace('May a quantity be negative?', 'May a cart be empty?'), /D-1 is "May a quantity be negative\?".*next free id is D-3/],
    ['## D-3\n- **Commit:** none\n', /D-3: the decision has no question/],
    ['## D-1\n- **Users answer:** "fine"\n', /"Users answer" is no field of an entry/],
    ['## D-1\n- **Why:** one line\nand another\n', /"and another": .*on one line/],
    ['### D-1: May a quantity be negative?\n', /"### D-1: May a quantity be negative\?"/],
    ['- **Why:** of nothing\n', /"- \*\*Why:\*\* of nothing"/],
    ['## Settled by your standing answers\n- CR-4 fixed it\n', /"- CR-4 fixed it"/],
    ['', /nothing to write/],
    [`${entry('D-3')}${entry('D-4', { Why: null })}`, /D-4: the decision has no Why/],
  ]

  // When each is written
  // Then it is refused by name, and the file is as it was
  for (const [text, message] of refused) {
    const { status, stdout } = written(own, text)
    assert.equal(status, 1, text)
    assert.match(stdout, message)
    assert.match(stdout, /^STOP: /)
    assert.equal(readFileSync(own.file, 'utf8'), before, text)
  }
})

test('a fault in another entry doesn’t hold up a write, unless the write makes it', () => {
  // Given a file whose first entry lacks its undo, and whose second changed something
  const own = project([entry('D-1', { Undo: null }), entry('D-2', { Commit: '1a2b3c4' })])

  // When a third is written, and then the first given the second's commit
  const third = written(own, entry('D-3'))
  const shared = written(own, '## D-1\n- **Undo:** revert it\n- **Commit:** 1a2b3c4\n')

  // Then the third is taken, and the shared commit refused, though it is named under the second
  assert.equal(third.status, 0, third.stdout)
  assert.equal(shared.status, 1)
  assert.match(shared.stdout, /D-2: shares commit 1a2b3c4 with D-1/)
})

test('a row a standing answer settled is written once, with what the user said of it', () => {
  // Given a row that a standing answer settled
  const own = project([entry('D-1')])
  const row = '- CR-4: "always fix a regression" — fixed the total'
  written(own, `## Settled by your standing answers\n${row}\n- CR-5: "keep it small" — left it\n`)

  // When their words on it are added
  const { status } = written(own, `## Settled by your standing answers\n${row}. Overturned: "not this one"\n`)

  // Then the row is there once, with them
  assert.equal(status, 0)
  assert.deepEqual(appliedAnswers(own.file).map(({ id }) => id), ['CR-4', 'CR-5'])
  assert.match(readFileSync(own.file, 'utf8'), /fixed the total\. Overturned: "not this one"\n- CR-5/)
})

test('a review writes to the feature its issue is of, from any branch', () => {
  // Given a published decision, and a checkout moved to another branch
  const own = project([entry('D-1')])
  own.publish()
  git(own.dir, 'switch', '-qc', '40-other')

  // When an answer is written by the decisions issue
  const { status, stdout } = written(own, '## D-1\n- **Your answer:** "fine"\n- **Outcome:** kept\n', '--of', '50')

  // Then it is in that feature's file
  assert.equal(status, 0, stdout)
  assert.equal(readDecisions(own.file)[0].fields['Your answer'], '"fine"')
  assert.equal(existsSync(join(own.dir, '.git/skrymer-ai/decisions/40.md')), false)
})

test('a decision or a row logged by mistake is dropped, and one published is not', () => {
  // Given one published decision, one logged since, and a row a standing answer settled
  const own = project([entry('D-1')])
  own.publish()
  written(own, `${entry('D-2')}## Settled by your standing answers\n- CR-4: "keep it small" — left it\n`)

  // When each is dropped, and one that isn't there
  const [published, unknown, both] = [own.run('drop', 'D-1'), own.run('drop', 'D-9'), own.run('drop', 'D-2', 'CR-4')]

  // Then only what nobody was shown goes
  assert.deepEqual([published.status, unknown.status, both.status], [1, 1, 0], both.stdout)
  assert.match(published.stdout, /^STOP: .*D-1: was published for the user's review/s)
  assert.match(unknown.stdout, /^STOP: \S+12\.md holds no D-9/)
  assert.deepEqual(readDecisions(own.file).map(({ id }) => id), ['D-1'])
  assert.deepEqual(appliedAnswers(own.file), [])
})

test('an entry whose heading was mistyped by hand can be taken out and written again', () => {
  // Given a file written by hand, two of its headings in another form than an entry's, one after the other
  const own = project([entry('D-1').replace('## D-1:', '### D-1:'), entry('D-2').replace('## D-2:', '### **D-2**:'), entry('D-3')])
  const refused = own.publish()

  // When the first is dropped, then the second, and both are written whole
  const first = own.run('drop', 'D-1')
  const between = readFileSync(own.file, 'utf8')
  const second = own.run('drop', 'D-2')
  const both = written(own, entry('D-1') + entry('D-2'))

  // Then publishing says what to do, each goes alone, and the file can be published
  assert.match(refused.stdout, /"### D-1: May a quantity be negative\?".*decisions\.mjs drop D-1/)
  assert.deepEqual([first.status, second.status, both.status], [0, 0, 0], first.stdout + second.stdout + both.stdout)
  assert.match(between, /### \*\*D-2\*\*:[\s\S]*## D-3:/)
  assert.deepEqual(readDecisions(own.file).map(({ id }) => id).sort(), ['D-1', 'D-2', 'D-3'])
  assert.equal(own.publish().status, 0)
})

test('an entry that was at fault is refused until its own write puts it right', () => {
  // Given an entry with no undo and no reason
  const own = project([entry('D-1', { Undo: null, Why: null })])

  // When its decision is written, and then what it lacks
  const [still, right] = [written(own, '## D-1\n- **Decided:** refuse it\n'), written(own, '## D-1\n- **Undo:** revert it\n- **Why:** the limit does\n')]

  // Then only the second is taken
  assert.deepEqual([still.status, right.status], [1, 0], right.stdout)
  assert.match(still.stdout, /D-1: the decision has no Why, Undo/)
})

test('an answer is refused while the sign-off that decided it runs, from its own branch and by its issue from another', () => {
  // Given a decision published in a sign-off that still runs
  const own = project([entry('D-1')])
  logEvent('sign-off-plan', { ends: true }, { by: 'test', cwd: own.dir, session: 's' })
  own.publish()
  const answer = '## D-1\n- **Your answer:** "fine"\n- **Outcome:** kept\n'

  // When it is answered there, and from another branch
  const here = written(own, answer)
  git(own.dir, 'switch', '-qc', '40-other')
  const there = written(own, answer, '--of', '50')

  // Then neither is taken
  for (const { status, stdout } of [here, there]) {
    assert.equal(status, 1, stdout)
    assert.match(stdout, /D-1: .*the sign-off that decided it still runs/)
  }
})

test('a write reads the file as the reader does: an example is no entry, and a new one goes ahead of the standing answers', () => {
  // Given a file with an example of D-1 ahead of the entry, a code block within the entry, a field held twice, and a settled row
  const own = project(['```\n## D-1: an example\n- **Why:** none\n```\n\n', entry('D-1').trimEnd(), '\n\n```\n- **Why:** of code\n```\n- **Why:** a second time\n\n', '## Settled by your standing answers\n\n- CR-1: "a" — one\n- CR-2: "b" — two\n- CR-3: "c" — three\n'])

  // When the entry's reason, a new entry and a row are written, from a stdin with other line endings, and a row dropped
  const text = `## D-1\n- **Why:** once\n${entry('D-2')}## Settled by your standing answers\n- CR-1: “a” — one more\n`.replaceAll('\n', ' \r\n')
  const { status, stdout } = written(own, text)
  const dropped = own.run('drop', 'CR-2')

  // Then the examples stand, each field is there once, and the rows keep their neighbours
  assert.deepEqual([status, dropped.status], [0, 0], stdout + dropped.stdout)
  const after = readFileSync(own.file, 'utf8')
  assert.match(after, /```\n## D-1: an example\n- \*\*Why:\*\* none\n```/)
  assert.match(after, /```\n- \*\*Why:\*\* of code\n```/)
  assert.doesNotMatch(after, /a second time|the lower limit does.*\n[^`]*D-2/)
  assert.deepEqual(readDecisions(own.file).map(({ id, fields }) => [id, fields.Why]), [['D-1', 'once'], ['D-2', 'the lower limit does']])
  assert.ok(after.indexOf('## D-2:') < after.indexOf('## Settled'))
  assert.deepEqual(appliedAnswers(own.file).map(({ id }) => id), ['CR-1', 'CR-3'])
  assert.match(after, /— one more\n/)
})

test('a settled row keeps the words that settled it, and its section goes with the last one', () => {
  // Given a row that a standing answer settled
  const own = project([entry('D-1')])
  written(own, '## Settled by your standing answers\n- CR-4: "keep it small" — left it\n')

  // When it is written with other words, with a field under the rows, and dropped
  const [other, field, dropped] = [written(own, '## Settled by your standing answers\n- CR-4: "not this one"\n'), written(own, '## Settled by your standing answers\n- **Why:** x\n'), own.run('drop', 'CR-4')]

  // Then the first two are refused, and nothing of the section is left
  assert.deepEqual([other.status, field.status, dropped.status], [1, 1, 0])
  assert.match(other.stdout, /^STOP: CR-4 was settled by "keep it small"/)
  assert.doesNotMatch(readFileSync(own.file, 'utf8'), /Settled/)
})

test('a write touches neither code right under a field, nor a line outside the settled rows, and leaves an empty field out', () => {
  // Given an entry whose reason has a code block on the next line, followed by a line that looks like a settled row
  const own = project([entry('D-1', { Why: 'it reads\n```\nlimit < 0\n```' }), '- CR-4: "of no section" — text\n\n## Settled by your standing answers\n\n- CR-4: "keep it small" — left it\n'])

  // When the reason, a new entry with an empty field and the row are written
  const { status, stdout } = written(own, `## D-1\n- **Why:** the design says so\n${entry('D-2', { 'Overturned by': '' })}## Settled by your standing answers\n- CR-4: "keep it small" — left it, again\n`)

  // Then the code and the line stand, the row changed in its place, and there is no empty field
  assert.equal(status, 0, stdout)
  const after = readFileSync(own.file, 'utf8')
  assert.match(after, /the design says so\n```\nlimit < 0\n```/)
  assert.match(after, /"of no section" — text\n/)
  assert.match(after, /"keep it small" — left it, again\n/)
  assert.doesNotMatch(after, /Overturned by/)
})

test('of a published entry and a mistyped one by the same id, the mistyped one is dropped', () => {
  // Given a published decision, and a mistyped heading by its id written beside it since
  const own = project([entry('D-1')])
  own.publish()
  writeFileSync(own.file, readFileSync(own.file, 'utf8') + entry('D-1', { Why: 'typed by hand' }).replace('## D-1:', '## **D-1**:'))

  // When the id is dropped, twice
  const [first, second] = [own.run('drop', 'D-1'), own.run('drop', 'D-1')]

  // Then the mistyped one goes, and the published one stays
  assert.deepEqual([first.status, second.status], [0, 1], first.stdout)
  assert.deepEqual(readDecisions(own.file).map(({ id, fields }) => [id, fields.Why]), [['D-1', 'the lower limit does']])
  assert.doesNotMatch(readFileSync(own.file, 'utf8'), /typed by hand/)
})

test('while the sign-off runs, an answer is taken only as a RULED row quotes it from the issue', () => {
  // Given a decision published in a running sign-off, and a pack whose row rules on it in words the issue states
  const own = project([entry('D-1')])
  logEvent('sign-off-plan', { ends: true }, { by: 'test', cwd: own.dir, session: 's' })
  own.publish()
  const pack = (cell) => `## Resolutions\n\n| id | agent | finding | remedy | resolution | class | step |\n| --- | --- | --- | --- | --- | --- | --- |\n| CR-1 | code-reviewer | negative | refuse it | ${cell} | logic | test |\n`
  writeFiles(own.dir, { 'issue.md': '- **Ruling (2026-12-24):** May it be negative? "No, refuse it | with a message"\n', 'pack.md': pack('RULED: "No, refuse it \\| with a message" — kept — D-1'), 'other.md': pack('RULED: "No, refuse it" — kept'), 'made-up.md': pack('RULED: "Allow it" — lifted — D-1') })
  const answer = (words) => `## D-1\n- **Your answer:** "${words}"\n- **Outcome:** kept\n`
  const with_ = (file) => ['--pack', file, '--issue', 'issue.md']

  // When it is written without the pack, in other words, by a row that names no decision and in words the issue lacks, then as the row has it, and published without the pack and with it
  const refused = [written(own, answer('No, refuse it | with a message')), written(own, answer('No'), ...with_('pack.md')), written(own, answer('No, refuse it'), ...with_('other.md')), written(own, answer('Allow it'), ...with_('made-up.md'))]
  const half = written(own, answer('No'), '--pack', 'pack.md')
  const taken = written(own, answer('No, refuse it | with a message'), ...with_('pack.md'))
  const [without, published] = [own.publish(), own.publish(...with_('pack.md'))]

  // Then only the row's own words are taken, and the refusal says how
  for (const { status, stdout } of [...refused, without]) {
    assert.equal(status, 1, stdout)
    assert.match(stdout, /D-1: .*the sign-off that decided it still runs\..* `RULED: "<their words>" — <what was done> — D-1`, and give write and publish `--pack <pack> --issue <file>`/)
  }
  assert.match(half.stdout, /^STOP: a ruling is read from both/)
  assert.equal(taken.status, 0, taken.stdout)
  assert.match(published.stdout, /^0 of 1 decision wait/)
})

/** Leaves [dir]'s sign-off with web/cart.ts at its limit of four fixes. */
function reachLimit(dir) {
  saveRound(dir, 'code-reviewer', 'code-reviewer', 'HEAD')
  for (const version of ['a', 'b', 'c', 'd', 'e']) saveVersions(dir, { 'web/cart.ts': version })
}

test('a decision may leave a criterion unmet only while a file is at its limit, and names the follow-up issue', () => {
  // Given a feature whose sign-off has no file at its limit
  const own = project([])
  const leaves = (id, fields) => written(own, entry(id, fields))
  const early = leaves('D-1', { Unmet: 'AC-12.1', 'Left to': '#74' })
  reachLimit(own.dir)

  // When a file is at it, and a decision names no issue, no id, then both, and is corrected and answered once the sign-off is over
  const nowhere = leaves('D-1', { Unmet: 'AC-12.1' })
  const misread = leaves('D-1', { Unmet: 'the first one', 'Left to': '#74' })
  const whole = leaves('D-1', { Unmet: 'AC-12.1, AC-12.3', 'Left to': '#74' })
  const published = own.publish()
  endSignOff(own.dir)
  const corrected = written(own, '## D-1\n- **Unmet:** AC-12.3, AC-12.3\n')
  const widened = written(own, '## D-1\n- **Unmet:** AC-12.3, AC-12.4\n')
  const answered = written(own, '## D-1\n- **Your answer:** "fine"\n- **Outcome:** kept\n')
  const late = leaves('D-2', { Unmet: 'AC-12.1', 'Left to': '#74' })

  // Then only the whole one is written, and after that it may leave fewer unmet, never more
  assert.deepEqual([early, nowhere, misread, whole, published, corrected, widened, answered, late].map(({ status }) => status), [1, 1, 1, 0, 0, 0, 1, 0, 1], whole.stdout + corrected.stdout + answered.stdout)
  for (const { stdout } of [early, widened, late]) assert.match(stdout, /no source file is at its limit of 4 fixes in a sign-off running here/)
  assert.match(nowhere.stdout, /D-1: leaves a criterion unmet, and names no follow-up issue/)
  assert.match(misread.stdout, /its Unmet reads "the first one"/)
  assert.deepEqual(unmetIn(readDecisions(own.file)), [{ criterion: 'AC-12.3', id: 'D-1', leftTo: '#74' }])
})

test('a decision the user overturned leaves no criterion unmet', () => {
  // Given two decisions that leave one unmet, one of them overturned
  const file = fileOf(entry('D-1', { Unmet: 'AC-12.1', 'Left to': '#74', 'Your answer': '"fix it"', Outcome: 'overturned' }) + entry('D-2', { Unmet: 'AC-12.2', 'Left to': '#75' }))

  // When what is unmet is read
  const unmet = unmetIn(readDecisions(file))

  // Then only the other's is
  assert.deepEqual(unmet.map(({ criterion }) => criterion), ['AC-12.2'])
})

test('a decision that files a finding on low criteria names them by id, and the issue it is left to', () => {
  // Given one that names both, one with no issue, and one that names a criterion in words
  // When each is checked
  // Then only the last two are faulted
  assert.deepEqual(problemsOf(entry('D-1', { 'Left to': '#74', Low: 'AC-12.3, AC-12.4' })), [])
  assert.match(problemsOf(entry('D-1', { Low: 'AC-12.3' }))[0], /^D-1: files its finding on a low criterion, and names no follow-up issue/)
  assert.match(problemsOf(entry('D-1', { 'Left to': '#74', Low: 'the heading' }))[0], /^D-1: its Low reads "the heading"; it is the ids of the low criteria/)
})
