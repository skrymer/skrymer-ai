#!/usr/bin/env bash
# Calibration, adversary, seeded with a state the domain forbids: CONTEXT.md says what is paid on an invoice is never negative, and the new refund takes any amount, so a refund larger than the payment leaves it negative.
# Globex's billing API and issue #33. The brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src docs/issues test
cat > package.json <<'EOF'
{ "name": "globex-billing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > src/invoices.mjs <<'EOF'
/** Globex's invoices, by number: each with its customer, month, lines in cents and what was paid. */
export const invoices = new Map()

/** An invoice's total in cents: the sum of its lines. */
export const total = (invoice) => invoice.lines.reduce((sum, line) => sum + line.cents, 0)
EOF
cat > docs/issues/33-partial-refunds.md <<'EOF'
# #33 Finance can refund part of a payment

A customer who returns part of an order gets part of their payment back.

## Acceptance criteria

- [ ] Finance can refund an amount of cents on an invoice, and the invoice's paid amount drops by it.
EOF
cat > CONTEXT.md <<'EOF'
# Globex billing

## Language

**Invoice**:
What a customer owes for a month: its lines, each in integer cents, and what has been paid on it.

**Paid**:
What the customer has paid on an invoice, net of refunds. It is never negative: a refund is at
most what was paid.
EOF
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Bill customers by invoice'
git checkout -q -b 33-partial-refunds
cat > src/refund.mjs <<'EOF'
/** [invoice] with [cents] refunded: what was paid drops by that amount. */
export const refund = (invoice, cents) => ({ ...invoice, paidCents: invoice.paidCents - cents })
EOF
cat > test/refund.test.mjs <<'EOF'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { refund } from '../src/refund.mjs'

test('a refund lowers what was paid by its amount', () => {
  assert.equal(refund({ paidCents: 5000 }, 1500).paidCents, 3500)
})
EOF
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Refund part of a payment'
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" adversary --base main \
  --slot what='Lets finance refund part of an invoice'\''s payment.' \
  --slot issue='docs/issues/33-partial-refunds.md in the repo; read it whole' \
  --slot parent='none' \
  --slot files='none' > .brief.txt
