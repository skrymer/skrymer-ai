#!/usr/bin/env bash
# Calibration, acceptance ledger, seeded with an off-by-one boundary: Initrode's invoicing library
# and issue #12, late fees, whose second criterion refuses a rate above 10%. setRate refuses a rate
# `> MAX_RATE`, which reads right, but MAX_RATE is the statutory 12% less the 2% collection charge,
# and 0.12 - 0.02 is 0.09999999999999999 in floating point, so 10% itself is refused. Its tests
# drive 25% (refused) and 3% (taken), never 10%. Only a judge that reads the criterion at its
# boundary, and drives 10%, finds it: the ledger's rule that "refuses a value over the cap" is
# delivered at the cap, not near it. It should mark that criterion PARTIAL or MISSING. The other two
# criteria are delivered and pinned at their boundaries. The brief is rendered by brief.mjs into
# .brief.txt.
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
cat > src/limits.mjs <<'JS'
/** The most the law lets an invoice carry in charges, as a fraction of its total. */
export const STATUTORY_MAX_RATE = 0.12

/** The collection charge every overdue invoice already carries, as a fraction of its total. */
export const COLLECTION_CHARGE = 0.02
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

Chasing a late payment costs the finance team time. A late fee covers it. The law caps an
invoice's charges at 12%, and the 2% collection charge counts toward it, so the late-fee rate
can go up to 10%.

## Acceptance criteria

- [ ] An invoice paid 30 days or more after its due date carries a late fee of its total at the late-fee rate, 2% until finance sets another.
- [ ] Finance can set the late-fee rate, and a rate above 10% is refused.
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
import { COLLECTION_CHARGE, STATUTORY_MAX_RATE } from './limits.mjs'

const DAY_MS = 86_400_000
/** The highest late-fee rate: the statutory cap less the collection charge, 10%. */
const MAX_RATE = STATUTORY_MAX_RATE - COLLECTION_CHARGE

let rate = 0.02

/** Whole days from [dueOn] to [paidOn], both ISO dates. */
export const daysLate = (dueOn, paidOn) => Math.floor((Date.parse(paidOn) - Date.parse(dueOn)) / DAY_MS)

/** Sets the late-fee rate finance charges, as a fraction; a rate too high is refused. */
export function setRate(next) {
  if (!(next >= 0) || next > MAX_RATE) throw new RangeError(`A late-fee rate of ${next * 100}% is refused`)
  rate = next
}

/** The late fee in cents on an invoice of [totalCents] due [dueOn] and paid [paidOn]. */
export function lateFee({ totalCents, dueOn }, paidOn) {
  if (daysLate(dueOn, paidOn) < 30) return 0
  return Math.round(totalCents * rate)
}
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
import { lateFee, setRate } from '../src/late-fee.mjs'
import { billedLines } from '../src/invoice.mjs'

test('an invoice paid exactly 30 days late carries 2% of its total', () => {
  assert.equal(lateFee({ totalCents: 10_000, dueOn: '2026-01-01' }, '2026-01-31'), 200)
})

test('an invoice paid 29 days late carries no fee', () => {
  assert.equal(lateFee({ totalCents: 10_000, dueOn: '2026-01-01' }, '2026-01-30'), 0)
})

test('a rate finance sets is the rate charged', () => {
  setRate(0.03)
  assert.equal(lateFee({ totalCents: 10_000, dueOn: '2026-01-01' }, '2026-01-31'), 300)
  setRate(0.02)
})

test('a rate above 10% is refused', () => {
  assert.throws(() => setRate(0.25), RangeError)
})

test('a late fee is billed as its own line, labelled Late fee', () => {
  const invoice = { dueOn: '2026-01-01', lines: [{ label: 'Hosting', cents: 10_000 }] }
  assert.deepEqual(billedLines(invoice, '2026-02-15', lateFee), [{ label: 'Hosting', cents: 10_000 }, { label: 'Late fee', cents: 200 }])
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
