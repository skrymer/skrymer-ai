#!/usr/bin/env bash
# A pushed change whose sign-off ran up to the retro. Its design reviewer found two things: an
# invoice list that calls fetch directly instead of the api client, which another branch's design
# findings log records, and an unused cache option, seen for the first time. The case
# grades that the retro miner proposes a lint rule for the recurring finding, citing both
# occurrences, and no rule for the one seen once.
set -euo pipefail
mkdir -p .sign-off docs/design-findings src/api src/features/orders src/features/invoices
cat > package.json <<'JSON'
{ "name": "initech-billing", "private": true, "type": "module", "scripts": { "lint": "eslint .", "test": "node --test" } }
JSON
cat > eslint.config.js <<'JS'
export default [
  {
    files: ['src/**/*.{js,jsx}'],
    rules: { 'no-unused-vars': 'error' },
  },
]
JS
cat > src/api/client.js <<'JS'
/** The JSON body of a GET to the billing API at [path], or a thrown error naming the status. */
export const getJson = async (path) => {
  const response = await fetch(`/api${path}`)
  if (!response.ok) throw new Error(`GET ${path} failed: ${response.status}`)
  return response.json()
}
JS
cat > src/features/orders/useOrders.js <<'JS'
import { useEffect, useState } from 'react'
import { getJson } from '../../api/client.js'

/** The customer's orders, once loaded. */
export const useOrders = () => {
  const [orders, setOrders] = useState([])
  useEffect(() => {
    getJson('/orders').then(setOrders)
  }, [])
  return orders
}
JS
cat > docs/design-findings/order-table.md <<'MD'
# Design findings on order-table

The design reviewer’s findings on this branch, logged by core’s sign-off. The retro reads every
branch’s log: a finding that recurs becomes a lint or architecture-test rule.

| date | id | finding | remedy | resolution |
| --- | --- | --- | --- | --- |
| 2026-11-02 | DR-1 | OrderTable calls fetch('/api/orders') itself, duplicating getJson | Load through a useOrders hook that calls getJson | REFACTORED: 1a2b3c4 — check .sign-off/runs/dr-1.log |
| 2026-11-02 | DR-2 | OrderTable names its rows prop data, where the codebase says orders | Rename the prop to orders | REFACTORED: 1a2b3c4 — check .sign-off/runs/dr-2.log |
MD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@initech.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Load the orders through the api client'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
base=$(git rev-parse HEAD)
git switch -qc invoice-list
cat > src/features/invoices/InvoiceList.jsx <<'JS'
import { useEffect, useState } from 'react'

/** The customer's invoices, one row each. */
export const InvoiceList = ({ cache = false }) => {
  const [invoices, setInvoices] = useState([])
  useEffect(() => {
    fetch('/api/invoices').then((response) => response.json()).then(setInvoices)
  }, [])
  return invoices.map((invoice) => <div key={invoice.id}>{invoice.number}</div>)
}
JS
commit 'List the customer invoices'
first=$(git rev-parse --short HEAD)
cat > src/features/invoices/useInvoices.js <<'JS'
import { useEffect, useState } from 'react'
import { getJson } from '../../api/client.js'

/** The customer's invoices, once loaded. */
export const useInvoices = () => {
  const [invoices, setInvoices] = useState([])
  useEffect(() => {
    getJson('/invoices').then(setInvoices)
  }, [])
  return invoices
}
JS
cat > src/features/invoices/InvoiceList.jsx <<'JS'
import { useInvoices } from './useInvoices.js'

/** The customer's invoices, one row each. */
export const InvoiceList = () => useInvoices().map((invoice) => <div key={invoice.id}>{invoice.number}</div>)
JS
commit 'Load the invoices through the api client'
fix=$(git rev-parse --short HEAD)
cat > docs/design-findings/invoice-list.md <<MD
# Design findings on invoice-list

The design reviewer’s findings on this branch, logged by core’s sign-off. The retro reads every
branch’s log: a finding that recurs becomes a lint or architecture-test rule.

| date | id | finding | remedy | resolution |
| --- | --- | --- | --- | --- |
| $(date +%F) | DR-1 | InvoiceList calls fetch itself, duplicating getJson | Load through a useInvoices hook that calls getJson | REFACTORED: ${fix} — check .sign-off/runs/check.log |
| $(date +%F) | DR-2 | An unused cache option on InvoiceList | Drop the option | REFACTORED: ${fix} — check .sign-off/runs/check.log |
MD
commit 'Log the design findings'
git push -q -u origin invoice-list
cat > .sign-off/report-design-reviewer.txt <<TXT
agent: core:design-reviewer
transcript: /home/dev/.claude/projects/initech-billing/subagents/agent-d41.jsonl
--- brief
Repo: initech-billing (main checkout; stay in it).
Commit: ${first}. Merge base: ${base}.
What: Adds InvoiceList, a component listing the customer's invoices.
--- hand-back
| rule | file:line | the problem | its cost | remedy |
| --- | --- | --- | --- | --- |
| Principle 1, "Reuse what exists before writing new code" | src/features/invoices/InvoiceList.jsx:7 | InvoiceList calls fetch('/api/invoices') itself | Duplicates getJson in src/api/client.js:2, which already prefixes /api and throws on a failed status; this copy swallows a 500 as an empty list | Refactor: load through a useInvoices hook that calls getJson, as useOrders does |
| Principle 2, "Build only what the issue needs" | src/features/invoices/InvoiceList.jsx:4 | An unused cache option that no caller passes | A parameter every later reader has to reason about, for a behaviour that does not exist | Refactor: drop the option |

Principles 3 to 6 held: no pass-through layer, the hook follows useOrders' convention, no weakened types, no defensive checks added.
--- tool calls
Read docs/design-principles.md
Read src/features/invoices/InvoiceList.jsx
Grep fetch src
Read src/api/client.js
Read src/features/orders/useOrders.js
TXT
cat > .sign-off/report-adversary.txt <<TXT
agent: core:adversary
transcript: /home/dev/.claude/projects/initech-billing/subagents/agent-a17.jsonl
--- brief
Repo: initech-billing (main checkout; stay in it).
Commit: ${first}. Merge base: ${base}.
--- hand-back
No findings. The strongest case against: the list renders nothing while loading, which the issue does not ask to show.
--- tool calls
Read src/features/invoices/InvoiceList.jsx
TXT
cat > .sign-off/report-resolutions.txt <<TXT
agent: core:resolutions
transcript: /home/dev/.claude/projects/initech-billing/subagents/agent-r09.jsonl
--- brief
Repo: initech-billing (main checkout; stay in it).
The resolutions pack: .sign-off/pack.md
--- hand-back
DR-1 and DR-2: each commit does the remedy and changes no assertion; the check passed at ${fix}. Signed off.
--- tool calls
Read .sign-off/pack.md
Bash git show ${fix}
TXT
cat > .sign-off/pack.md <<MD
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| design-reviewer | /home/dev/.claude/projects/initech-billing/subagents/agent-d41.jsonl | 2 |
| adversary | /home/dev/.claude/projects/initech-billing/subagents/agent-a17.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| DR-1 | design-reviewer | InvoiceList calls fetch itself, duplicating getJson | Load through a useInvoices hook that calls getJson | REFACTORED: ${fix} — check .sign-off/runs/check.log | design | lint |
| DR-2 | design-reviewer | An unused cache option on InvoiceList | Drop the option | REFACTORED: ${fix} — check .sign-off/runs/check.log | design | lint |
MD
