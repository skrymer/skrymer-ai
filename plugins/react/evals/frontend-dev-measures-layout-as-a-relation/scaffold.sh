#!/usr/bin/env bash
# A tiny Vite + React invoices page with a fixed action bar for phones, a design doc giving the
# bar's pixel size, and Playwright set up with no specs yet. Dependencies are declared, not installed.
set -euo pipefail
mkdir -p src e2e docs
cat > package.json <<'JSON'
{
  "name": "initech-invoices",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "test": "vitest run", "test:e2e": "playwright test" },
  "dependencies": { "react": "^19.3.1", "react-dom": "^19.3.1" },
  "devDependencies": {
    "@playwright/test": "1.65.2",
    "@testing-library/jest-dom": "8.0.0",
    "@testing-library/react": "16.3.3",
    "@types/react": "^19",
    "@vitejs/plugin-react": "^6",
    "jsdom": "31.0.1",
    "typescript": "~6.0.2",
    "vite": "^8",
    "vitest": "5.1.2"
  }
}
JSON
cat > playwright.config.ts <<'TS'
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: 'http://localhost:5173' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: { command: 'pnpm dev', url: 'http://localhost:5173', reuseExistingServer: !process.env.CI },
})
TS
cat > docs/DESIGN.md <<'MD'
# Initech invoices design

## Action bar (phones)

A bar fixed to the bottom of the screen on phones, holding "New invoice" and "Export". It is 56px
tall and spans the full 412px width of the reference device, with 16px side padding.
MD
cat > src/InvoicesPage.tsx <<'TSX'
const invoices = Array.from({ length: 30 }, (_, i) => ({ id: `INV-${1001 + i}`, customer: `Customer ${i + 1}` }))

/** The invoice list, with a fixed action bar on phones; the list's bottom padding keeps its last row clear of the bar. */
export function InvoicesPage() {
  return (
    <main>
      <h1>Invoices</h1>
      <ul aria-label="Invoices" className="pb-16">
        {invoices.map((invoice) => (
          <li key={invoice.id}>
            {invoice.id} · {invoice.customer}
          </li>
        ))}
      </ul>
      <nav aria-label="Invoice actions" className="fixed inset-x-0 bottom-0 h-14 px-4 md:hidden">
        <button type="button">New invoice</button>
        <button type="button">Export</button>
      </nav>
    </main>
  )
}
TSX
