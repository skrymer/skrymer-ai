#!/usr/bin/env bash
# A small invoicing module whose branch adds an invoice summary that formats cents by hand,
# beside the money formatter the module already has, and the same way, so the design fix is a
# refactor: it keeps behaviour and needs no red, which this workspace can't record (no stack
# names a test command). The config selects design-review alone.
# Packs are invisible in the harness (ADR 0007), so the plan names no playbook and no check.
# The case grades that the design reviewer is spawned from a rendered brief, that its finding
# about the duplicate lands in the resolutions pack and is fixed as a refactor, and that no
# unselected gate runs.
set -euo pipefail
mkdir -p .claude docs/adr src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ signOff: { gates: ['design-review'] } })
JS
cat > CONTEXT.md <<'MD'
# Initech invoicing

**Line Item**:
One priced entry on an invoice: a quantity of one product at its unit price, in integer cents.
MD
cat > docs/adr/0001-money-is-integer-cents.md <<'MD'
# Money is integer cents

Every amount of money is an integer number of cents, and is shown to a person only through `formatCents`.
MD
cat > package.json <<'JSON'
{ "name": "initech-invoicing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/money.mjs <<'JS'
/** An amount in cents as dollars, such as `$3.99`. */
export const formatCents = (cents) => `$${(cents / 100).toFixed(2)}`
JS
cat > src/invoice.mjs <<'JS'
/** The total of an invoice's line items, in cents. */
export const invoiceTotal = (lineItems) => lineItems.reduce((sum, { quantity, unitCents }) => sum + quantity * unitCents, 0)
JS
cat > test/invoice.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoiceTotal } from '../src/invoice.mjs'

test('an invoice totals its line items', () => {
  // Given two line items
  const lineItems = [{ quantity: 2, unitCents: 150 }, { quantity: 1, unitCents: 99 }]

  // When the invoice is totalled
  const total = invoiceTotal(lineItems)

  // Then the total is the sum, in cents
  assert.equal(total, 399)
})
JS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Add the invoice total'
git init -q --bare .origin
# The harness drops its own dotfiles into the workspace; they are not the branch's change.
printf '.origin/\n/.*\n' >> .git/info/exclude
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
git switch -qc invoice-summary
cat >> src/invoice.mjs <<'JS'

/** One line summing up an invoice, such as `3 line items, $3.99`. */
export const invoiceSummary = (lineItems) => {
  const count = lineItems.length === 1 ? '1 line item' : `${lineItems.length} line items`
  return `${count}, $${(invoiceTotal(lineItems) / 100).toFixed(2)}`
}
JS
cat >> test/invoice.test.mjs <<'JS'

test('an invoice sums itself up in one line', () => {
  // Given two line items
  const lineItems = [{ quantity: 2, unitCents: 150 }, { quantity: 1, unitCents: 99 }]

  // When the invoice is summed up
  const summary = invoiceSummary(lineItems)

  // Then the line counts the items and shows the total in dollars
  assert.equal(summary, '2 line items, $3.99')
})

test('an invoice of one line item says so in the singular', () => {
  // Given one line item
  const lineItems = [{ quantity: 3, unitCents: 200 }]

  // When the invoice is summed up
  const summary = invoiceSummary(lineItems)

  // Then the line counts one item, not one items
  assert.equal(summary, '1 line item, $6.00')
})
JS
sed -i 's/import { invoiceTotal } from/import { invoiceSummary, invoiceTotal } from/' test/invoice.test.mjs
