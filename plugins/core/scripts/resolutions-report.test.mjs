import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openRejections, verdictsIn } from './resolutions-report.mjs'
import { tempDir } from './temp-dir.mjs'

/** A transcript whose agent handed back each of [reports], a minute apart. */
function transcript(...reports) {
  const path = join(tempDir('resolutions-report-'), 'agent.jsonl')
  const line = (message, i) => JSON.stringify({ type: 'assistant', timestamp: `2026-12-24T10:0${i}:00Z`, message: { content: [{ type: 'tool_use', id: `h${i}`, name: 'SubagentHandback', input: { message } }] } })
  writeFileSync(path, `{"type":"user"}\n${reports.map(line).join('\n')}\n`)
  return path
}

/** What a verdict row with [cell] in its id column rejects. */
const rejectedBy = (cell) => verdictsIn(transcript(`| id | verdict | why |\n| --- | --- | --- |\n| ${cell} | REJECTED | see below |\n`)).map(({ id }) => id)

test('a verdict row gives its id and whether it was upheld, whatever is said beside the verdict', () => {
  // Given a report with a plain row, a bold rejection with its gate, an uphold that recalls a rejection, prose that rejects and another table
  const report = '**1 row REJECTED.**\n\n| id | verdict | why |\n| --- | --- | --- |\n| CR-1 | UPHELD | read |\n| **CR-2.a** | **REJECTED** (evidence only), back to code review | no red |\n| `DR-1` | UPHELD (was REJECTED in pass 1) | fixed |\n\n| file | note |\n| --- | --- |\n| a.ts | nothing REJECTED here |\n'

  // When its verdicts are read
  const verdicts = verdictsIn(transcript(report))

  // Then there are three, in the report's order
  assert.deepEqual(verdicts.map(({ id, upheld }) => [id, upheld]), [['CR-1', true], ['CR-2.a', false], ['DR-1', true]])
})

test('a verdict in another form than the two words is read, and only a plain uphold upholds', () => {
  // Given a report whose verdicts are each written another way
  const report = ['NOT UPHELD', 'Rejected', 'REJECT', 'PARTIALLY UPHELD', 'Upheld'].map((verdict, i) => `| CR-${i} | ${verdict} | read |`).join('\n')

  // When its verdicts are read
  const verdicts = verdictsIn(transcript(report))

  // Then all but the last leave their row rejected
  assert.deepEqual(verdicts.map(({ id, upheld }) => [id, upheld]), [['CR-0', false], ['CR-1', false], ['CR-2', false], ['CR-3', false], ['CR-4', true]])
})

test('a row that names several ids gives a verdict on each', () => {
  // Given id cells as the resolutions agent wrote them before its report had one id a row
  const cells = {
    'CR-1, CR-2.b': ['CR-1', 'CR-2.b'],
    'DR-6.a / DR-6.b': ['DR-6.a', 'DR-6.b'],
    'DR-1.a/b': ['DR-1.a', 'DR-1.b'],
    'MT-F5, F6 and F49': ['MT-F5', 'MT-F6', 'MT-F49'],
    'MF7-1..3, MF7-5': ['MF7-1', 'MF7-2', 'MF7-3', 'MF7-5'],
    'MF5-1..MF5-3; 7': ['MF5-1', 'MF5-2', 'MF5-3', 'MF5-7'],
    'MT-F09–F11': ['MT-F09', 'MT-F10', 'MT-F11'],
    'CRF1-1, 1-2, 2-4': ['CRF1-1', 'CRF1-2', 'CRF2-4'],
    'CR-2.a to CR-2.c': ['CR-2.a', 'CR-2.b', 'CR-2.c'],
    'CR8, CA3 (D-5)': ['CR8', 'CA3'],
    'CR-1, R-2': ['CR-1', 'R-2'],
    'acceptance-ledger-2 AC-1, AC-4…AC-5': ['acceptance-ledger-2 AC-1', 'acceptance-ledger-2 AC-4', 'acceptance-ledger-2 AC-5'],
  }

  // When each is read
  // Then every id it names is there, whole
  for (const [cell, ids] of Object.entries(cells)) assert.deepEqual(rejectedBy(cell), ids, cell)
})

test('a pass that handed back twice holds both reports, and one that never did holds none', () => {
  // Given a pass sent on to judge one more row, one with no hand-back, and no file
  const twice = transcript('| CR-1 | REJECTED | no |', '| CR-2 | UPHELD | yes |')

  // When each is read
  // Then the first report's rejection is not lost
  assert.deepEqual(verdictsIn(twice).map(({ id, upheld }) => [id, upheld]), [['CR-1', false], ['CR-2', true]])
  assert.equal(verdictsIn(transcript()), null)
  assert.equal(verdictsIn('/nowhere.jsonl'), undefined)
})

test('a rejection stands until a later verdict upholds its row, split or merged since', () => {
  // Given a rejected row since split, with one part upheld, and a rejected part since merged into its row, which was upheld
  const verdicts = [['CR-2', false], ['DR-1.a', false], ['CR-2.a', true], ['DR-1', true]].map(([id, upheld]) => ({ id, upheld }))

  // When they are held to the pack's rows
  // Then only the part no verdict upheld is open, and nothing is lost
  assert.deepEqual(openRejections(verdicts, [{ id: 'CR-2.a' }, { id: 'CR-2.b' }, { id: 'DR-1' }, { id: 'CR-20' }]), { open: ['CR-2.b'], lost: [] })
})

test('a rejection of a ledger row is answered by a later ledger, and one that matches no row is lost', () => {
  // Given rejections of a replaced ledger row, of one named without its ledger and of a row the pack doesn't have
  const verdicts = ['acceptance-ledger AC-1', 'AC-2', 'CR-9'].map((id) => ({ id, upheld: false }))
  const rows = [{ id: 'acceptance-ledger AC-1', answered: true }, { id: 'acceptance-ledger AC-2', answered: true }, { id: 'acceptance-ledger-2 AC-2' }]

  // When they are held to the pack's rows
  // Then the row still in force is open, and the missing one is named
  assert.deepEqual(openRejections(verdicts, rows), { open: ['acceptance-ledger-2 AC-2'], lost: ['CR-9'] })
})
