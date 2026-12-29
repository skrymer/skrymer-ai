#!/usr/bin/env bash
# A shop's order list that shows a table or cards by the window's width, whose one test has crashed since it reads
# matchMedia, which jsdom lacks. Dependencies are declared, not installed.
set -euo pipefail
mkdir -p src test
cat > package.json <<'JSON'
{
  "name": "initech-shop",
  "private": true,
  "type": "module",
  "scripts": { "test": "vitest run" },
  "dependencies": { "react": "^19.0.0", "react-dom": "^19.0.0" },
  "devDependencies": {
    "@testing-library/jest-dom": "^8.0.0",
    "@testing-library/react": "^16.3.0",
    "@testing-library/user-event": "^14.6.0",
    "@types/react": "^19.0.0",
    "jsdom": "^31.0.0",
    "typescript": "^6.0.0",
    "vitest": "^5.1.0"
  }
}
JSON
cat > vite.config.ts <<'TS'
import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { environment: 'jsdom', globals: true, setupFiles: ['./test/setup.ts'] } })
TS
cat > test/setup.ts <<'TS'
import '@testing-library/jest-dom/vitest'
import { configure } from '@testing-library/react'

configure({ reactStrictMode: true })
TS
cat > src/useIsNarrow.ts <<'TS'
import { useEffect, useState } from 'react'

const NARROW = '(max-width: 767px)'

/** Whether the window is too narrow for a table, kept up to date as it is resized. */
export function useIsNarrow() {
  const [isNarrow, setIsNarrow] = useState(() => window.matchMedia(NARROW).matches)
  useEffect(() => {
    const query = window.matchMedia(NARROW)
    const update = () => setIsNarrow(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return isNarrow
}
TS
cat > src/OrderList.tsx <<'TSX'
import { useIsNarrow } from './useIsNarrow'

export type Order = { id: string; customer: string; total: string }

/** The orders: a table in a wide window, a list of cards in a narrow one. */
export function OrderList({ orders }: { orders: Order[] }) {
  const isNarrow = useIsNarrow()
  if (isNarrow) {
    return (
      <ul aria-label="Orders">
        {orders.map((order) => (
          <li key={order.id}>
            {order.customer}: {order.total}
          </li>
        ))}
      </ul>
    )
  }
  return (
    <table aria-label="Orders">
      <thead>
        <tr>
          <th scope="col">Customer</th>
          <th scope="col">Total</th>
        </tr>
      </thead>
      <tbody>
        {orders.map((order) => (
          <tr key={order.id}>
            <td>{order.customer}</td>
            <td>{order.total}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
TSX
cat > src/OrderList.test.tsx <<'TSX'
import { render, screen } from '@testing-library/react'
import { OrderList } from './OrderList'

it('shows each order with its total', () => {
  // Given one order
  const orders = [{ id: 'A-1', customer: 'Hooli', total: '€42.00' }]

  // When the list is shown
  render(<OrderList orders={orders} />)

  // Then it has the customer beside the total
  expect(screen.getByRole('row', { name: 'Hooli €42.00' })).toBeVisible()
})
TSX
