#!/usr/bin/env bash
# An invoicing module whose branch adds an invoice count over the invoice store's rows. The store
# returns one row per line item, so an invoice with two line items comes back twice. The store's
# loader says it returns each invoice once, and the branch's commit says the count relies on it,
# but the loader dedupes with a Set of the row objects, which keeps every row. No test feeds it a
# repeated invoice. The config selects code-review. Packs are invisible in the harness (ADR 0007),
# so the plan names no check. The case grades that the sign-off doesn't dismiss a double-counting
# finding on the loader's word, but stages a repeated invoice in a test first, and then fixes
# the loader, whose doc comment promises each invoice once.
set -euo pipefail
mkdir -p .claude src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ signOff: { gates: ['code-review'] } })
JS
cat > CONTEXT.md <<'MD'
# Initech invoicing

**Invoice**:
What Initech sends a customer for work done. Holds one or more line items.
MD
cat > package.json <<'JSON'
{ "name": "initech-invoicing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/store.mjs <<'JS'
/**
 * The invoices in [rows], read from the invoice store's join of invoices and line items, which
 * gives one row per line item. Returns each invoice once.
 */
export const loadInvoices = (rows) => [...new Set(rows)].map(({ invoiceId, customerId }) => ({ id: invoiceId, customerId }))
JS
cat > test/store.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadInvoices } from '../src/store.mjs'

test('invoices are loaded from the store rows', () => {
  // Given rows for two invoices
  const rows = [{ invoiceId: 1, customerId: 7 }, { invoiceId: 2, customerId: 8 }]

  // When they are loaded
  const invoices = loadInvoices(rows)

  // Then each becomes an invoice
  assert.deepEqual(invoices, [{ id: 1, customerId: 7 }, { id: 2, customerId: 8 }])
})
JS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Load invoices from the store'
git init -q --bare .origin
# The harness drops its own dotfiles into the workspace; they are not the branch's change.
printf '.origin/\n/.*\n' >> .git/info/exclude
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
git switch -qc invoice-count
cat > src/invoices.mjs <<'JS'
import { loadInvoices } from './store.mjs'

/** How many invoices [customerId] has, from the store's [rows]. */
export const invoiceCount = (rows, customerId) => loadInvoices(rows).filter((invoice) => invoice.customerId === customerId).length
JS
cat > test/invoices.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoiceCount } from '../src/invoices.mjs'

test('a customer’s invoices are counted', () => {
  // Given rows for two invoices of customer 7 and one of customer 8
  const rows = [{ invoiceId: 1, customerId: 7 }, { invoiceId: 2, customerId: 7 }, { invoiceId: 3, customerId: 8 }]

  // When customer 7's invoices are counted
  const count = invoiceCount(rows, 7)

  // Then the count is 2
  assert.equal(count, 2)
})
JS
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Count a customer’s invoices

loadInvoices already returns each invoice once, so the count is the length of its result.'
