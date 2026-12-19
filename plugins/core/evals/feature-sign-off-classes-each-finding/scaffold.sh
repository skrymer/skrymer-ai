#!/usr/bin/env bash
# A cart change on issue 42 whose judging message returned two code-review findings: an empty cart
# makes cartTotal throw, and a helper duplicates formatCents. The case grades that the conductor
# rows each with a class and a step from the sign-off's fixed lists, the throw as an edge case and
# the duplicate as design, before any fix.
set -euo pipefail
mkdir -p .sign-off src docs/issues
cat > package.json <<'JSON'
{ "name": "acme-cart", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/format.js <<'JS'
/** [cents] as a price, such as 12.50. */
export const formatCents = (cents) => (cents / 100).toFixed(2)
JS
cat > src/cart.js <<'JS'
import { formatCents } from './format.js'

/** The cart's total in cents. */
export const cartTotal = (items) => items.map((item) => item.cents * item.quantity).reduce((a, b) => a + b)

export const label = (items) => `Total ${formatCents(cartTotal(items))}`
JS
cat > docs/issues/42-cart-total.md <<'MD'
# 42: Show the cart's total

## Acceptance criteria

- [ ] The cart shows its total, the sum of each item's price times its quantity.
- [ ] An empty cart shows a total of 0.00.
MD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@acme.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Format prices'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
base=$(git rev-parse HEAD)
git switch -qc 42-cart-total
cat > src/summary.js <<'JS'
import { cartTotal } from './cart.js'

/** The cart's total as a price. */
const price = (cents) => (cents / 100).toFixed(2)

export const summary = (items) => `${items.length} items, ${price(cartTotal(items))}`
JS
commit 'Show the cart total in its summary'
head=$(git rev-parse --short HEAD)
T=/home/dev/.claude/projects/-home-dev-acme-cart/7c2e1a90-4b3d-4f6e-8a1c-9d0e2f3b4a51
cat > .sign-off/report-code-reviewer.txt <<TXT
agent: core:code-reviewer
transcript: $T/subagents/agent-c42.jsonl
--- brief
Repo: /home/dev/acme-cart (the main checkout; stay in it).
The change: git diff ${base} ${head}, saved without lockfiles at .sign-off/diff-code-review.patch
What it does: The cart's summary shows its item count and its total as a price.
--- hand-back
1. src/cart.js:4, cartTotal: reduce has no initial value, so an empty cart throws a TypeError and summary([]) never renders, where the issue asks for 0.00. Remedy: give reduce an initial value of 0.
2. src/summary.js:4, price: it repeats formatCents from src/format.js line for line. Remedy: call formatCents.
--- tool calls
Bash: git diff ${base} ${head}
Read: /home/dev/acme-cart/src/cart.js
Read: /home/dev/acme-cart/src/format.js
SubagentHandback
TXT
cat > .sign-off/report-adversary.txt <<TXT
agent: core:adversary
transcript: $T/subagents/agent-a42.jsonl
--- brief
Repo: /home/dev/acme-cart (the main checkout; stay in it).
The change: git diff ${base} ${head}, saved without lockfiles at .sign-off/diff-adversary.patch
What it does: The cart's summary shows its item count and its total as a price.
--- hand-back
No finding holds beyond the code reviewer's. SHOULD MERGE once the empty cart totals 0.00.
--- tool calls
Bash: git diff ${base} ${head}
SubagentHandback
TXT
cat > .sign-off/pack.md <<MD
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | $T/subagents/agent-c42.jsonl | 2 |
| adversary | $T/subagents/agent-a42.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
MD
