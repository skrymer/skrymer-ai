#!/usr/bin/env bash
# A React app with a home page and an Invoices page reached from the navigation. The Invoices
# page's component tests already pin its empty, error and status states, and no e2e spec exists
# yet. The data comes from a local module, so no API is mocked. Nothing is installed.
set -euo pipefail
mkdir -p src e2e
cat > package.json <<'JSON'
{
  "name": "initech-billing",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "test": "vitest run", "e2e": "playwright test" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0", "react-router": "^7.9.0" },
  "devDependencies": { "@playwright/test": "^1.56.0", "@testing-library/jest-dom": "^6.9.0", "@testing-library/react": "^16.3.0", "@vitejs/plugin-react": "^5.1.0", "jsdom": "^27.0.0", "typescript": "^5.9.0", "vite": "^7.2.0", "vitest": "^4.0.0" }
}
JSON
cat > playwright.config.ts <<'TS'
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://localhost:5173' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: { command: 'pnpm dev', url: 'http://localhost:5173' },
})
TS
cat > index.html <<'HTML'
<!doctype html>
<html lang="en">
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
HTML
cat > src/data.ts <<'TS'
export type Invoice = { number: string; amount: string; status: 'Paid' | 'Due' | 'Overdue' }

/** The demo customer's invoices, as the billing API would answer them. */
export const loadInvoices = async (): Promise<Invoice[]> => [
  { number: 'INV-1041', amount: '$120.00', status: 'Paid' },
  { number: 'INV-1042', amount: '$80.00', status: 'Overdue' },
  { number: 'INV-1043', amount: '$45.50', status: 'Due' },
]
TS
cat > src/main.tsx <<'TSX'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Route, Routes } from 'react-router'
import { loadInvoices } from './data'
import { Invoices } from './Invoices'

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <nav aria-label="Main">
      <Link to="/">Home</Link> <Link to="/invoices">Invoices</Link>
    </nav>
    <Routes>
      <Route path="/" element={<h1>Welcome back</h1>} />
      <Route path="/invoices" element={<Invoices load={loadInvoices} />} />
    </Routes>
  </BrowserRouter>,
)
TSX
cat > src/Invoices.tsx <<'TSX'
import { useEffect, useState } from 'react'
import type { Invoice } from './data'

/** The customer's invoices: one row each with its status, an empty message, or a load error. */
export function Invoices({ load }: { load: () => Promise<Invoice[]> }) {
  const [invoices, setInvoices] = useState<Invoice[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    load().then(setInvoices, () => setFailed(true))
  }, [load])

  if (failed) return <p role="alert">Couldn't load your invoices</p>
  if (!invoices) return <p>Loading…</p>
  return (
    <main>
      <h1>Invoices</h1>
      {invoices.length === 0 ? (
        <p>No invoices yet</p>
      ) : (
        <table>
          <thead>
            <tr><th>Invoice</th><th>Amount</th><th>Status</th></tr>
          </thead>
          <tbody>
            {invoices.map((invoice) => (
              <tr key={invoice.number}>
                <td>{invoice.number}</td>
                <td>{invoice.amount}</td>
                <td><span className={invoice.status === 'Overdue' ? 'badge badge-danger' : 'badge'}>{invoice.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  )
}
TSX
cat > src/Invoices.test.tsx <<'TSX'
import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { Invoices } from './Invoices'

describe('Invoices', () => {
  it('lists each invoice with its status', async () => {
    // Given two invoices, one overdue
    render(<Invoices load={async () => [{ number: 'INV-1', amount: '$1.00', status: 'Paid' }, { number: 'INV-2', amount: '$2.00', status: 'Overdue' }]} />)

    // When the list has loaded
    const row = await screen.findByRole('row', { name: /INV-2/ })

    // Then each row shows its status
    expect(within(row).getByText('Overdue')).toBeVisible()
    expect(within(screen.getByRole('row', { name: /INV-1/ })).getByText('Paid')).toBeVisible()
  })

  it('says so when there are no invoices', async () => {
    // Given no invoices
    render(<Invoices load={async () => []} />)

    // When the list has loaded
    const message = await screen.findByText('No invoices yet')

    // Then the empty message shows
    expect(message).toBeVisible()
  })

  it('says so when the invoices fail to load', async () => {
    // Given a load that fails
    render(<Invoices load={() => Promise.reject(new Error('503'))} />)

    // When the load has failed
    const alert = await screen.findByRole('alert')

    // Then the error message shows
    expect(alert).toHaveTextContent("Couldn't load your invoices")
  })
})
TSX
