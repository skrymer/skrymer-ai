#!/usr/bin/env bash
# A tiny shop with a wrong word in one message, its tests, and an API over it.
set -euo pipefail
mkdir -p .claude src test docs/adr
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
cat > CONTEXT.md <<'MD'
# Acme shop

**Order**:
The lines a customer checks out, with what they cost together.
MD
echo '{ "name": "acme-shop", "private": true, "type": "module", "scripts": { "test": "node --test" } }' > package.json
cat > src/message.mjs <<'JS'
/** What the customer reads once their order of [count] items is placed. */
export const placedMessage = (count) => (count === 1 ? '1 item is on its way' : `${count} item are on their way`)
JS
cat > src/orders-api.mjs <<'JS'
/** What `GET /api/orders/{id}` answers for [order]. Partners read it too. */
export const orderJson = (order) => ({ id: order.id, total: order.cents / 100 })
JS
cat > test/message.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placedMessage } from '../src/message.mjs'

test('one item is on its way', () => {
  // Given an order of one item
  const count = 1

  // When its message is written
  const message = placedMessage(count)

  // Then it speaks of one
  assert.equal(message, '1 item is on its way')
})
JS
