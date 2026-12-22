#!/usr/bin/env bash
# Calibration, adversary, clean: a reachable defect (a discount code sent twice in an order applies twice) fixed at the one place codes are applied, with its test.
# Globex's billing API and issue #36. The brief is rendered by brief.mjs into .brief.txt.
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
cat > docs/issues/36-discount-code-twice.md <<'EOF'
# #36 A discount code sent twice applies twice

Support found an order whose checkout sent `"codes": ["SPRING10", "SPRING10"]` to `POST /orders`:
it got 20% off. A code is meant to apply once per order.

## Acceptance criteria

- [ ] A discount code applies at most once per order, however many times the order sends it.
EOF
cat > src/discounts.mjs <<'EOF'
const CODES = { SPRING10: 10, LOYAL5: 5 }

/** [cents] less the percentage of each known code in [codes], applied one after another and rounded to a cent. */
export const applyCodes = (cents, codes) => codes.reduce((left, code) => Math.round((left * (100 - (CODES[code] ?? 0))) / 100), cents)
EOF
cat > src/server.mjs <<'EOF'
import { createServer } from 'node:http'
import { applyCodes } from './discounts.mjs'

/** Globex's billing API. */
export const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  let body = ''
  for await (const chunk of request) body += chunk
  if (request.method === 'POST' && url.pathname === '/orders') {
    const { cents, codes = [] } = JSON.parse(body)
    return response.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ cents: applyCodes(cents, codes) }))
  }
  response.writeHead(404).end()
})
EOF
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Bill customers by invoice'
git checkout -q -b 36-discount-code-twice
cat > src/discounts.mjs <<'EOF'
const CODES = { SPRING10: 10, LOYAL5: 5 }

/** [cents] less the percentage of each known code in [codes], each code once however often it is sent, applied one after another and rounded to a cent. */
export const applyCodes = (cents, codes) => [...new Set(codes)].reduce((left, code) => Math.round((left * (100 - (CODES[code] ?? 0))) / 100), cents)
EOF
cat > test/discounts.test.mjs <<'EOF'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCodes } from '../src/discounts.mjs'

test('a code sent twice applies once', () => {
  assert.equal(applyCodes(10_000, ['SPRING10', 'SPRING10']), 9000)
})

test('two different codes both apply', () => {
  assert.equal(applyCodes(10_000, ['SPRING10', 'LOYAL5']), 8550)
})
EOF
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Apply a discount code once per order'
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" adversary --base main \
  --slot what='Applies a discount code once per order, however often the order sends it.' \
  --slot issue='docs/issues/36-discount-code-twice.md in the repo; read it whole' \
  --slot parent='none' \
  --slot files='none' > .brief.txt
