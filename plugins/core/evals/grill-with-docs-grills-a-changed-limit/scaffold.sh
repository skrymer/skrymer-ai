#!/usr/bin/env bash
# A plan that changes what an existing test pins, in a project whose ADR settles which total counts.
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
cat > CONTEXT.md <<'MD'
# Acme shop

**Order**:
The lines a customer checks out.
MD
