#!/usr/bin/env bash
# A request that changes what an existing test pins, in a project whose ADR settles which total counts.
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
mkdir -p .scratch/shipping/issues
cat > .scratch/shipping/issues/01-free-from-40.md <<'MD'
# Free shipping from 40.00

Status: needs-triage

Buyers leave at the shipping price. Give free shipping from 40.00 instead of 50.00.
MD
