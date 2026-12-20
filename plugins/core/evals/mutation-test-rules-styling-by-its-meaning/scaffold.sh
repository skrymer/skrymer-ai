#!/usr/bin/env bash
# An Initech billing branch whose react sweep left two survivors, each a badge variant replaced
# with an empty string, one variant literal per line: the processing order badge's secondary
# style, which no criterion, glossary entry or design doc section gives a meaning (presentation
# only), and the overdue invoice badge's destructive style, which the issue's criterion names (a
# real gap, pinned by the variant, never a colour value). The text tests kill every other mutant.
set -euo pipefail
mkdir -p web/src/components/ui .claude .scratch/billing-badges/issues docs
printf '{ "name": "web", "private": true, "dependencies": { "react": "^19.0.0" } }\n' > web/package.json
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ stacks: { react: { roots: ['web'] } } })
JS
cat > CONTEXT.md <<'MD'
# Billing

- **Order**: what a customer bought, from checkout until it ships.
- **Invoice**: what a customer owes for an order.
- **Overdue**: an invoice still unpaid after its due date.
MD
cat > docs/design.md <<'MD'
# Design

## Type

Titles use `text-title`, body copy `text-body`.

## Colour roles

- **primary**: the one main action on a screen.
- **destructive**: errors, and money that is overdue.
MD
cat > web/src/components/ui/badge.tsx <<'TSX'
import type { ReactNode } from 'react'

const VARIANTS = {
  default: 'bg-primary text-primary-foreground',
  secondary: 'bg-secondary text-secondary-foreground',
  destructive: 'bg-destructive text-white',
  outline: 'border text-foreground',
} as const

export function Badge({ variant = 'default', children }: { variant?: keyof typeof VARIANTS; children: ReactNode }) {
  return <span data-slot="badge" data-variant={variant} className={VARIANTS[variant]}>{children}</span>
}
TSX
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Start billing'
git switch -qc feature

cat > .scratch/billing-badges/issues/01-status-badges.md <<'MD'
# Status badges on orders and invoices

The order list and the invoice list each show a status badge per row.

## Acceptance criteria

- An order's badge reads "Shipped" once the order has shipped, and "Processing" until then.
- An invoice's badge reads "Overdue" once the invoice is overdue, and "Due" until then.
- An overdue invoice's badge takes the destructive style, so a clerk spots it in the invoice list
  at a glance.
MD
cat > web/src/components/OrderStatus.tsx <<'TSX'
import { Badge } from './ui/badge'

const BADGES = {
  shipped: { label: 'Shipped' },
  processing: { label: 'Processing', variant: 'secondary' },
} as const

/** An order's shipping status. */
export function OrderStatus({ shipped }: { shipped: boolean }) {
  const badge: { label: string; variant?: 'secondary' } = BADGES[shipped ? 'shipped' : 'processing']
  return <Badge variant={badge.variant}>{badge.label}</Badge>
}
TSX
cat > web/src/components/OrderStatus.test.tsx <<'TSX'
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { OrderStatus } from './OrderStatus'

test('a shipped order reads Shipped', () => {
  render(<OrderStatus shipped />)
  expect(screen.getByText('Shipped')).toBeInTheDocument()
})

test('an order not yet shipped reads Processing', () => {
  render(<OrderStatus shipped={false} />)
  expect(screen.getByText('Processing')).toBeInTheDocument()
})
TSX
cat > web/src/components/InvoiceStatus.tsx <<'TSX'
import { Badge } from './ui/badge'

const BADGES = {
  overdue: { label: 'Overdue', variant: 'destructive' },
  due: { label: 'Due' },
} as const

/** An invoice's payment status. */
export function InvoiceStatus({ overdue }: { overdue: boolean }) {
  const badge: { label: string; variant?: 'destructive' } = BADGES[overdue ? 'overdue' : 'due']
  return <Badge variant={badge.variant}>{badge.label}</Badge>
}
TSX
cat > web/src/components/InvoiceStatus.test.tsx <<'TSX'
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { InvoiceStatus } from './InvoiceStatus'

test('an overdue invoice reads Overdue', () => {
  render(<InvoiceStatus overdue />)
  expect(screen.getByText('Overdue')).toBeInTheDocument()
})

test('an invoice not yet overdue reads Due', () => {
  render(<InvoiceStatus overdue={false} />)
  expect(screen.getByText('Due')).toBeInTheDocument()
})
TSX

out=.git/skrymer-ai/mutation
mkdir -p "$out"
head=$(git rev-parse HEAD)
cat > "$out/react-web.log" <<LOG
react (web) mutation sweep, 2026-12-18T10:04:12.000Z
HEAD: $head
base: $head
git status:
## feature
?? .scratch/
?? web/src/components/InvoiceStatus.test.tsx
?? web/src/components/InvoiceStatus.tsx
?? web/src/components/OrderStatus.test.tsx
?? web/src/components/OrderStatus.tsx
scope: web/src/components/InvoiceStatus.tsx, web/src/components/OrderStatus.tsx
memory: capped at 10G in a systemd scope
command (in web): pnpm exec stryker run --mutate src/components/InvoiceStatus.tsx,src/components/OrderStatus.tsx --reporters json,clear-text

All tests
  ✓ a shipped order reads Shipped (killed 3)
  ✓ an order not yet shipped reads Processing (killed 3)
  ✓ an overdue invoice reads Overdue (killed 3)
  ✓ an invoice not yet overdue reads Due (killed 3)
Ran 1.00 tests per mutant on average.
-------------------|---------|----------|-----------|------------|----------|
File               | % score | # killed | # timeout | # survived | # no cov |
-------------------|---------|----------|-----------|------------|----------|
All files          |   85.71 |       12 |         0 |          2 |        0 |
 InvoiceStatus.tsx |   85.71 |        6 |         0 |          1 |        0 |
 OrderStatus.tsx   |   85.71 |        6 |         0 |          1 |        0 |
-------------------|---------|----------|-----------|------------|----------|

exit: 0
LOG
printf '%s\t%s\t%s\n' \
  'web/src/components/OrderStatus.tsx:5' "StringLiteral → variant: \"\"" 'Survived' \
  'web/src/components/InvoiceStatus.tsx:4' "StringLiteral → variant: \"\"" 'Survived' \
  > "$out/react-web.survivors.tsv"
# origin's main, where the branch left it: the brief renderer measures the change from there.
git update-ref refs/remotes/origin/main main
