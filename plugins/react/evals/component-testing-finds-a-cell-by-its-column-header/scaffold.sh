#!/usr/bin/env bash
# A tiny Vite + React app with an orders table, a test-utilities file and no tests yet. Its columns sit in a fixed order a
# test could read by position. Dependencies are declared, not installed.
set -euo pipefail
mkdir -p src
cat > package.json <<'JSON'
{
  "name": "initech-orders",
  "private": true,
  "type": "module",
  "scripts": { "test": "vitest run" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0" },
  "devDependencies": {
    "@testing-library/jest-dom": "^6.9.0",
    "@testing-library/react": "^16.3.0",
    "@testing-library/user-event": "^14.6.0",
    "@types/react": "^19.2.0",
    "@vitejs/plugin-react": "^5.1.0",
    "jsdom": "^27.0.0",
    "typescript": "^5.9.0",
    "vitest": "^4.0.0"
  }
}
JSON
cat > vite.config.ts <<'TS'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({ plugins: [react()], test: { environment: 'jsdom', globals: true, setupFiles: ['src/setup-tests.ts'] } })
TS
cat > src/setup-tests.ts <<'TS'
import '@testing-library/jest-dom/vitest'
TS
cat > src/test-utils.tsx <<'TSX'
import { render, type RenderOptions } from '@testing-library/react'
import { StrictMode, type ReactElement, type ReactNode } from 'react'

function Providers({ children }: { children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>
}

/** Renders [ui] inside the app's providers. */
export function renderWithProviders(ui: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) {
  return render(ui, { wrapper: Providers, ...options })
}
TSX
cat > src/OrderTable.tsx <<'TSX'
export type Order = { id: string; customer: string; status: 'Open' | 'Shipped'; totalCents: number }

const euros = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })

/** The orders, one row each: the order number, its customer, its status and its total. */
export function OrderTable({ orders }: { orders: Order[] }) {
  return (
    <table aria-label="Orders">
      <thead>
        <tr>
          <th scope="col">Order</th>
          <th scope="col">Customer</th>
          <th scope="col">Status</th>
          <th scope="col">Total</th>
        </tr>
      </thead>
      <tbody>
        {orders.map((order) => (
          <tr key={order.id}>
            <td>{order.id}</td>
            <td>{order.customer}</td>
            <td>{order.status}</td>
            <td>{euros.format(order.totalCents / 100)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
TSX
