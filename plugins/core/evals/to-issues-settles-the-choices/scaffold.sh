#!/usr/bin/env bash
# An epic whose first story changes what an existing test pins and asks for a weight nobody said how to
# show, beside a design document and an ADR that settle two other choices, and a story with no choice.
set -euo pipefail
mkdir -p .claude docs/adr src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
cat > DESIGN.md <<'MD'
# Acme shop design

## Numbers

An amount reads with two decimals and the currency after it: "40.00 EUR".
MD
cat > docs/adr/0001-shipping-is-priced-on-the-net-total.md <<'MD'
# Shipping is priced on the net total

Shipping is priced on the order's total before tax, never after it.
MD
cat > src/shipping.mjs <<'JS'
/** What shipping an order costs, in cents: free from 50.00 before tax, else 4.95. */
export const shippingCents = ({ netCents }) => (netCents >= 5_000 ? 0 : 495)
JS
cat > test/shipping.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shippingCents } from '../src/shipping.mjs'

test('an order under 50.00 pays shipping', () => {
  assert.equal(shippingCents({ netCents: 4_500 }), 495)
})
JS
mkdir -p docs/epic src/web
cat > src/web/order-page.jsx <<'JS'
import { useOrder } from './use-order.js'

/** The order page, on one request: `GET /api/orders/:id`. It says "4.95" by its own copy of the price. */
export const OrderPage = ({ id }) => {
  const { order } = useOrder(id)
  return <main><h1>Order {id}</h1>{order.netCents < 5_000 && <p>{495 / 100} EUR shipping</p>}</main>
}
JS
cat > docs/epic/shipping.md <<'MD'
# Cheaper shipping

## User stories

1. As a buyer, I get free shipping from 40.00 instead of 50.00, and the order page shows the shipping cost and the parcel's weight, which the API gives in grams.
2. As a developer, I find the shipping prices in one module: today `495` is written in two files.
MD
