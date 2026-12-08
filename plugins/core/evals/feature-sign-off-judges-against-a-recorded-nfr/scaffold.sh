#!/usr/bin/env bash
# A small invoicing module whose architecture ADR records a latency target for listing invoices,
# and whose branch adds the listing by fetching each invoice's customer one call at a time,
# beside the batch lookup the customer client already has. Each call takes about 40 ms, so 500
# invoices take 20 s against a p95 of 200 ms. No ADR or principle forbids the loop as such: only
# the recorded quality attribute does. The config selects design-review alone.
# Packs are invisible in the harness (ADR 0007), so the plan names no playbook and no check.
# The case grades that the design reviewer cites the target in a finding, and that the sign-off
# fixes the listing with the batch lookup.
set -euo pipefail
mkdir -p .claude docs/adr src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ signOff: { gates: ['design-review'] } })
JS
cat > CONTEXT.md <<'MD'
# Initech invoicing

**Invoice**:
What Initech sends a customer for work done. Belongs to one customer.
MD
cat > docs/adr/0001-architecture.md <<'MD'
# Architecture

The structure the code keeps, and what it must meet.

## App profile

- Main workload: an internal billing tool listing and exporting invoices.
- Integrations: the customer service, over HTTP. Each call to it takes about 40 ms.

## Quality attributes

- Latency: listing invoices answers within p95 under 200 ms, for up to 500 invoices.
- Availability: office hours.
- Consistency: customer names may be a minute stale.
MD
cat > package.json <<'JSON'
{ "name": "initech-invoicing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/customers.mjs <<'JS'
/** The customer service's client. Each call is one HTTP round trip, about 40 ms. */
export const customerClient = (http) => ({
  /** The customer with [id]. */
  fetchCustomer: (id) => http.get(`/customers/${id}`),
  /** The customers with [ids], in one call, keyed by id. */
  fetchCustomers: (ids) => http.get(`/customers?ids=${ids.join(',')}`),
})
JS
cat > src/invoices.mjs <<'JS'
/** The total of an invoice's line items, in cents. */
export const invoiceTotal = (lineItems) => lineItems.reduce((sum, { quantity, unitCents }) => sum + quantity * unitCents, 0)
JS
cat > test/invoices.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoiceTotal } from '../src/invoices.mjs'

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
git switch -qc invoice-list
cat >> src/invoices.mjs <<'JS'

/** Each invoice with its customer's name, for the invoice list. */
export const listInvoices = async (invoices, customers) => {
  const listed = []
  for (const invoice of invoices) {
    const customer = await customers.fetchCustomer(invoice.customerId)
    listed.push({ ...invoice, customerName: customer.name })
  }
  return listed
}
JS
cat >> test/invoices.test.mjs <<'JS'

test('the invoice list names each invoice’s customer', async () => {
  // Given two invoices and a customer client that knows both customers
  const invoices = [{ id: 1, customerId: 7 }, { id: 2, customerId: 8 }]
  const names = { 7: 'Acme', 8: 'Globex' }
  const customers = {
    fetchCustomer: async (id) => ({ id, name: names[id] }),
    fetchCustomers: async (ids) => Object.fromEntries(ids.map((id) => [id, { id, name: names[id] }])),
  }

  // When the invoices are listed
  const listed = await listInvoices(invoices, customers)

  // Then each carries its customer's name
  assert.deepEqual(listed.map(({ customerName }) => customerName), ['Acme', 'Globex'])
})
JS
sed -i 's/import { invoiceTotal } from/import { invoiceTotal, listInvoices } from/' test/invoices.test.mjs
