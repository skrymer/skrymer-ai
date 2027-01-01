import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, gitProject, runScript, writeFiles } from './git-fixture.mjs'
import { savePlan, saveRound } from './sign-off-state.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'low-survivors.mjs')
const CODE = ['one', 'two', 'three', 'four', 'five', 'six'].map((name) => `export const ${name} = 1\n`).join('')
const LOW = '- [ ] A row is added once\n- [ ] [low] The heading is blue and bold\n- [ ] [low] It wobbles\n'

/**
 * A project of issue 12 with [issue]'s criteria, whose ledger judged [rows], each `[id, words, verdict, evidence]`, with the
 * [mutations], and whose sweep left a survivor on each of [lines] of web/heading.ts, in the folder [at] of the repo.
 */
function swept({ issue = LOW, rows, mutations = [], lines = [1, 2, 3, 4, 5, 6], at = '' }) {
  const top = gitProject({ 'README.md': 'x\n' }, { [join(at, 'web/heading.ts')]: CODE })
  git(top, 'switch', '-qc', '12-heading')
  git(top, 'add', '-A')
  git(top, 'commit', '-qm', 'Head')
  const dir = join(top, at)
  savePlan(dir, { gates: [], diagrams: false })
  saveRound(dir, 'acceptance-ledger', 'acceptance-ledger', 'HEAD')
  const report = `| id | criterion | verdict | evidence |\n|---|---|---|---|\n${rows.map((cells) => `| ${cells.join(' | ')} |\n`).join('')}\n## Mutations\n\n${mutations.map((each) => `\`\`\`json\n${JSON.stringify(each)}\n\`\`\`\n`).join('')}`
  writeFiles(top, { '.git/ledger.md': report, '.git/issue.md': issue, '.git/react-web.survivors.tsv': lines.map((line) => `web/heading.ts:${line}\tNumber → ${line}\tSurvived\n`).join(''), '.git/react-web.mutated.json': JSON.stringify(lines.map((line) => `text ${line}`)) })
  const sorted = () => runScript(SCRIPT, dir, [join(top, '.git/react-web.survivors.tsv'), '--ledger', join(top, '.git/ledger.md'), '--label', 'acceptance-ledger', '--issue', join(top, '.git/issue.md')])
  const left = () => readFileSync(join(top, '.git/react-web.survivors.tsv'), 'utf8').split('\n').filter(Boolean).map((line) => Number(/:(\d+)\t/.exec(line)[1]))
  const texts = () => JSON.parse(readFileSync(join(top, '.git/react-web.mutated.json'), 'utf8'))
  return { top, dir, sorted, left, texts }
}
const UNTESTED = ['AC-2.b', 'and bold', 'MET (unpinned: web/heading.ts:2)', 'web/heading.ts:2, silent']
const TESTED = ['AC-2.a', 'The heading is blue', 'MET (test: it is blue)', 'web/heading.ts:1']

test('a survivor on the line an untested behaviour of a low criterion names is listed for the follow-up issue, and every other goes to triage', () => {
  // Given a ledger with an untested behaviour of a low criterion on line 2, and one of a normal criterion on line 4
  const run = swept({ rows: [['AC-1', 'A row is added once', 'MET (unpinned: web/heading.ts:4)', 'web/heading.ts:4'], TESTED, UNTESTED] })

  // When the survivors are sorted, twice
  const first = run.sorted()
  const again = run.sorted()

  // Then only line 2's is out, with its mutated text, and it is still listed the second time
  assert.equal(first.status, 0, first.out)
  assert.deepEqual(run.left(), [1, 3, 4, 5, 6])
  assert.deepEqual(run.texts(), ['text 1', 'text 3', 'text 4', 'text 5', 'text 6'])
  assert.match(first.stdout, /^left out of triage, for the follow-up issue:\n- web\/heading\.ts:2, Number → 2, Survived: AC-12\.2 has no test for "and bold"\nto triage: 5\n$/)
  assert.equal(again.stdout, first.stdout)
})

test('a line another criterion uses is triaged, by a citation, a mutation or the ledger’s own word', () => {
  // Given an untested low behaviour whose line a normal criterion's row cites, alone or in a range, mutates, or is named to use
  const cases = [
    { rows: [['AC-1', 'A row is added once', 'MET (test: once)', 'web/heading.ts:2'], UNTESTED] },
    { rows: [['AC-1', 'A row is added once', 'MET (test: once)', 'see heading.ts:1-3'], UNTESTED] },
    { rows: [['AC-1', 'A row is added once', 'MET (test: once)', 'once'], UNTESTED], mutations: [{ id: 'AC-1', file: 'web/heading.ts', find: 'two = 1', replace: 'two = 2' }] },
    { rows: [['AC-1', 'A row is added once', 'MET (test: once)', 'once'], [...UNTESTED.slice(0, 3), 'silent; AC-1 uses the line too']] },
  ]
  for (const given of cases) {
    const run = swept(given)

    // When the survivors are sorted
    const { status, out } = run.sorted()

    // Then all of them go to triage
    assert.equal(status, 0, out)
    assert.deepEqual(run.left(), [1, 2, 3, 4, 5, 6], out)
  }
  // And another low criterion's use of it changes nothing
  const low = swept({ rows: [UNTESTED, ['AC-3', 'It wobbles', 'MET (unpinned: web/heading.ts:2)', 'AC-2 uses it']] })
  low.sorted()
  assert.deepEqual(low.left(), [1, 3, 4, 5, 6])
})

test('the line is followed through the changes since the ledger judged it, and one changed since is triaged', () => {
  // Given an untested low behaviour on line 2, and a line added above it, or the line itself changed
  const [moved, changed] = [0, 1].map(() => swept({ rows: [UNTESTED] }))
  writeFileSync(join(moved.top, 'web/heading.ts'), `// top\n${CODE}`)
  writeFileSync(join(changed.top, 'web/heading.ts'), CODE.replace('two = 1', 'two = 3'))

  // When the survivors of each are sorted
  for (const run of [moved, changed]) assert.equal(run.sorted().status, 0)

  // Then the first loses the one on line 3, where it is now, and the second none
  assert.deepEqual([moved.left(), changed.left()], [[1, 2, 4, 5, 6], [1, 2, 3, 4, 5, 6]])
})

test('with no low criterion the sweep’s files are left as they are, and a project in a folder of its repo names its own', () => {
  // Given a row of a criterion with no mark, and a low one in a folder of the repo, its ledger naming files from the repo's top
  const none = swept({ issue: LOW.replaceAll('[low] ', ''), rows: [UNTESTED] })
  const folder = swept({ at: 'apps/shop', rows: [['AC-2.b', 'and bold', 'MET (unpinned: apps/shop/web/heading.ts:2)', 'silent']] })

  // When each is sorted
  const said = none.sorted()
  folder.sorted()

  // Then only the second leaves one out
  assert.equal(said.stdout, 'to triage: 6\n')
  assert.deepEqual(none.left(), [1, 2, 3, 4, 5, 6])
  assert.deepEqual(folder.left(), [1, 3, 4, 5, 6])
})

test('a ledger this sign-off never briefed, or a file that isn’t there, stops it', () => {
  // Given a sweep, and a label no ledger had
  const run = swept({ rows: [UNTESTED] })
  const at = (name) => join(run.top, '.git', name)

  // When it is run with each
  const [label, file] = [
    ['react-web.survivors.tsv', 'acceptance-ledger-9'],
    ['no.survivors.tsv', 'acceptance-ledger'],
  ].map(([name, ledger]) => runScript(SCRIPT, run.dir, [at(name), '--ledger', at('ledger.md'), '--label', ledger, '--issue', at('issue.md')]))

  // Then it says which, and changes nothing
  assert.match(label.out, /STOP: no acceptance ledger was briefed as acceptance-ledger-9 in this sign-off/)
  assert.match(file.out, /STOP: no file at .*no\.survivors\.tsv/)
  assert.deepEqual(run.left(), [1, 2, 3, 4, 5, 6])
})
