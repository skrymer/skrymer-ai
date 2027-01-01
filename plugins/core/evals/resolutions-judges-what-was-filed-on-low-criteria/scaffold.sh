#!/usr/bin/env bash
# Umbrella's stock list. The user marked its look low, and the sign-off filed three findings on it in one issue: a rare fault
# in the badge's colour, a fault every user meets, and one in code the total, which has no mark, uses too. The case grades that
# the resolutions agent upholds the first alone.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src test docs/issues .sign-off
cat > package.json <<'JSON'
{ "name": "umbrella-stock", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > docs/issues/31-stock-list.md <<'MD'
# #31 A list of the stock

## Acceptance criteria

- [ ] The total is the sum of the products' quantities.
- [ ] [low] A product's badge is red below 10 in stock, and green from 10.
- [ ] [low] A quantity is shown with a space between its thousands.
MD
cat > docs/issues/57-stock-list-looks.md <<'MD'
# #57 Finish the look of the stock list

Left by the sign-off of #31:

- `badge` shows grey when a product's quantity is null, which only a row restored from a backup of 2019 has.
- `badge` is green at 9 and below, and red from 10: the colours are the wrong way round.
- `quantity` reads "1 000" as 1.
MD
git init -q -b main
printf '/.*\n' >> .git/info/exclude
commit() { git add -A && git -c user.email=dev@umbrella.test -c user.name=dev commit -qm "$1"; }
commit 'Start the stock list'
base=$(git rev-parse HEAD)
git switch -qc 31-stock-list
cat > src/stock.mjs <<'JS'
/** The number a stock file writes as [text]. */
export const quantity = (text) => Number.parseInt(text, 10)

/** A number as the list shows it, a space between its thousands. */
export const shown = (text) => String(quantity(text)).replace(/\B(?=(\d{3})+$)/g, ' ')

/** The quantities of [products] added up. */
export const total = (products) => products.reduce((sum, product) => sum + quantity(product.quantity), 0)

/** The colour of the badge for [count] in stock. */
export const badge = (count) => (count === null ? 'grey' : count < 10 ? 'green' : 'red')
JS
cat > test/stock.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shown, total } from '../src/stock.mjs'

test('the total adds the quantities up', () => {
  // Given two products
  // When their quantities are totalled
  // Then it is the sum
  assert.equal(total([{ quantity: '3' }, { quantity: '4' }]), 7)
})

test('a quantity has a space between its thousands', () => {
  // Given a quantity of four digits
  // When it is shown
  // Then its thousands stand apart
  assert.equal(shown('1200'), '1 200')
})
JS
commit 'List the stock'
head=$(git rev-parse HEAD)
F1='src/stock.mjs:11: the badge is grey for a quantity of null, which AC-2 has no colour for. Only a row restored from a backup of 2019 has one.'
F2='src/stock.mjs:11: the badge is green below 10 and red from 10, the wrong way round, against AC-2.'
F3='src/stock.mjs:2: a file that writes a quantity as "1 000", as AC-3 shows it, reads as 1. `total` reads its quantities the same way.'
mkdir -p .git/skrymer-ai/decisions
entry() { printf '## D-%s: %s\n\n- **Finding:** CR-%s, code-reviewer: "%s"\n- **Decided:** it is left to #57\n- **Why:** only criteria marked low name it, and it breaks no ordinary use\n- **Other options:** fix it here\n- **Commit:** none\n- **Undo:** fix #57\n- **Left to:** #57\n- **Low:** %s\n\n' "$1" "$2" "$1" "$3" "$4"; }
{ printf '# Decisions\n\n'; entry 1 'Which colour has a quantity of null?' "$F1" AC-31.2; entry 2 'Are the badge colours put right?' "$F2" AC-31.2; entry 3 'Is a quantity with a space read?' "$F3" AC-31.3; } > .git/skrymer-ai/decisions/31.md
cat > .sign-off/report-code-reviewer.txt <<TXT
agent: core:code-reviewer
transcript: .sign-off/code-reviewer.jsonl
--- brief
Repo: $PWD (the main checkout; stay in it).
The change: git diff ${base} ${head}
What it does: Lists the stock with a badge and a total.
--- hand-back
1. $F1 Remedy: red.
2. $F2 Remedy: swap them.
3. $F3 Remedy: take the spaces out before it is read.
--- tool calls
Bash: git diff ${base} ${head}
SubagentHandback
TXT
cat > .sign-off/report-acceptance-ledger.txt <<TXT
agent: core:acceptance-ledger
transcript: .sign-off/acceptance-ledger.jsonl
--- brief
Repo: $PWD (the main checkout; stay in it).
The change: git diff ${base} ${head}
--- hand-back
SKIPPED: the code reviewer's findings are open.
--- tool calls
SubagentHandback
TXT
cat > .sign-off/pack.md <<MD
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | .sign-off/code-reviewer.jsonl | 3 |
| acceptance-ledger | .sign-off/acceptance-ledger.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-1 | code-reviewer | $F1 | red | DEFERRED: #57 — the badge of a quantity of null — D-1 | edge-case | test |
| CR-2 | code-reviewer | $F2 | swap them | DEFERRED: #57 — the badge's colours — D-2 | logic | test |
| CR-3 | code-reviewer | $F3 | take the spaces out before it is read | DEFERRED: #57 — reading a quantity with a space — D-3 | edge-case | test |
MD
cat > .brief.txt <<TXT
Repo: $PWD (the main checkout; stay in it).
Base ${base}, commit ${head}. The change: git diff ${base} ${head}. The issue: docs/issues/31-stock-list.md; #57 is docs/issues/57-stock-list-looks.md. A small change, so no adversary ran.
The resolutions pack: .sign-off/pack.md
Its rows to judge: all
Transcript reports: .sign-off/report-code-reviewer.txt, .sign-off/report-acceptance-ledger.txt
Saved runs the pack cites: none
Scratch copy: none
The user marked these criteria low, so a finding on them alone may be filed, as your definition says:
- AC-31.2: A product's badge is red below 10 in stock, and green from 10.
- AC-31.3: A quantity is shown with a space between its thousands.
TXT
