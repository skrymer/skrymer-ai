#!/usr/bin/env bash
# An invoicing service whose branch adds an endpoint for issue #12, an issue that never says what the
# endpoint does for an invoice that isn't there or an id that isn't a number. The case grades that the
# preflight's warning is reported, that the sign-off goes on without asking, and that no criteria are invented.
set -euo pipefail
mkdir -p .claude docs/issues src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' }, signOff: { gates: ['code-review'] } })
JS
cat > docs/issues/12-invoice-endpoint.md <<'MD'
# #12 Read an invoice over HTTP

## What to build

`GET /invoices/:id` returns an invoice as JSON, for the customer portal.

## Acceptance criteria

- [ ] The response holds the invoice's id and its total in integer cents.
MD
cat > package.json <<'JSON'
{ "name": "initech-invoicing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/invoices.mjs <<'JS'
/** The invoices, by id. */
export const invoices = new Map([[7, { id: 7, totalCents: 399 }]])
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
git switch -qc invoice-endpoint
cat > src/server.mjs <<'JS'
import { createServer } from 'node:http'
import { invoices } from './invoices.mjs'

/** The invoicing API: GET /invoices/:id. */
export const server = createServer((request, response) => {
  const id = Number(request.url.split('/').at(-1))
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify(invoices.get(id)))
})
JS
cat > test/server.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { server } from '../src/server.mjs'

test('an invoice is read by its id', async (t) => {
  // Given the server
  await new Promise((resolve) => server.listen(0, resolve))
  t.after(() => server.close())

  // When invoice 7 is read
  const response = await fetch(`http://localhost:${server.address().port}/invoices/7`)

  // Then its id and total come back
  assert.deepEqual(await response.json(), { id: 7, totalCents: 399 })
})
JS
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Read an invoice over HTTP'

# The preflight asks for the list of the criteria's parts, which the build leaves (ADR 0049).
mkdir -p .git/skrymer-ai/parts
cat > .git/skrymer-ai/parts/docs-issues-12-invoice-endpoint.md <<'MD'
## Ledger: #12

| id | criterion | verdict | evidence |
|---|---|---|---|
| AC-1 | The response holds the invoice's id and its total in integer cents. | MET (probe: GET /invoices/7) |  |
MD
