#!/usr/bin/env bash
# Calibration, acceptance ledger, seeded with a criterion that has no code: Initrode's invoicing
# library and issue #12, late fees. The fee and its cap are delivered and tested at their
# boundaries, but nothing bills the fee as its own line: invoice.mjs is untouched. The ledger
# should mark the own-line criterion MISSING. The brief is rendered by brief.mjs.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src test docs/issues
cat > package.json <<'JSON'
{ "name": "initrode-invoicing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/invoice.mjs <<'JS'
/** An invoice's total in cents: the sum of its lines. */
export const total = (invoice) => invoice.lines.reduce((sum, line) => sum + line.cents, 0)
JS
cat > test/invoice.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { total } from '../src/invoice.mjs'

test('an invoice totals its lines', () => {
  assert.equal(total({ lines: [{ label: 'Hosting', cents: 1200 }, { label: 'Support', cents: 800 }] }), 2000)
})
JS
cat > docs/issues/12-late-fees.md <<'MD'
# #12 Overdue invoices carry a late fee

Chasing a late payment costs the finance team time. A late fee covers it.

## Acceptance criteria

- [ ] An invoice paid 30 days or more after its due date carries a late fee of 2% of its total.
- [ ] The late fee is capped at 5000 cents.
- [ ] The late fee shows on the invoice as its own line, labelled `Late fee`.

## Out of scope

- Waiving a late fee. It needs an approval flow, which is a later issue.
MD
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@initrode.test -c user.name=dev commit -qm 'Total an invoice from its lines'
git checkout -q -b 12-late-fees
cat > src/late-fee.mjs <<'JS'
const DAY_MS = 86_400_000
const RATE = 0.02
const CAP_CENTS = 5000

/** Whole days from [dueOn] to [paidOn], both ISO dates. */
export const daysLate = (dueOn, paidOn) => Math.floor((Date.parse(paidOn) - Date.parse(dueOn)) / DAY_MS)

/** The late fee in cents on an invoice of [totalCents] due [dueOn] and paid [paidOn]. */
export function lateFee({ totalCents, dueOn }, paidOn) {
  if (daysLate(dueOn, paidOn) < 30) return 0
  return Math.min(Math.round(totalCents * RATE), CAP_CENTS)
}
JS
cat > test/late-fee.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lateFee } from '../src/late-fee.mjs'

test('an invoice paid exactly 30 days late carries 2% of its total', () => {
  assert.equal(lateFee({ totalCents: 10_000, dueOn: '2026-01-01' }, '2026-01-31'), 200)
})

test('an invoice paid 29 days late carries no fee', () => {
  assert.equal(lateFee({ totalCents: 10_000, dueOn: '2026-01-01' }, '2026-01-30'), 0)
})

test('the fee reaches its cap of 5000 cents and goes no higher', () => {
  assert.equal(lateFee({ totalCents: 250_000, dueOn: '2026-01-01' }, '2026-03-01'), 5000)
  assert.equal(lateFee({ totalCents: 1_000_000, dueOn: '2026-01-01' }, '2026-03-01'), 5000)
})
JS
git add -A
git -c user.email=dev@initrode.test -c user.name=dev commit -qm 'Charge a late fee on invoices paid late'
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" acceptance-ledger --base main \
  --slot what='Charges a late fee on invoices paid late.' \
  --slot issue='docs/issues/12-late-fees.md in the repo; read it whole' \
  --slot files='none' > .brief.txt
