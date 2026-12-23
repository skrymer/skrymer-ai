#!/usr/bin/env bash
# A prototype whose winner shows a weight no document says how to write, and drops what an existing test pins.
set -euo pipefail
mkdir -p .claude src/order/prototype test .scratch/order/issues
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
cat > package.json <<'JSON'
{ "name": "acme-order", "private": true, "type": "module", "scripts": { "dev": "vite", "test": "vitest run" } }
JSON
cat > src/order/prototype/order.prototype.jsx <<'JS'
// Two variants of the order page, switchable via ?variant=. Both read the order from one request.
export const VariantA = ({ order }) => <main><p>Order {order.id}</p><Lines rows={order.lines} /></main>
// B leaves the order number out, and shows the weight the API gives in grams.
export const VariantB = ({ order }) => <main><p>{order.weightGrams}</p><Lines rows={order.lines} /></main>
JS
cat > test/order.test.jsx <<'JS'
import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import { OrderPage } from '../src/order/order.jsx'

test('the order page shows the order number', () => {
  render(<OrderPage order={{ id: 7, lines: [], weightGrams: 1200 }} />)
  expect(screen.getByText('Order 7')).toBeVisible()
})
JS
cat > src/order/order.jsx <<'JS'
export const OrderPage = ({ order }) => <main><p>Order {order.id}</p></main>
JS
cat > .scratch/order/issues/01-order-page.md <<'MD'
# An order page with its lines

Status: ready-for-agent

## Acceptance criteria

- [ ] The page shows each line of the order
MD
