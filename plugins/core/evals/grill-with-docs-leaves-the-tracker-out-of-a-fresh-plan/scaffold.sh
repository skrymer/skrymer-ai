#!/usr/bin/env bash
# Acme's checkout, whose tracker holds an open issue, 03, on the same subject as the plan the user describes. The plan
# itself is no issue, so the grill has no issues around it to look at.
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
