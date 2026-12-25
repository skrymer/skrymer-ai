#!/usr/bin/env bash
# A shop's pure rule with two cases, with no test yet. Dependencies are declared, not installed.
set -euo pipefail
mkdir -p src
cat > package.json <<'JSON'
{
  "name": "initech-shop",
  "private": true,
  "type": "module",
  "scripts": { "test": "vitest run" },
  "devDependencies": { "fast-check": "^5.0.1", "jsdom": "^31.0.0", "typescript": "^6.0.0", "vitest": "^5.1.0" }
}
JSON
cat > vite.config.ts <<'TS'
import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { environment: 'jsdom', globals: true } })
TS
cat > src/shipping.ts <<'TS'
export const FREE_FROM_CENTS = 5000
export const SHIPPING_CENTS = 495

/** What shipping an order costs: nothing from 50 euros on. */
export const shippingCents = (totalCents: number) => (totalCents >= FREE_FROM_CENTS ? 0 : SHIPPING_CENTS)
TS
