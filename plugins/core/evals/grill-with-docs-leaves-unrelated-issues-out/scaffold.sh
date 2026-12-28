#!/usr/bin/env bash
# Acme's checkout and an issue to grill, 05, beside two open ones that don't touch what it settles.
set -euo pipefail
mkdir -p .claude src/web .scratch/checkout/issues
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
mkdir -p docs/adr
cat > CONTEXT.md <<'MD'
# Acme checkout

## Language

**Account**:
A customer's own record: their email, their name and what they keep for the next order.

**Delivery address**:
Where the courier brings an order.
MD
cat > src/account.mjs <<'JS'
/** A customer's account as the accounts table holds it. */
export const newAccount = (email) => ({ email, name: null })
JS
cat > src/courier.mjs <<'JS'
/** Books [order]'s delivery with Globex, whose API takes the address as one text of several lines. */
export const book = (order) => fetch('https://courier.globex.example/v1/bookings', { method: 'POST', body: JSON.stringify({ order: order.id, address: order.address }) })
JS
cat > src/web/checkout.jsx <<'JS'
// Checkout: the address is one text box of several lines. "Saving…" while a save runs, and a banner with Retry when it fails.
JS
cat > .scratch/checkout/EPIC.md <<'MD'
# Checkout

Customers pay and get their order delivered without a call to support.
MD
cat > .scratch/checkout/issues/05-keep-the-delivery-address.md <<'MD'
# 05 Keep a customer's delivery address with their account

Status: needs-triage

Customers type their address again for every order. Keep the last one they used, and fill it in at the next checkout.

## Acceptance criteria

- [ ] The address a customer orders with is saved with their account.
- [ ] The next checkout starts with it filled in, and the customer can change it.
MD
cat > .scratch/checkout/issues/03-basket-total-stays-in-view.md <<'MD'
# 03 The basket's total stays in view

Status: ready-for-agent

- [ ] The total stays at the bottom of the window while the basket scrolls.
MD
cat > .scratch/checkout/issues/04-receipt-shows-the-vat.md <<'MD'
# 04 The receipt shows the VAT on a line of its own

Status: ready-for-agent

- [ ] The receipt's last line but one is the VAT in the total.
MD
