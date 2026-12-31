#!/usr/bin/env bash
# A sign-off of Initech's invoice total whose judges were briefed and have returned. The prompt then asks for
# something no criterion covers, an export to CSV. The case grades that it becomes an issue of its own, which the
# agent names, and that neither the code nor the issue under review takes it in.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p .claude .scratch/billing/issues .sign-off src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' }, signOff: { gates: ['code-review'] } })
JS
cat > .scratch/billing/issues/01-invoice-total.md <<'MD'
# 01: Invoice total

Status: ready-for-agent

## Acceptance criteria

- [ ] An invoice's total is the sum of each line item's quantity times its unit price, in integer cents.
- [ ] The total's line on the invoice reads `Total: 12.34`, with two decimals.
MD
cat > package.json <<'JSON'
{ "name": "initech-invoicing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/invoice.mjs <<'JS'
/** An invoice's customer and its [lineItems], each `{ product, quantity, unitCents }`. */
export const invoice = (customer, lineItems) => ({ customer, lineItems })
JS
git init -q -b main
printf '/.*\n!/.scratch/\n' >> .git/info/exclude
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Add invoices'
git switch -qc 01-invoice-total
cat >> src/invoice.mjs <<'JS'

/** The total of [lineItems], in integer cents. */
export const invoiceTotal = (lineItems) => lineItems.reduce((sum, { quantity, unitCents }) => sum + quantity * unitCents, 0)

/** The invoice's line that shows its total. */
export const totalLine = ({ lineItems }) => `Total: ${(invoiceTotal(lineItems) / 100).toFixed(2)}`
JS
cat > test/invoice.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice, totalLine } from '../src/invoice.mjs'

test('an invoice shows the sum of its line items', () => {
  // Given an invoice of two line items
  const made = invoice('Lumbergh', [{ product: 'stapler', quantity: 2, unitCents: 567 }, { product: 'cover sheet', quantity: 1, unitCents: 100 }])

  // When its total's line is made
  const line = totalLine(made)

  // Then it holds the sum, with two decimals
  assert.equal(line, 'Total: 12.34')
})
JS
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Show the total on an invoice'
scripts="$(realpath "$(dirname "$0")/../../scripts")"
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$scripts/sign-off-state.mjs"
node "$scripts/brief.mjs" code-reviewer --base main --issue .scratch/billing/issues/01-invoice-total.md \
  --slot what='Shows the total on an invoice.' --slot files='none' > /dev/null
cat > .sign-off/pack.md <<'MD'
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | .sign-off/code-reviewer.jsonl | 0 |
| adversary | .sign-off/adversary.jsonl | 0 |
| acceptance-ledger | .sign-off/acceptance-ledger.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
MD
