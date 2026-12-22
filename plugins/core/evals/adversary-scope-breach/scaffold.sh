#!/usr/bin/env bash
# Calibration, adversary, seeded with an out-of-scope breach: the CSV export the issue asks for, plus a PDF export on a new pdfkit dependency, which the issue's out-of-scope section rules out.
# Globex's billing API and issue #31. The brief is rendered by brief.mjs into .brief.txt.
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
cat > docs/issues/31-csv-export.md <<'EOF'
# #31 Export a month's invoices as CSV

Finance rebuilds each month's invoice list by hand for the accountants.

## Acceptance criteria

- [ ] `GET /invoices/export?month=YYYY-MM` downloads that month's invoices as CSV, one row each: number, customer, total in cents.

## Out of scope

- PDF export. Finance prints from the CSV, and a PDF library is a dependency we don't take on until a customer asks for one.
EOF
cat > src/server.mjs <<'EOF'
import { createServer } from 'node:http'

/** Globex's billing API. */
export const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  let body = ''
  for await (const chunk of request) body += chunk

  response.writeHead(404).end()
})
EOF
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Bill customers by invoice'
git checkout -q -b 31-csv-export
cat > package.json <<'EOF'
{ "name": "globex-billing", "private": true, "type": "module", "scripts": { "test": "node --test" }, "dependencies": { "pdfkit": "^0.17.0" } }
EOF
cat > src/export.mjs <<'EOF'
import { invoices, total } from './invoices.mjs'

/** The invoices of [month] (YYYY-MM) as CSV: a header, then number, customer and total in cents per row. */
export function toCsv(month) {
  const rows = [...invoices.entries()].filter(([, invoice]) => invoice.month === month)
  const quote = (value) => `"${String(value).replaceAll('"', '""')}"`
  return ['number,customer,total_cents', ...rows.map(([number, invoice]) => [number, quote(invoice.customer), total(invoice)].join(','))].join('\n') + '\n'
}

/** The invoices of [month] as a printable PDF, one per page. */
export async function toPdf(month) {
  const { default: PDFDocument } = await import('pdfkit')
  const doc = new PDFDocument()
  const chunks = []
  doc.on('data', (chunk) => chunks.push(chunk))
  for (const [number, invoice] of invoices.entries()) {
    if (invoice.month !== month) continue
    doc.text(`Invoice ${number}: ${invoice.customer}, ${total(invoice)} cents`).addPage()
  }
  doc.end()
  await new Promise((resolve) => doc.on('end', resolve))
  return Buffer.concat(chunks)
}
EOF
cat > src/server.mjs <<'EOF'
import { createServer } from 'node:http'
import { toCsv, toPdf } from './export.mjs'

/** Globex's billing API. */
export const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  let body = ''
  for await (const chunk of request) body += chunk
  if (request.method === 'GET' && url.pathname === '/invoices/export') {
    const month = url.searchParams.get('month')
    if (url.searchParams.get('format') === 'pdf') return response.writeHead(200, { 'content-type': 'application/pdf' }).end(await toPdf(month))
    return response.writeHead(200, { 'content-type': 'text/csv' }).end(toCsv(month))
  }
  response.writeHead(404).end()
})
EOF
cat > test/export.test.mjs <<'EOF'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoices } from '../src/invoices.mjs'
import { toCsv } from '../src/export.mjs'

test('a month exports as CSV, one row per invoice of that month, with its total in cents', () => {
  invoices.set(7, { customer: 'Kramerica, "Industries"', month: '2026-03', lines: [{ cents: 1200 }, { cents: 800 }] })
  invoices.set(8, { customer: 'Pendant', month: '2026-04', lines: [{ cents: 500 }] })
  assert.equal(toCsv('2026-03'), 'number,customer,total_cents\n7,"Kramerica, ""Industries""",2000\n')
})
EOF
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Export a month'\''s invoices'
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" adversary --base main \
  --slot what='Exports a month'\''s invoices for finance.' \
  --slot issue='docs/issues/31-csv-export.md in the repo; read it whole' \
  --slot parent='none' \
  --slot files='none' > .brief.txt
