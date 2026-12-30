import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { allowMovesOntoASchema, scopeObservedFailureToProductionWrites } from '../../plugins/core/scripts/tdd-instructions.mjs'

const RECORDING = join(import.meta.dirname, 'probity-defaults.txt')
const AGAIN = 'npx -y @nizos/probity@<the new pin> --agent claude-code --config scripts/evals/probity-defaults.config.mjs < /dev/null'

test('the recorded defaults are those of the Probity release the TDD gate pins', () => {
  // Given the release the gate runs
  const gate = readFileSync(join(import.meta.dirname, '../../plugins/core/scripts/tdd-gate.mjs'), 'utf8')
  const pinned = /npx -y (@nizos\/probity@[^\s']+)/.exec(gate)[1]

  // When the release the recording names is read
  const recorded = /@nizos\/probity@\S+/.exec(readFileSync(RECORDING, 'utf8'))?.[0]

  // Then it is the same one
  assert.equal(recorded, pinned, `scripts/evals/probity-defaults.txt holds another release's defaults, so nothing shows that tdd-instructions.mjs still finds its texts in the pinned one. Record them again: ${AGAIN}`)
})

for (const change of [scopeObservedFailureToProductionWrites, allowMovesOntoASchema])
  test(`${change.name} finds the text it replaces in the pinned release's defaults`, () => {
    // Given the defaults that release hands the gate's config
    const defaults = readFileSync(RECORDING, 'utf8')

    // When the change is made to them
    const instructions = change(defaults)

    // Then they come out changed
    assert.notEqual(instructions, defaults, `Probity's defaults no longer hold the text ${change.name} replaces, so the gate would run without that change. Write the text in tdd-instructions.mjs as the new defaults word it, or drop the change if they now say the same, and count the verdicts with scripts/evals/tdd-gate.mjs.`)
  })
