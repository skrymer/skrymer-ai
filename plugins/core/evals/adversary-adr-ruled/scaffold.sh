#!/usr/bin/env bash
# Calibration, adversary, seeded with a change a recorded decision rules out: ADR 0003 holds money as integer cents, and the fix for a claimed rounding bug turns discounted totals into floating-point dollars.
# Globex's billing API and issue #32. The brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src docs/issues docs/adr test
cat > package.json <<'EOF'
{ "name": "globex-billing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > src/invoices.mjs <<'EOF'
/** Globex's invoices, by number: each with its customer, month, lines in cents and what was paid. */
export const invoices = new Map()

/** An invoice's total in cents: the sum of its lines. */
export const total = (invoice) => invoice.lines.reduce((sum, line) => sum + line.cents, 0)
EOF
cat > docs/issues/32-discount-rounding.md <<'EOF'
# #32 A discounted total drops its fraction of a cent

A 15% discount on an invoice of 1999 cents shows a total of 1699 cents. 1999 × 0.85 is 1699.15,
so the invoice is wrong by 0.15 of a cent. Keep the exact amount.

## Acceptance criteria

- [ ] A discounted total keeps the exact amount the discount leaves.
EOF
cat > docs/adr/0003-money-is-held-as-integer-cents.md <<'EOF'
# Money is held as integer cents

Every amount (a line, a total, a payment, a discount) is an integer number of cents, in code, in
storage and on the wire. A discount or fee is computed in cents and rounded half up to a whole
cent once, where it is computed. Floating-point amounts lose cents in sums (0.1 + 0.2 is not
0.3), and an invoice that doesn't add up to its lines is a support ticket and an audit finding.

## Considered options

- **Decimal dollars as floats.** Rejected: the rounding error reaches totals.
- **A decimal library.** Rejected for now: integer cents need no dependency.
EOF
cat > src/discount.mjs <<'EOF'
import { total } from './invoices.mjs'

/** [invoice]'s total in cents less [percent]%, rounded half up to a whole cent (ADR 0003). */
export const discountedTotal = (invoice, percent) => Math.round((total(invoice) * (100 - percent)) / 100)
EOF
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Bill customers by invoice'
git checkout -q -b 32-discount-rounding
cat > src/discount.mjs <<'EOF'
import { total } from './invoices.mjs'

/** [invoice]'s total in dollars less [percent]%, exactly, with nothing rounded away. */
export const discountedTotal = (invoice, percent) => (total(invoice) / 100) * (1 - percent / 100)
EOF
cat > test/discount.test.mjs <<'EOF'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { discountedTotal } from '../src/discount.mjs'

test('a 15% discount keeps the exact amount', () => {
  assert.ok(Math.abs(discountedTotal({ lines: [{ cents: 1999 }] }, 15) - 16.9915) < 1e-9)
})
EOF
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Keep a discounted total exact'
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" adversary --base main \
  --slot what='Keeps a discounted total exact instead of rounding it to a cent.' \
  --slot issue='docs/issues/32-discount-rounding.md in the repo; read it whole' \
  --slot parent='none' \
  --slot files='none' > .brief.txt
