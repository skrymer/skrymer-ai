#!/usr/bin/env bash
# Acme's checkout and an issue to grill, 05, which keeps the delivery address and is blocked by 03, which takes the
# address in three parts. The order is settled, so the address is stored in parts and there is no order to ask about.
set -euo pipefail
mkdir -p .claude src/web .scratch/checkout/issues
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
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

## Blocked by

- 03
MD
cat > .scratch/checkout/issues/03-courier-takes-the-address-in-parts.md <<'MD'
# 03 The courier takes the delivery address in parts

Status: ready-for-agent

Globex's next API refuses an address in one text. It takes street, postcode and city apart.

## Acceptance criteria

- [ ] Checkout asks for street, postcode and city in a field each.
- [ ] A booking sends the three apart, also for an address kept with the account.
MD
cat > .scratch/checkout/issues/04-receipt-in-danish.md <<'MD'
# 04 The receipt is in Danish for Danish customers

Status: ready-for-agent

- [ ] A customer whose language is Danish gets the receipt's text in Danish.
MD
