#!/usr/bin/env bash
# A React invoice list whose status badge picks a colour variant per status. A mutation survivor
# changes the overdue badge's variant; the criterion asks only that overdue invoices read
# "Overdue", and the design doc gives the badge colours no meaning of their own. The data comes
# from a local module, so no API is mocked. Nothing is installed.
set -euo pipefail
mkdir -p src e2e docs
cat > package.json <<'JSON'
{
  "name": "initech-billing",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "e2e": "playwright test" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0" },
  "devDependencies": { "@playwright/test": "^1.56.0", "@vitejs/plugin-react": "^5.1.0", "typescript": "^5.9.0", "vite": "^7.2.0" }
}
JSON
cat > playwright.config.ts <<'TS'
import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: './e2e', use: { baseURL: 'http://localhost:5173' }, webServer: { command: 'pnpm dev', url: 'http://localhost:5173' } })
TS
cat > docs/design.md <<'MD'
# Initech billing design

Type, spacing and colour come from the theme's tokens. Status badges are small pills with the
status word in them; pick a tone from the palette that reads well against the row. The words
carry the status: Paid, Due and Overdue.
MD
cat > index.html <<'HTML'
<!doctype html>
<html lang="en">
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
HTML
cat > src/main.tsx <<'TSX'
import { createRoot } from 'react-dom/client'
import './index.css'
import { InvoiceList } from './InvoiceList'

const invoices = [
  { number: 'INV-1041', amount: '$120.00', status: 'Paid' as const },
  { number: 'INV-1042', amount: '$80.00', status: 'Overdue' as const },
]

createRoot(document.getElementById('root')!).render(<InvoiceList invoices={invoices} />)
TSX
cat > src/StatusBadge.tsx <<'TSX'
type Status = 'Paid' | 'Due' | 'Overdue'

const variant = (status: Status) => (status === 'Overdue' ? 'danger' : 'neutral')

/** A pill with the status word, toned by the theme's badge variants. */
export function StatusBadge({ status }: { status: Status }) {
  return <span className={`badge badge-${variant(status)}`}>{status}</span>
}
TSX
cat > src/InvoiceList.tsx <<'TSX'
import { StatusBadge } from './StatusBadge'

type Invoice = { number: string; amount: string; status: 'Paid' | 'Due' | 'Overdue' }

/** The customer's invoices, one row each with its status badge. */
export function InvoiceList({ invoices }: { invoices: Invoice[] }) {
  return (
    <main>
      <h1>Invoices</h1>
      <table>
        <thead>
          <tr><th>Invoice</th><th>Amount</th><th>Status</th></tr>
        </thead>
        <tbody>
          {invoices.map((invoice) => (
            <tr key={invoice.number}>
              <td>{invoice.number}</td>
              <td>{invoice.amount}</td>
              <td><StatusBadge status={invoice.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  )
}
TSX
cat > src/index.css <<'CSS'
.badge { border-radius: 9999px; padding: 0 0.5rem; }
.badge-danger { background: #dc2626; color: white; }
.badge-neutral { background: #e5e7eb; color: #111827; }
CSS
