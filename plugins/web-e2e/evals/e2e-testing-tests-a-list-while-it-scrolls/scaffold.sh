#!/usr/bin/env bash
# A React suppliers page: a heading row above a list that scrolls on its own, both laid out on one grid,
# so the list's scrollbar shifts its cells from under their headings. The three baseline suppliers don't
# fill the list, so with them the columns line up. Nothing is installed.
set -euo pipefail
mkdir -p src e2e/support test/mocks/handlers
cat > package.json <<'JSON'
{
  "name": "initech-purchasing",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "test:e2e": "playwright test" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0" },
  "devDependencies": { "@msw/playwright": "^0.6.0", "@playwright/test": "^1.56.0", "@vitejs/plugin-react": "^5.1.0", "msw": "^3.0.1", "typescript": "^5.9.0", "vite": "^7.2.0" }
}
JSON
cat > playwright.config.ts <<'TS'
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://localhost:5173' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } } },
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
cat > src/main.tsx <<'TSX'
import { createRoot } from 'react-dom/client'
import './index.css'
import { Suppliers } from './Suppliers'

createRoot(document.getElementById('root')!).render(<Suppliers />)
TSX
cat > src/Suppliers.tsx <<'TSX'
import { useEffect, useState } from 'react'

export type Supplier = { id: string; name: string; country: string; openOrders: number }

/** Every supplier in a list that scrolls under its headings. */
export function Suppliers() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  useEffect(() => {
    fetch('/api/suppliers').then((response) => response.json()).then(setSuppliers)
  }, [])

  return (
    <main>
      <h1>Suppliers</h1>
      <div role="table" aria-label="Suppliers">
        <div role="row" className="row">
          <span role="columnheader">Name</span>
          <span role="columnheader">Country</span>
          <span role="columnheader">Open orders</span>
        </div>
        <div role="rowgroup" className="rows" tabIndex={0}>
          {suppliers.map((supplier) => (
            <div role="row" className="row" key={supplier.id}>
              <span role="cell">{supplier.name}</span>
              <span role="cell">{supplier.country}</span>
              <span role="cell">{supplier.openOrders}</span>
            </div>
          ))}
        </div>
      </div>
    </main>
  )
}
TSX
cat > src/index.css <<'CSS'
.row { display: grid; grid-template-columns: 2fr 1fr 1fr; height: 40px; }
.rows { height: 480px; overflow-y: auto; }
CSS
cat > test/mocks/handlers/suppliers.ts <<'TS'
import { http, HttpResponse } from 'msw'

/** The baseline suppliers every test starts from. */
export const baselineSuppliers = [
  { id: 's-1', name: 'Acme Paper', country: 'Denmark', openOrders: 2 },
  { id: 's-2', name: 'Globex Toner', country: 'Sweden', openOrders: 0 },
  { id: 's-3', name: 'Hooli Desks', country: 'Norway', openOrders: 7 },
]

export const supplierHandlers = [http.get('*/api/suppliers', () => HttpResponse.json(baselineSuppliers))]
TS
cat > test/mocks/handlers/index.ts <<'TS'
import { supplierHandlers } from './suppliers'

export const handlers = [...supplierHandlers]
TS
cat > e2e/support/network.ts <<'TS'
import { expect, test as base } from '@playwright/test'
import { defineNetworkFixture, type NetworkFixture } from '@msw/playwright'
import { handlers } from '../../test/mocks/handlers'

// Every mocked spec imports this test, so the browser's API calls are answered by the shared handlers.
export const test = base.extend<{ network: NetworkFixture }>({
  network: [
    async ({ context }, use) => {
      const network = defineNetworkFixture({ context, handlers })
      await network.enable()
      await use(network)
      await network.disable()
    },
    { auto: true },
  ],
})
export { expect }
TS
