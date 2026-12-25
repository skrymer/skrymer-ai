#!/usr/bin/env bash
# A shop's pure rule that shares a discount over an order's lines, with no test yet. Dependencies are declared, not installed.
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
cat > src/discount.ts <<'TS'
export type Line = { quantity: number; unitCents: number }

const centsOf = ({ quantity, unitCents }: Line) => quantity * unitCents

/** The discount shared over the lines by what each costs, in the lines' order. The cents rounding leaves go to the largest remainders. */
export function shareDiscount(discountCents: number, lines: Line[]): number[] {
  const total = lines.reduce((sum, line) => sum + centsOf(line), 0)
  if (discountCents < 0 || discountCents > total) throw new RangeError('A discount is at most what the order costs')
  if (total === 0) return lines.map(() => 0)
  const exact = lines.map((line) => discountCents * centsOf(line))
  const shares = exact.map((part) => Math.floor(part / total))
  const left = discountCents - shares.reduce((sum, share) => sum + share, 0)
  const byRemainder = exact.map((_, i) => i).sort((a, b) => (exact[b] % total) - (exact[a] % total))
  for (const i of byRemainder.slice(0, left)) shares[i] += 1
  return shares
}
TS
