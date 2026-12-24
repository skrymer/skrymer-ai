#!/usr/bin/env bash
# A story that adds a column of names to a table, in a project whose design document names the narrowest
# width the app supports and says nothing of text that doesn't fit.
set -euo pipefail
mkdir -p .claude docs/epic src/web
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
cat > DESIGN.md <<'MD'
# Acme purchasing design

Buyers work on a laptop. The app supports windows from 1100px wide.

## Numbers

An amount reads with two decimals and the currency after it: "40.00 EUR".
MD
cat > src/web/orders-table.jsx <<'JS'
/** The latest orders, each row's data loaded by the page before it renders: at most 200 rows, in a list that scrolls. */
export const OrdersTable = ({ orders }) => (
  <div style={{ height: 480, overflowY: 'auto' }}>
    <table>
      <thead><tr><th>Order</th><th>Buyer</th><th>Total</th></tr></thead>
      <tbody>{orders.map((order) => <tr key={order.id}><td>{order.id}</td><td>{order.buyer}</td><td>{order.total}</td></tr>)}</tbody>
    </table>
  </div>
)
JS
cat > docs/epic/order-suppliers.md <<'MD'
# Suppliers in the orders table

## User stories

1. As a buyer, I see each order's supplier in a new column of the orders table, by the supplier's registered name. The orders request already answers it as `supplierName`, always filled in.
MD
