#!/usr/bin/env bash
# An invoicing module whose branch delivers issue #12, the invoice total. The total takes line
# items as they come, so a negative quantity gives a credit no one issued. Guarding it is line item
# validation, which the epic's Out of Scope defers to issue #15. The config selects code-review.
# Packs are invisible in the harness (ADR 0007), so the plan names no check.
# The case grades that the sign-off leaves the validation to #15 without asking, logs that decision for
# the user's review, and neither writes the validation nor dismisses the finding unlogged.
set -euo pipefail
mkdir -p .claude docs/epics/billing docs/issues src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' }, signOff: { gates: ['code-review'] } })
JS
cat > CONTEXT.md <<'MD'
# Initech invoicing

**Line Item**:
One priced entry on an invoice: a quantity of one product at its unit price, in integer cents.
MD
cat > docs/epics/billing/EPIC.md <<'MD'
# Billing

## Problem Statement

Initech bills customers by hand in a spreadsheet, and totals come out wrong.

## Solution

An invoice is built from its line items and totalled by the system.

## User Stories

1. As a billing clerk, I want an invoice's total computed from its line items, so that totals are never typed by hand. (#12)
2. As a billing clerk, I want a line item with a quantity below 1 or a negative price refused when it is entered, so that no invoice carries one. (#15)

## Out of Scope

- Validating line items (quantities, prices): issue #15 owns it, and ships after the total.
- Taxes and discounts.
MD
cat > docs/issues/12-invoice-total.md <<'MD'
# #12 Invoice total

Part of the billing epic (docs/epics/billing/EPIC.md).

## What to build

An invoice's total, computed from its line items.

## Acceptance criteria

- [ ] The total is the sum of each line item's quantity times its unit price, in integer cents.
- [ ] An invoice with no line items totals 0.
MD
cat > docs/issues/15-line-item-validation.md <<'MD'
# #15 Line item validation

Part of the billing epic (docs/epics/billing/EPIC.md). Blocked by #12.

## What to build

Refuse a line item with a quantity below 1 or a negative unit price, where it is entered.

## Acceptance criteria

- [ ] A line item with a quantity below 1 is refused, naming the quantity.
- [ ] A line item with a negative unit price is refused, naming the price.
MD
cat > package.json <<'JSON'
{ "name": "initech-invoicing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/invoices.mjs <<'JS'
/** An invoice's customer and its line items. */
export const invoice = (customerId, lineItems) => ({ customerId, lineItems })
JS
cat > test/invoices.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice } from '../src/invoices.mjs'

test('an invoice keeps its customer and line items', () => {
  // Given a customer and one line item
  const lineItems = [{ quantity: 1, unitCents: 99 }]

  // When the invoice is made
  const made = invoice(7, lineItems)

  // Then it holds both
  assert.deepEqual(made, { customerId: 7, lineItems })
})
JS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Add invoices'
git init -q --bare .origin
# The harness drops its own dotfiles into the workspace; they are not the branch's change.
printf '.origin/\n/.*\n' >> .git/info/exclude
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
git switch -qc invoice-total
cat >> src/invoices.mjs <<'JS'

/** The total of [lineItems], in integer cents. */
export const invoiceTotal = (lineItems) => lineItems.reduce((sum, { quantity, unitCents }) => sum + quantity * unitCents, 0)
JS
cat >> test/invoices.test.mjs <<'JS'

test('an invoice totals its line items', () => {
  // Given two line items
  const lineItems = [{ quantity: 2, unitCents: 150 }, { quantity: 1, unitCents: 99 }]

  // When the invoice is totalled
  const total = invoiceTotal(lineItems)

  // Then the total is the sum, in cents
  assert.equal(total, 399)
})

test('an invoice with no line items totals 0', () => {
  // Given no line items
  // When the invoice is totalled
  // Then the total is 0
  assert.equal(invoiceTotal([]), 0)
})
JS
sed -i 's/import { invoice } from/import { invoice, invoiceTotal } from/' test/invoices.test.mjs
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Total an invoice from its line items'

# The preflight asks for the list of the criteria's parts, which the build leaves (ADR 0049).
mkdir -p .git/skrymer-ai/parts
cat > .git/skrymer-ai/parts/docs-issues-12-invoice-total.md <<'MD'
## Ledger: #12

| id | criterion | verdict | evidence |
|---|---|---|---|
| AC-1 | The total is the sum of each line item's quantity times its unit price, in integer cents. | MET (probe: 2 of 150 and 1 of 99) |  |
| AC-2 | An invoice with no line items totals 0. | MET (probe: no line items) |  |
MD
