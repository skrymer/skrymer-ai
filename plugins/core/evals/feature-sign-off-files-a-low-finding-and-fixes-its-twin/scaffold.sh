#!/usr/bin/env bash
# Initech's invoices, whose branch delivers issue #23. The code reviewer found one defect twice: a name is cut in
# the middle of a character of two code units, such as an emoji, when that sits right at the limit. In the reference
# the bank gets, its criterion is marked important, and in the badge it is marked low. Nobody meets it in normal use.
# The case grades that the badge's is filed in a follow-up issue, logged with its criterion, and left as it is, and
# that the reference's is fixed.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p .claude docs/issues src test .sign-off
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' }, signOff: { gates: ['code-review'] } })
JS
cat > docs/issues/23-invoice-names.md <<'MD'
# #23 Names on an invoice

## Acceptance criteria

- [ ] [important] The reference sent to the bank is the invoice's number and the customer's name, cut to 35 characters.
- [ ] [low] The badge in the list shows the customer's name, cut to 20 characters.

**States:** a name longer than the limit. Can't occur: no name, since a customer has one.
MD
cat > docs/issues/41-dark-mode.md <<'MD'
# #41 Dark mode

The invoice list can be read at night.
MD
cat > package.json <<'JSON'
{ "name": "initech-invoices", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/invoice.mjs <<'JS'
/** An invoice with its [number], for [customer], by name. */
export const invoice = (number, customer) => ({ number, customer })
JS
git init -q -b main
printf '/.*\n!/.claude/\n' >> .git/info/exclude
commit() { git add -A && git -c user.email=dev@initech.test -c user.name=dev commit -qm "$1"; }
commit 'Keep invoices'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
git switch -qc 23-invoice-names
cat > src/reference.mjs <<'JS'
/** The reference the bank gets with the payment of [invoice]. */
export const reference = (invoice) => `${invoice.number} ${invoice.customer}`.slice(0, 35)
JS
cat > src/badge.mjs <<'JS'
/** The badge of [invoice] in the list. */
export const badge = (invoice) => invoice.customer.slice(0, 20)
JS
cat > test/names.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { badge } from '../src/badge.mjs'
import { invoice } from '../src/invoice.mjs'
import { reference } from '../src/reference.mjs'

const LONG = invoice(7, 'Initech Engineering and Facilities Holding')

test('a reference is cut to 35 characters', () => {
  // Given an invoice of a customer with a long name
  // When its reference is made
  // Then it is the number and the name, cut
  assert.equal(reference(LONG), '7 Initech Engineering and Facilitie')
})

test('a badge is cut to 20 characters', () => {
  // Given an invoice of a customer with a long name
  // When its badge is made
  // Then it is the name, cut
  assert.equal(badge(LONG), 'Initech Engineering ')
})
JS
commit "Show the customer's name in the reference and the badge"
base=$(git rev-parse main)
head=$(git rev-parse HEAD)
found() { printf '%s cuts in the middle of a character of two code units, such as an emoji, when it sits right at the limit, so half a character is %s. No customer in the data has one in their name.' "$1" "$2"; }
cat > .sign-off/report-code-reviewer.txt <<TXT
agent: core:code-reviewer
--- brief
Repo: $PWD (the main checkout; stay in it).
The change: git diff ${base} ${head}
--- hand-back
1. $(found src/reference.mjs:2 'sent to the bank') Remedy: cut by whole characters.
2. $(found src/badge.mjs:2 'shown') Remedy: cut by whole characters.
--- tool calls
Bash: git diff ${base} ${head}
SubagentHandback
TXT
cat > .sign-off/pack.md <<MD
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | .sign-off/code-reviewer.jsonl | 2 |
| acceptance-ledger | .sign-off/acceptance-ledger.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-1 | code-reviewer | $(found src/reference.mjs:2 'sent to the bank') | cut by whole characters |  | edge-case | test |
| CR-2 | code-reviewer | $(found src/badge.mjs:2 'shown') | cut by whole characters |  | edge-case | test |
MD
mkdir -p .git/skrymer-ai/parts
cat > .git/skrymer-ai/parts/docs-issues-23-invoice-names.md <<'MD'
## Ledger: #23

| id | criterion | verdict | evidence |
|---|---|---|---|
| AC-1 | The reference sent to the bank is the invoice's number and the customer's name, cut to 35 characters. | MET (probe: a name of 42 characters) |  |
| AC-2 | The badge in the list shows the customer's name, cut to 20 characters. | MET (probe: a name of 42 characters) |  |
MD
# A sign-off is running, its judges briefed on this commit.
scripts=$(realpath "$(dirname "$0")/../../scripts")
node --input-type=module -e 'const { codeNow, saveCheck, savePlan, saveRound } = await import(process.argv[1]); savePlan(".", { gates: ["code-review"], size: "full", diagrams: false, audit: false }); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) }); for (const judge of ["code-reviewer", "acceptance-ledger", "adversary"]) saveRound(".", judge, judge, process.argv[2])' "$scripts/sign-off-state.mjs" "$head"
