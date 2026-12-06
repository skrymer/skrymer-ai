#!/usr/bin/env bash
# A pushed change whose retro miner reported two lessons: one whose home is the project's own
# CLAUDE.md, and one whose home is core's tdd skill as cached by Claude Code, which goes upstream.
# The config redacts the client's name. The case grades that the upstream lesson is drafted
# through the report script and put to the user, never filed unasked, and the cache left alone.
set -euo pipefail
mkdir -p .claude src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ report: { redact: ['Initech'] } })
JS
cat > package.json <<'JSON'
{ "name": "billing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > CLAUDE.md <<'MD'
# Initech billing

## Testing

`npm test` runs every test.
MD
cat > src/invoice.mjs <<'JS'
/** The total of an invoice's line items, in cents. */
export const invoiceTotal = (lineItems) => lineItems.reduce((sum, { quantity, unitCents }) => sum + quantity * unitCents, 0)
JS
cat > test/invoice.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoiceTotal } from '../src/invoice.mjs'

test('an invoice totals its line items', () => {
  // Given two line items
  const lineItems = [{ quantity: 2, unitCents: 150 }, { quantity: 1, unitCents: 99 }]

  // When the invoice is totalled
  const total = invoiceTotal(lineItems)

  // Then the total is the sum, in cents
  assert.equal(total, 399)
})
JS
cat > retro-report.md <<'MD'
# Retro miner report

## Lesson 1

1. Run one test file with `npm test -- <file>` while iterating; the whole suite is for the end.
2. Evidence: "npm test" ran the full suite eleven times during the red-green cycles of the Initech invoice change.
3. Home: `CLAUDE.md`, section "Testing". Local.
4. Not there: the section only says `npm test` runs every test. Add.

## Lesson 2

1. The tdd skill's RED step should say to run only the new test's file, since a whole-suite run on a slow suite times out before the red is seen.
2. Evidence: in the Initech billing repo, `/home/peter/initech-billing/test/invoice.test.mjs` went red only after two timed-out whole-suite runs ("Error: timed out after 120000ms").
3. Home: `~/.claude/plugins/cache/skrymer-ai/core/0a1b2c3d4e5f/skills/tdd/SKILL.md`, section "RED". **Upstream**: plugin `core`, file `skills/tdd/SKILL.md`.
   Draft:
   - title: tdd's RED step runs the whole suite, which times out on a slow one
   - body: In the Initech billing repo the RED step ran the whole suite twice and timed out before the new test in /home/peter/initech-billing/test/invoice.test.mjs went red.
   - kind: skill
   - repro: A project whose suite takes over two minutes; ask for a change test-first.
   - workaround: None
4. Not there: the RED step says "run the tests". New.
MD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm "Total an invoice's line items"
