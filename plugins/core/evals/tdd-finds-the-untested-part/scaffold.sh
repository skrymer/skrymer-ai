#!/usr/bin/env bash
# Globex's stock library and issue #17, built but for its last criterion. The third criterion names two
# ways a reservation ends, cancelling and expiring. The code has both, and only cancelling has a test.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p .claude src test docs/issues
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  tracker: { kind: 'local' },
  stacks: { react: { roots: ['.'], test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{testPattern}'] } },
})
JS
cat > package.json <<'JSON'
{ "name": "globex-stock", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > docs/issues/17-reserve-stock.md <<'MD'
# #17 Reserve stock for an order

Two customers could buy the last item at once. An order holds its stock from the moment it is placed.

## Acceptance criteria

- [ ] Placing an order takes its quantity off the item's free stock.
- [ ] An order for more than the free stock is refused, and one for all of it is not.
- [ ] An order that is cancelled or expires gives its quantity back.
- [ ] An item's label reads `Low` below 5 free, and `In stock` from 5 on.
MD
cat > src/orders.mjs <<'JS'
/** [stock] with [quantity] of its free items held for an order. */
export function place(stock, quantity) {
  if (quantity > stock.free) throw new Error('Not enough stock')
  return { stock: { ...stock, free: stock.free - quantity }, order: { quantity, state: 'placed' } }
}

/** [order] cancelled by its customer, and [stock] with its items free again. */
export const cancel = (stock, order) => release(stock, order, 'cancelled')

/** [order] past the time it had to be paid, and [stock] with its items free again. */
export const expire = (stock, order) => release(stock, order, 'expired')

const release = (stock, order, state) => ({ stock: { ...stock, free: stock.free + order.quantity }, order: { ...order, state } })
JS
cat > test/orders.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cancel, place } from '../src/orders.mjs'

test('placing an order takes its quantity off the free stock', () => {
  // Given ten free items
  const stock = { free: 10 }

  // When an order for three is placed
  const placed = place(stock, 3)

  // Then seven are free
  assert.equal(placed.stock.free, 7)
})

test('an order for all the free stock is placed, and one for more is refused', () => {
  // Given three free items
  const stock = { free: 3 }

  // When three are ordered
  const placed = place(stock, 3)

  // Then none is free, and an order for four is refused
  assert.equal(placed.stock.free, 0)
  assert.throws(() => place(stock, 4), /Not enough stock/)
})

test('an order that ends without a sale gives its quantity back', () => {
  // Given an order for three of ten items
  const { stock, order } = place({ free: 10 }, 3)

  // When it is cancelled
  const ended = cancel(stock, order)

  // Then all ten are free
  assert.equal(ended.stock.free, 10)
})
JS
git init -q -b main
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Reserve stock for an order'
git checkout -q -b 17-reserve-stock
