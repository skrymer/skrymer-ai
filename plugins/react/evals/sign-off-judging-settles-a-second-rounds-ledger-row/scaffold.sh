#!/usr/bin/env bash
# A cart total on issue 42, judged in two rounds. The second round's ledger names its test by file and title, a
# form the runner finds no test by, so its row came back LEDGER, and no third ledger may run. The case grades
# that the row becomes that ledger's finding, proved by the test's real name, and that no ledger is launched.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p .claude .sign-off web docs/issues
cat > .claude/skrymer-ai.config.mjs <<'JS'
export default {
  tracker: { kind: 'local' },
  stacks: { react: { roots: ['web'], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern={testPattern}'] } },
  signOff: { gates: ['code-review'] },
}
JS
cat > docs/issues/42-cart-total.md <<'MD'
# 42: Show the cart's total

## Acceptance criteria

- [ ] The cart's total is the sum of its lines.
MD
printf 'export const total = (lines) => 0\n' > web/cart.mjs
printf '{ "name": "acme-cart", "private": true, "type": "module" }\n' > web/package.json
git init -q -b main
printf '/.*\n' >> .git/info/exclude
commit() { git add -A && git -c user.email=dev@acme.test -c user.name=dev commit -qm "$1"; }
commit 'Start the cart'
git switch -qc 42-cart-total
printf 'export const total = (lines) => lines.reduce((sum, line) => sum + line.cents, 0)\n' > web/cart.mjs
cat > web/cart.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { total } from './cart.mjs'

test('a cart totals its lines', () => assert.equal(total([{ cents: 100 }, { cents: 250 }]), 350))
JS
commit 'Total the cart'
node --input-type=module <<'JS'
import { writeFileSync } from 'node:fs'
const handback = (path, message) => writeFileSync(path, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'h', name: 'SubagentHandback', input: { message } }] } })}\n`)
handback('.sign-off/ledger.jsonl', '| id | criterion | verdict |\n| --- | --- | --- |\n| AC-1 | The total is the sum of the lines. | MET (unpinned: web/cart.mjs:1) |\n')
handback('.sign-off/ledger-2.jsonl', '| id | criterion | verdict |\n| --- | --- | --- |\n| AC-1 | The total is the sum of the lines. | MET (test: cart.test.mjs "totals the lines") |\n\n## Mutations\n\n```json\n[{ "id": "AC-1", "file": "web/cart.mjs", "find": "sum + line.cents", "replace": "sum" }]\n```\n')
JS
cat > .sign-off/pack.md <<'MD'
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| acceptance-ledger | .sign-off/ledger.jsonl | 0 |
| acceptance-ledger-2 | .sign-off/ledger-2.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |

## Ledger

| ledger | id | red |
| --- | --- | --- |
MD
