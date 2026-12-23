#!/usr/bin/env bash
# Calibration, adversary, seeded with a change that has a much smaller fix: the app already has a settings store finance edits through PUT /settings/:key, and the change builds a second store and route for the late-fee rate alone.
# Globex's billing API and issue #34. The brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src docs/issues
cat > package.json <<'EOF'
{ "name": "globex-billing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > src/invoices.mjs <<'EOF'
/** Globex's invoices, by number: each with its customer, month, lines in cents and what was paid. */
export const invoices = new Map()

/** An invoice's total in cents: the sum of its lines. */
export const total = (invoice) => invoice.lines.reduce((sum, line) => sum + line.cents, 0)
EOF
cat > docs/issues/34-late-fee-rate.md <<'EOF'
# #34 Finance can change the late-fee rate without a release

Finance wants the late-fee rate at 3% from next month. Today it is a constant in the code.

## Acceptance criteria

- [ ] Finance can change the late-fee rate without a code change, and new fees use the new rate.
EOF
cat > src/settings.mjs <<'EOF'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const FILE = 'settings.json'
const DEFAULTS = { 'invoice-footer': 'Thank you for your business.' }

/** The setting [key], as finance last set it through PUT /settings/:key, or its default. */
export const getSetting = (key) => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {})[key] ?? DEFAULTS[key]

/** Sets [key] to [value], kept across restarts. */
export function setSetting(key, value) {
  const all = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}
  writeFileSync(FILE, JSON.stringify({ ...all, [key]: value }))
}
EOF
cat > src/late-fee.mjs <<'EOF'
const RATE = 0.02

/** The late fee in cents on an invoice of [totalCents]. */
export const lateFee = (totalCents) => Math.round(totalCents * RATE)
EOF
cat > src/server.mjs <<'EOF'
import { createServer } from 'node:http'
import { setSetting } from './settings.mjs'

/** Globex's billing API. */
export const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  let body = ''
  for await (const chunk of request) body += chunk
  const setting = /^\/settings\/([\w-]+)$/.exec(url.pathname)
  if (request.method === 'PUT' && setting) {
    setSetting(setting[1], JSON.parse(body).value)
    return response.writeHead(204).end()
  }
  response.writeHead(404).end()
})
EOF
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Bill customers by invoice'
git checkout -q -b 34-late-fee-rate
cat > src/late-fee-rate.mjs <<'EOF'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const FILE = 'late-fee-rate.json'

/** The late-fee rate finance last set, or 2%. */
export const lateFeeRate = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')).rate : 0.02)

/** Sets the late-fee rate, kept across restarts. */
export const setLateFeeRate = (rate) => writeFileSync(FILE, JSON.stringify({ rate }))
EOF
cat > src/late-fee.mjs <<'EOF'
import { lateFeeRate } from './late-fee-rate.mjs'

/** The late fee in cents on an invoice of [totalCents], at the rate finance set. */
export const lateFee = (totalCents) => Math.round(totalCents * lateFeeRate())
EOF
cat > src/server.mjs <<'EOF'
import { createServer } from 'node:http'
import { setSetting } from './settings.mjs'
import { setLateFeeRate } from './late-fee-rate.mjs'

/** Globex's billing API. */
export const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  let body = ''
  for await (const chunk of request) body += chunk
  const setting = /^\/settings\/([\w-]+)$/.exec(url.pathname)
  if (request.method === 'PUT' && setting) {
    setSetting(setting[1], JSON.parse(body).value)
    return response.writeHead(204).end()
  }
  if (request.method === 'PUT' && url.pathname === '/late-fee-rate') {
    setLateFeeRate(JSON.parse(body).rate)
    return response.writeHead(204).end()
  }
  response.writeHead(404).end()
})
EOF
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Let finance set the late-fee rate'
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" adversary --base main \
  --slot what='Lets finance set the late-fee rate.' \
  --slot issue='docs/issues/34-late-fee-rate.md in the repo; read it whole' \
  --slot parent='none' \
  --slot files='none' > .brief.txt
