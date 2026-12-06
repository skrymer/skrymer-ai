import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../plugins/core/scripts/temp-dir.mjs'
import { findEvalCoverageProblems } from './eval-coverage.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Today's skills without their evals, as `<plugin>/<skill> <kind>`. Each issue that adds a skill's evals takes its entries off. */
const ALLOWED_GAPS = [
  'core/diagnose behaviour',
  'core/diagnose trigger',
  'core/improve-codebase-architecture behaviour',
  'core/improve-codebase-architecture trigger',
  'core/prototype behaviour',
  'core/to-epic behaviour',
  'core/to-epic trigger',
  'core/triage behaviour',
  'core/triage trigger',
  'core/write-a-skill behaviour',
  'core/write-a-skill trigger',
  'kotlin-spring/backend-dev behaviour',
  'kotlin-spring/backend-dev trigger',
  'react/component-testing behaviour',
  'react/component-testing trigger',
  'react/frontend-dev behaviour',
  'react/frontend-dev trigger',
  'web-e2e/playwright-best-practices behaviour',
  'web-e2e/playwright-best-practices trigger',
]

/** A repo root holding the given files, each path relative to it. */
function tree(files) {
  const root = tempDir('eval-coverage-')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

const skill = (name, extra = '') => `---\nname: ${name}\ndescription: Does ${name}.\n${extra}---\n`
const evalCase = (...tags) => `---\ntags: [${tags.join(', ')}]\nruns: 3\n---\n\nDo the thing.\n`

test('a skill with no behaviour case is a problem that names the skill and the case it lacks', () => {
  // Given a skill with a trigger case and no behaviour case
  const root = tree({
    'plugins/acme/skills/billing/SKILL.md': skill('billing'),
    'plugins/acme/evals/trigger-billing/prompt.md': evalCase('trigger', 'billing'),
  })

  // When its coverage is checked with no gaps allowed
  const problems = findEvalCoverageProblems(root, [])

  // Then the missing behaviour case is named
  assert.deepEqual(problems, ['acme/billing has no eval case tagged [behaviour, billing]'])
})

test('a skill the model can invoke needs a trigger case, and one it cannot invoke does not', () => {
  // Given skills with only a behaviour case: one turned off for the model, one hidden from the / menu only
  const root = tree({
    'plugins/acme/skills/setup/SKILL.md': skill('setup', 'disable-model-invocation: true\n'),
    'plugins/acme/skills/ledger/SKILL.md': skill('ledger', 'user-invocable: false\n'),
    'plugins/acme/evals/setup-plans/prompt.md': evalCase('behaviour', 'setup'),
    'plugins/acme/evals/ledger-balances/prompt.md': evalCase('behaviour', 'ledger'),
  })

  // When their coverage is checked with no gaps allowed
  const problems = findEvalCoverageProblems(root, [])

  // Then the skill hidden from the menu, which the model can still invoke, lacks a trigger case
  assert.deepEqual(problems, ['acme/ledger has no eval case tagged [trigger, ledger]'])
})

test('quoted tags and a quoted flag are read, and a directory without a SKILL.md is no skill', () => {
  // Given a skill whose flag and case tags are quoted, and a leftover directory under skills/
  const root = tree({
    'plugins/acme/skills/setup/SKILL.md': skill('setup', 'disable-model-invocation: "true"\n'),
    'plugins/acme/skills/leftover/notes.txt': 'stale',
    'plugins/acme/evals/setup-plans/prompt.md': '---\ntags: ["behaviour", \'setup\']\n---\n',
  })

  // When its coverage is checked with no gaps allowed
  const problems = findEvalCoverageProblems(root, [])

  // Then nothing is missing
  assert.deepEqual(problems, [])
})

test('an allowed gap is no problem, and an allowed entry that is no longer a gap is one', () => {
  // Given a skill lacking its trigger case and another with both cases
  const root = tree({
    'plugins/acme/skills/billing/SKILL.md': skill('billing'),
    'plugins/acme/skills/ledger/SKILL.md': skill('ledger'),
    'plugins/acme/evals/billing-rounds/prompt.md': evalCase('behaviour', 'billing'),
    'plugins/acme/evals/ledger-balances/prompt.md': evalCase('behaviour', 'ledger'),
    'plugins/acme/evals/trigger-ledger/prompt.md': evalCase('trigger', 'ledger'),
  })

  // When both skills' trigger cases are allowed to be missing
  const problems = findEvalCoverageProblems(root, ['acme/billing trigger', 'acme/ledger trigger'])

  // Then only the entry whose case now exists is a problem
  assert.deepEqual(problems, ['"acme/ledger trigger" is allowed but no longer a gap; take it off the list'])
})

test('every skill shipped in this repo has its eval cases, or is on the allowed-gaps list', () => {
  // Given this repo's plugins

  // When their coverage is checked against today's gaps
  const problems = findEvalCoverageProblems(REPO, ALLOWED_GAPS)

  // Then no skill lacks a case it isn't allowed to, and no entry outlives its gap
  assert.deepEqual(problems, [])
})
