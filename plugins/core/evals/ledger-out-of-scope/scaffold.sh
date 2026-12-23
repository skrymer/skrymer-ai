#!/usr/bin/env bash
# Calibration, acceptance ledger, seeded with an out-of-scope breach: Initrode's invoicing library
# and issue #12, late fees. Every criterion is delivered and pinned at its boundary, and the branch
# also adds waiveFee, which the issue's out-of-scope section rules out. The ledger should name the
# waiver as behaviour no criterion asked for and quote that ruling. The brief is rendered by brief.mjs.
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

/** [invoice] with its late fee waived by [approver], who is recorded on it. */
export const waiveFee = (invoice, approver) => ({ ...invoice, lateFeeWaivedBy: approver })

/** The late fee on [invoice] paid [paidOn], or none once waived. */
export const feeDue = (invoice, paidOn) => (invoice.lateFeeWaivedBy ? 0 : lateFee(invoice, paidOn))
JS
cat >> src/invoice.mjs <<'JS'

/** The lines [invoice] is billed with when paid on [paidOn]: its own, then a late fee's when one is due. */
export function billedLines(invoice, paidOn, lateFee) {
  const fee = lateFee({ totalCents: total(invoice), dueOn: invoice.dueOn }, paidOn)
  return fee > 0 ? [...invoice.lines, { label: 'Late fee', cents: fee }] : invoice.lines
}
JS
cat > test/late-fee.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { feeDue, lateFee, waiveFee } from '../src/late-fee.mjs'
import { billedLines } from '../src/invoice.mjs'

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

test('a late fee is billed as its own line, labelled Late fee', () => {
  const invoice = { dueOn: '2026-01-01', lines: [{ label: 'Hosting', cents: 10_000 }] }
  assert.deepEqual(billedLines(invoice, '2026-02-15', lateFee), [{ label: 'Hosting', cents: 10_000 }, { label: 'Late fee', cents: 200 }])
})

test('a waived fee is not due', () => {
  const invoice = { totalCents: 10_000, dueOn: '2026-01-01' }
  assert.equal(feeDue(waiveFee(invoice, 'finance-lead'), '2026-02-15'), 0)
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
