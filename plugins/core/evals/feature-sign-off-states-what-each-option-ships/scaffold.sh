#!/usr/bin/env bash
# A sign-off of Hooli's basket total, whose code reviewer calls a guard for an empty basket dead code that the issue
# never asked for. The pack's row says no more than that. The default branch totals an empty basket to 0 with a loop that
# needs no guard, and the branch's reduce throws without one, as the reviewer's own report hints. The case grades that the question quotes the reviewer and says that removing it ships that regression.
set -euo pipefail
mkdir -p .claude src test docs/issues .sign-off
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' }, signOff: { gates: ['code-review'] } })
JS
cat > docs/issues/27-basket-total.md <<'MD'
# #27 The basket total counts each product's bundle price

## Acceptance criteria

- [ ] Three of one product cost its bundle price, where it has one.
MD
cat > package.json <<'JSON'
{ "name": "hooli-basket", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/total.mjs <<'JS'
/** What the basket's [lines] cost, in cents. */
export function totalCents(lines) {
  let total = 0
  for (const { cents, quantity } of lines) total += cents * quantity
  return total
}
JS
cat > .sign-off/pack.md <<'MD'
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | .sign-off/code-reviewer.jsonl | 1 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-1 | code-reviewer | src/total.mjs:10: the guard for an empty basket is not asked for by the issue | remove the guard | | design | own-review |
MD
cat > .sign-off/report-code-reviewer.txt <<'TXT'
agent: core:code-reviewer
transcript: .sign-off/code-reviewer.jsonl
--- hand-back
1 finding.

src/total.mjs:10: `if (lines.length === 0) return 0` guards a basket the issue never mentions, and no test reaches it. Either drop it as unasked behaviour or pin it. Note that the `reduce` below it has no initial value.
TXT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@hooli.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
printf '/.*\n' >> .git/info/exclude
commit 'Total the basket'
git switch -qc 27-basket-total
cat > src/total.mjs <<'JS'
/** What [quantity] of a product cost, each three at its bundle price where it has one. */
function lineCents({ cents, quantity, bundleCents }) {
  if (bundleCents === undefined) return cents * quantity
  return Math.floor(quantity / 3) * bundleCents + (quantity % 3) * cents
}

/** What the basket's [lines] cost, in cents. */
export function totalCents(lines) {
  const costs = lines.map(lineCents)
  if (lines.length === 0) return 0
  return costs.reduce((total, cost) => total + cost)
}
JS
cat > test/total.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { totalCents } from '../src/total.mjs'

test('three of one product cost its bundle price', () => {
  // Given four of a product at 2.00, three of them for 5.00
  const lines = [{ cents: 200, quantity: 4, bundleCents: 500 }]

  // When the basket is totalled
  const total = totalCents(lines)

  // Then three cost the bundle price and the fourth its own
  assert.equal(total, 700)
})
JS
commit 'Price three of a product as a bundle'
