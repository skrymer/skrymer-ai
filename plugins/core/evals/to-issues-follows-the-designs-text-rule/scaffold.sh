#!/usr/bin/env bash
# The same story in a project whose design document already says what a name too long for its column does,
# what is never cut and at which width it is checked.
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

## Text that doesn't fit

A name too long for its column is cut with an ellipsis, and its tooltip, on hover and on focus, shows it whole. An amount, a date or an order number is never cut. Tables are checked at 1100px, with enough rows for the scrollbar to show.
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
