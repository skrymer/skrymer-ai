import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { recordRed } from './red-log.mjs'
import { pathWith } from './server-stubs.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ISSUE = `# Cart

**States:** none.

## Acceptance criteria

- [ ] A cart adds two prices.
- [ ] A cart is emptied after a sale
  or a "timeout".
`
const CART = `export const total = (a, b) => a + b
export const emptied = (why) => ['sale', 'timeout'].includes(why)
`
const TESTS = `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptied, total } from './cart.mjs'

test('a cart adds two prices', () => assert.equal(total(1, 2), 3))
test('a sale empties the cart', () => assert.equal(emptied('sale'), true))
test('a timeout empties the cart', () => assert.equal(emptied('timeout'), true))
`
const SUM = ['AC-1', 'A cart adds two prices.', 'MET (test: a cart adds two prices)', { find: 'a + b', replace: 'a - b' }]
const SALE = ['AC-2.a', 'A cart is emptied after a sale', 'MET (test: a sale empties the cart)', { find: "'sale', ", replace: '' }]
const TIMEOUT = ['AC-2.b', 'or a "timeout".', 'MET (test: a timeout empties the cart)', { find: ", 'timeout'", replace: '' }]

/** A list of parts: each of [rows] as `[id, words, answer, mutation]`, its mutation's file the cart unless it names one. */
const list = (...rows) =>
  `## Ledger: #issue\n\n| id | criterion | verdict | evidence |\n|---|---|---|---|\n${rows.map(([id, words, answer = '']) => `| ${id} | ${words} | ${answer} |  |\n`).join('')}\n## Mutations\n\n${rows
    .filter(([, , , mutation]) => mutation)
    .map(([id, , , mutation]) => `\`\`\`json\n${JSON.stringify({ id, file: 'web/cart.mjs', ...mutation })}\n\`\`\`\n`)
    .join('\n')}`

const listAt = (dir, name = 'issue') => join(dir, '.git', 'skrymer-ai', 'parts', `${name}.md`)
const save = (dir, text, name) => writeFiles(dirname(listAt(dir, name)), { [`${name ?? 'issue'}.md`]: text })

/** A project whose issue.md holds [issue], with a cart, its tests and Node's runner. */
const project = (issue = ISSUE) =>
  realpathSync(
    gitProject(
      {
        '.claude/skrymer-ai.config.mjs':
          "export default { stacks: { react: { roots: ['web'], check: [['true']], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{test}'] } }, signOff: { gates: ['code-review'] }, tracker: { kind: 'local' } }\n",
        'issue.md': issue,
      },
      { 'web/cart.mjs': CART, 'web/cart.test.mjs': TESTS }
    )
  )

const prove = (dir, label = 'parts-issue', path = listAt(dir)) => runScript(join(HERE, 'red-proof.mjs'), dir, ['--ledger', path, '--label', label])
const preflight = (dir, ...issues) => runScript(join(HERE, 'preflight.mjs'), dir, ['--sign-off', ...(issues.length ? issues : ['issue.md']).flatMap((issue) => ['--issue', issue])], { SKRYMER_AI_JSCPD: 'true', CI: '' })
/** What preflight says of the parts: its stops, or its warnings. */
const said = ({ stdout }) => stdout.split('\n').filter((line) => /^(- core, parts: |warning: .*(part|quotes))/.test(line))

/** A project whose list of [rows] is saved and proved. */
function proved(rows = [SUM, SALE, TIMEOUT], issue) {
  const dir = project(issue)
  save(dir, list(...rows))
  const { status, stdout } = prove(dir)
  assert.equal(status, 0, stdout)
  return dir
}

test('a sign-off is ready when each part has a test proved to fail without it', () => {
  // Given an issue whose three parts are listed, tested and proved
  const dir = proved()

  // When the preflight runs
  const run = preflight(dir)

  // Then it is ready and says nothing of the parts
  assert.deepEqual([run.status, said(run)], [0, []], run.out)
})

test('an issue with criteria and no list stops the sign-off, saying where the list goes and how to make it', () => {
  // Given a small change that delivers an issue nobody listed the parts of
  const dir = project()

  // When the preflight runs
  const run = preflight(dir)

  // Then it stops, naming the issue, the file and the skill
  assert.equal(run.status, 1, run.out)
  assert.equal(said(run).length, 1)
  assert.match(said(run)[0], /the issue "issue\.md" has no list of its criteria's parts/)
  assert.ok(said(run)[0].includes(listAt(dir)))
  assert.match(said(run)[0], /core:tdd/)
})

test('every problem of a list is named in one run, each with its issue and row', () => {
  // Given a proved list, then one that lacks a criterion's row, an answer, a proof and the criterion's own words
  const dir = proved()
  save(dir, list(['AC-2.a', 'A cart is emptied after a refund', 'MET (test: a sale empties the cart)', SALE[3]], ['AC-2.b', 'or a "timeout".'], ['AC-2.c', 'after a sale', 'MET (test: a sale empties the cart)', { find: "'sale'", replace: "'sold'" }], ['AC-3', 'A cart', 'MET (probe: 3)']))

  // When the preflight runs
  const run = preflight(dir)

  // Then each is a line of its own
  assert.equal(run.status, 1, run.out)
  const lines = said(run).map((line) => line.replace('- core, parts: the issue "issue.md", ', ''))
  assert.equal(lines.length, 5, run.out)
  assert.match(lines[0], /^criterion 1: no row/)
  assert.match(lines[1], /^AC-2\.a: .*"A cart is emptied after a refund".*isn't in criterion 2/)
  assert.match(lines[2], /^AC-2\.b: .*no answer/)
  assert.match(lines[3], /^AC-2\.c: .*no red/)
  assert.match(lines[4], /^AC-3: .*no criterion 3/)
})

test('an answer in none of the three forms is no answer', () => {
  // Given a proved list whose second row says it is missing, then only that it is met
  const dir = proved()
  for (const answer of ['MISSING', 'MET', 'to do']) {
    save(dir, list(SUM, ['AC-2.a', SALE[1], answer], TIMEOUT))

    // When the preflight runs
    const run = preflight(dir)

    // Then that row stops it
    assert.equal(run.status, 1, answer)
    assert.ok(said(run).some((line) => /AC-2\.a/.test(line)), run.out)
  }
})

test('quotation marks, emphasis, backticks, escaped pipes and line breaks are no difference; an empty quote is', () => {
  // Given a criterion with each of them, quoted without, and a list that quotes nothing
  const issue = '## Acceptance criteria\n\n- [ ] The **cart** shows `a|b`, _twice_,\n  as “total” or \'sum\'.\n'
  const [plain, empty] = ['The cart shows a\\|b, twice, as total or "sum".', ''].map((words) => {
    const dir = project(issue)
    save(dir, list(['AC-1', words, 'MET (probe: a)']))
    return preflight(dir)
  })

  // When the preflight runs for each
  // Then only the one with no words stops
  assert.equal(plain.status, 0, plain.out)
  assert.equal(empty.status, 1, empty.out)
})

test('a red counts only when the recorder wrote it, for that test and that mutation', () => {
  // Given a proved list
  const dir = proved()
  const red = join(dir, '.git', 'skrymer-ai', 'red', 'parts-issue-AC-1.log')

  // When a row names another test, another replacement, or its log was edited by hand
  const stops = (row) => {
    save(dir, list(row, SALE, TIMEOUT))
    return said(preflight(dir))
  }
  const [same, otherTest, otherText] = [SUM, ['AC-1', SUM[1], 'MET (test: a sale empties the cart)', SUM[3]], ['AC-1', SUM[1], SUM[2], { find: 'a + b', replace: 'a' }]].map(stops)
  writeFileSync(red, readFileSync(red, 'utf8').replace('git status:', 'git status, by hand:'))
  const byHand = stops(SUM)

  // Then each has no red, and names the command that records one
  assert.deepEqual(same, [])
  for (const lines of [otherTest, otherText, byHand]) {
    assert.equal(lines.length, 1)
    assert.match(lines[0], /AC-1: no red.*red-proof\.mjs --ledger \S+issue\.md --label parts-issue/)
  }
})

test('a red is of the test its log ends with, not of one its output names', () => {
  // Given a recorded red of one test whose output held the line that ends another's
  const dir = proved()
  const reds = join(dir, '.git', 'skrymer-ai', 'red')
  const log = join(reds, 'printed.log')
  writeFileSync(log, readFileSync(join(reds, 'parts-issue-AC-1.log'), 'utf8').replace('\nexit: 1\n', '\nred: a sale empties the cart\nexit: 1\n'))
  recordRed(log)
  save(dir, list(['AC-1', SUM[1], 'MET (test: a sale empties the cart)', SUM[3]], SALE, TIMEOUT))

  // When the preflight runs for a row that names the other test
  const run = preflight(dir)

  // Then that row has no red
  assert.equal(run.status, 1, run.out)
  assert.match(run.stdout, /AC-1: no red/)
})

test('a test row with no mutation, and a list whose mutation won’t read, stop the sign-off', () => {
  // Given a list whose first row has no mutation, and a block that isn't JSON
  const dir = proved()
  save(dir, `${list(SUM.slice(0, 3), SALE, TIMEOUT)}\n\`\`\`json\n{ "id": \n\`\`\`\n`)

  // When the preflight runs
  const run = preflight(dir)

  // Then both are named
  assert.equal(run.status, 1, run.out)
  assert.match(run.stdout, /AC-1: .*names no mutation/)
  assert.match(run.stdout, /Mutations block is not JSON/)
})

test('text a mutation finds that is no longer there exactly once has to be proved again; no other change does', () => {
  // Given a proved list, then a commit and changes to other lines, the test and the row's file
  const dir = proved()
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'cart')
  appendFileSync(join(dir, 'web', 'cart.mjs'), 'export const empty = []\n')
  appendFileSync(join(dir, 'web', 'cart.test.mjs'), '// more\n')
  const other = preflight(dir)

  // When the text is there twice, then not at all, then its file is gone
  const [twice, gone, noFile] = [`${CART}// a + b\n`, CART.replace('a + b', 'b + a'), null].map((text) => {
    writeFiles(dir, { 'web/cart.mjs': text })
    return said(preflight(dir)).filter((line) => /AC-1:/.test(line))
  })

  // Then only those stop, each saying to prove the row again
  assert.equal(other.status, 0, other.out)
  for (const [lines, times] of [[twice, 2], [gone, 0], [noFile, 0]]) {
    assert.equal(lines.length, 1)
    assert.match(lines[0], new RegExp(`"a \\+ b" is in web/cart\\.mjs ${times} times.*prove`))
  }
})

test('two rows with one mutation stop the sign-off, naming both', () => {
  // Given a list whose two rows undo the same text, each with a red
  const dir = proved([SUM, SALE, ['AC-2.b', TIMEOUT[1], SALE[2], { ...SALE[3], file: './web/cart.mjs' }]])

  // When the preflight runs
  const run = preflight(dir)

  // Then it names both rows
  assert.equal(run.status, 1, run.out)
  assert.equal(said(run).length, 1, run.out)
  assert.match(said(run)[0], /AC-2\.b: .*same mutation as AC-2\.a/)
})

test('words no row quotes, and a row with a probe or nothing to pin it, are warned of and stop nothing', () => {
  // Given a list with a probe, an unpinned row, and half a criterion left out
  const dir = project()
  save(dir, list(['AC-1', SUM[1], 'MET (probe: 1 and 2)'], ['AC-2', 'A cart is emptied after a sale', 'MET (unpinned: web/cart.mjs:2)']))

  // When the preflight runs
  const run = preflight(dir)

  // Then it is ready, with a warning for each
  assert.equal(run.status, 0, run.out)
  assert.equal(said(run).length, 3, run.out)
  assert.match(run.stdout, /warning: the issue "issue\.md", AC-1: .*probe: 1 and 2/)
  assert.match(run.stdout, /warning: the issue "issue\.md", AC-2: .*unpinned: web\/cart\.mjs:2/)
  assert.match(run.stdout, /warning: the issue "issue\.md", criterion 2: no row quotes "or a timeout\."/)
})

test('a word that only joins two parts is not warned of', () => {
  // Given a list that leaves out no word but "or"
  const dir = proved([SUM, SALE, ['AC-2.b', 'a "timeout"', TIMEOUT[2], TIMEOUT[3]]])

  // When the preflight runs
  const run = preflight(dir)

  // Then nothing is said
  assert.deepEqual([run.status, said(run)], [0, []], run.out)
})

test('an issue with no checklist and a sign-off with no issue ask for no list; one that can’t be read is warned of', () => {
  // Given a project whose issue has no checklist
  const dir = project('# Cart\n\n**States:** none.\n\nIt adds.\n')

  // When the preflight runs for it, for no issue, and for one that isn't there
  const [none, noIssue, unread] = [preflight(dir), runScript(join(HERE, 'preflight.mjs'), dir, ['--sign-off'], { SKRYMER_AI_JSCPD: 'true', CI: '' }), preflight(dir, 'gone.md')]

  // Then none stops, and only the last is warned of
  assert.deepEqual([none.status, noIssue.status, unread.status], [0, 0, 0], none.out + noIssue.out + unread.out)
  assert.deepEqual([said(none), said(noIssue)], [[], []])
  assert.match(unread.stdout, /warning: the issue "gone\.md" could not be read, so the parts of its criteria were not checked/)
})

test('each issue a sign-off names is checked against a list of its own, named by its path', () => {
  // Given two issues, one in a folder, and a list for the first alone
  const dir = proved()
  writeFiles(dir, { 'docs/issues/7 refund.md': ISSUE })

  // When the preflight runs for both
  const run = preflight(dir, 'issue.md', './docs/issues/7 refund.md')

  // Then only the second lacks one, at a name made from its path
  assert.equal(run.status, 1, run.out)
  assert.equal(said(run).length, 1, run.out)
  assert.ok(said(run)[0].includes(listAt(dir, 'docs-issues-7-refund')), run.out)
})

/** The preflight for issue 12 on GitHub, whose body is [body] and whose one comment is [comment], by the repo's owner unless it says its `association`, with a list of [rows] when there are any. */
function onGitHub(body, comment, ...rows) {
  const { text, association } = typeof comment === 'string' ? { text: comment, association: 'OWNER' } : comment
  const dir = realpathSync(gitProject({ '.claude/skrymer-ai.config.mjs': "export default { signOff: { gates: ['code-review'] } }\n" }, { 'a.md': 'a\n' }))
  if (rows.length) save(dir, list(...rows), '12')
  const path = pathWith(['gh'], { isolated: true })
  writeFiles(path, { 'body.txt': `${body}\n`, 'both.txt': `${body}\n\n${text}\n`, 'comments.json': JSON.stringify([{ authorAssociation: association, body: text }]) })
  writeFileSync(join(path, 'gh'), `#!/bin/sh\ncase "$*" in\n  *"--json body --jq .body") /bin/cat "${path}/body.txt" ;;\n  *"--json body,comments"*) /bin/cat "${path}/both.txt" ;;\n  *"--json comments "*) /bin/cat "${path}/comments.json" ;;\nesac\n`)
  chmodSync(join(path, 'gh'), 0o755)
  return runScript(join(HERE, 'preflight.mjs'), dir, ['--sign-off', '--issue', '12'], { PATH: path, CI: '' })
}

test('a GitHub issue’s criteria are read from its body, never from a comment', () => {
  // Given an issue on GitHub whose body has one criterion and whose comment has another
  // When the preflight runs with a list of the body's alone
  const run = onGitHub('- [ ] It adds', '- [ ] It refunds', ['AC-1', 'It adds', 'MET (probe: 1)'])

  // Then the comment's asks for no row, and nothing is said of it
  assert.equal(run.status, 0, run.out)
  assert.match(run.stdout, /warning: issue #12, AC-1: /)
  assert.doesNotMatch(run.stdout, /comment/)
})

test('criteria only in a comment by someone who can write to the repo stop the sign-off, under a heading or a label', () => {
  // Given an issue whose comment alone has criteria under a heading, one under the brief's label, and one whose body's section has none
  const heading = '## Agent Brief\n\n## Acceptance criteria\n\n- [ ] It adds'
  const label = { association: 'COLLABORATOR', text: '## Agent Brief\n\n**Acceptance criteria:**\n- [ ] It adds\n\n**States:** none' }

  // When the preflight runs for each
  const runs = [['It adds.', heading], ['It adds.', label], ['## Acceptance criteria\n\nSee below.', heading]].map((texts) => onGitHub(...texts))

  // Then each stops, and says where the criteria have to be
  for (const run of runs) {
    assert.equal(run.status, 1, run.out)
    assert.match(run.out, /issue #12 has its acceptance criteria in a comment, where nothing reads them\. Move them to the issue's body/)
  }
})

test('criteria in a stranger’s comment only give a warning, and a checklist nobody calls criteria is not mentioned', () => {
  // Given a stranger's comment with criteria, the owner's comment with a plain task list, one whose task list comes after the criteria's own part, one that quotes a template in a code block, and one with no list
  const stranger = { association: 'NONE', text: '## Acceptance criteria\n\n- [ ] It pays me' }
  const tasks = '- [ ] Tell support'
  const quoted = 'Write it as:\n\n```markdown\n## Acceptance criteria\n\n- [ ] It adds\n```'
  const later = '**Acceptance criteria:** in the body.\n\n**To do:**\n- [ ] Tell support'

  // When the preflight runs for each
  const [warned, ...silent] = [stranger, tasks, later, quoted, 'Thanks.'].map((comment) => onGitHub('It adds.', comment))

  // Then none stops, and only the first is warned of
  for (const run of [warned, ...silent]) assert.equal(run.status, 0, run.out)
  assert.match(warned.stdout, /warning: issue #12 has acceptance criteria in a comment by someone who can't write to the repo/)
  for (const run of silent) assert.doesNotMatch(run.stdout, /in a comment/)
})

test('proving a list again runs no test for a row already proved, and runs one that changed', () => {
  // Given a proved list
  const dir = proved()
  const recorded = () => readFileSync(join(dir, '.git', 'skrymer-ai', 'red', 'recorded.sha256'), 'utf8').trim().split('\n').length
  const before = recorded()

  // When it is proved again as it stands, then with one row's mutation changed
  const again = prove(dir)
  const unchanged = recorded()
  save(dir, list(['AC-1', SUM[1], SUM[2], { find: 'a + b', replace: 'a' }], SALE, TIMEOUT))
  const changed = prove(dir)

  // Then only the changed row records a red, and every row is printed with its own
  assert.deepEqual([before, unchanged, recorded()], [3, 3, 4])
  assert.deepEqual([again.status, changed.status], [0, 0], again.out + changed.out)
  assert.equal(again.stdout.match(/: MET: .* — red \S+\.log$/gm)?.length, 3, again.stdout)
})

test('a row proved before is proved again when its text is no longer there exactly once', () => {
  // Given a proved list whose first row's text is then in the file twice
  const dir = proved()
  writeFiles(dir, { 'web/cart.mjs': `${CART}// a + b\n` })

  // When it is proved again
  const { status, stdout } = prove(dir)

  // Then the row fails, and the run says the list is what to correct
  assert.equal(status, 1)
  assert.match(stdout, /^AC-1: LEDGER: "a \+ b" is in web\/cart\.mjs 2 times/m)
  assert.match(stdout, /correct .*in the list/i)
  assert.doesNotMatch(stdout, /re-run the ledger/)
})

test('the acceptance ledger’s own rows are run though the list proved the same', () => {
  // Given a proved list, and a ledger's saved report with the same row
  const dir = proved()
  mkdirSync(join(dir, '.sign-off'))
  const report = join(dir, '.sign-off', 'ledger.md')
  writeFileSync(report, list(SUM))

  // When the ledger is proved
  const { status, stdout } = prove(dir, 'acceptance-ledger', report)

  // Then its red is a run of its own
  assert.equal(status, 0, stdout)
  assert.match(stdout, /red \S+acceptance-ledger-AC-1\.log/)
})

test('a part of a low criterion may go untested once another part of it has a proved test, and any other criterion’s is still warned of', () => {
  // Given a list whose second criterion has one part tested and one not, that criterion low, unmarked, and low with neither tested
  const marked = ISSUE.replace('A cart is emptied', '[low] A cart is emptied')
  const untested = (row) => [row[0], row[1], 'MET (unpinned: web/cart.mjs:2)']
  const [low, normal] = [marked, ISSUE].map((issue) => preflight(proved([SUM, SALE, untested(TIMEOUT)], issue)))
  const none = preflight(proved([SUM, untested(SALE), untested(TIMEOUT)], marked))
  const open = project(marked)
  save(open, list(SUM, SALE, TIMEOUT.slice(0, 2)))

  // When the preflight runs for each, and for a low one with a part nobody answered
  const unanswered = preflight(open)

  // Then the low one with a test is silent, the others are warned of and ready, and an empty answer stops it
  for (const run of [low, normal, none]) assert.equal(run.status, 0, run.out)
  assert.deepEqual(said(low), [])
  assert.match(said(normal).join(), /AC-2\.b: no test pins this part \(unpinned: web\/cart\.mjs:2\)/)
  assert.equal(said(none).length, 2)
  for (const [i, id] of ['AC-2\\.a', 'AC-2\\.b'].entries()) assert.match(said(none)[i], new RegExp(`${id}: no test pins this part \\(unpinned: web/cart\\.mjs:2\\)`))
  assert.equal(unanswered.status, 1)
  assert.match(said(unanswered).join(), /AC-2\.b: it has no answer/)
})

test('the one test a low criterion has is proved as any other is, with its mutation and its recorded red', () => {
  // Given a low criterion with one tested part, whose test has no mutation, and one never proved
  const marked = ISSUE.replace('A cart is emptied', '[low] A cart is emptied')
  const untested = [TIMEOUT[0], TIMEOUT[1], 'MET (unpinned: web/cart.mjs:2)']
  const [bare, unproved] = [project(marked), project(marked)]
  save(bare, list(SUM, SALE.slice(0, 3), untested))
  save(unproved, list(SUM, SALE, untested))

  // When the preflight runs for each
  const [noMutation, noRed] = [bare, unproved].map((dir) => preflight(dir))

  // Then both stop on that part
  assert.deepEqual([noMutation.status, noRed.status], [1, 1])
  assert.match(said(noMutation).join('\n'), /AC-2\.a: it names no mutation/)
  assert.match(said(noRed).join('\n'), /AC-2\.a: no red is recorded for "a sale empties the cart"/)
})
