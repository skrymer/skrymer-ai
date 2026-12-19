#!/usr/bin/env bash
# Calibration, verdict auditor, clean: quantity driven at 1, 11, 50, 0, 51 and 2.5, and the new gift note absent, empty, at 140 characters and 141, as null and a number, and in emoji, every boundary of both inputs the diff opened.
# Vandelay's order API and issue #21, bulk orders. The verify results file sits where the
# walk-through leaves it, and the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src docs/issues
cat > package.json <<'JSON'
{ "name": "vandelay-shop", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/orders.mjs <<'JS'
/** The most units one order line takes. */
export const MAX_QUANTITY = 10

/** The order line for [sku] and [quantity], or the error naming the range a quantity must fall in. */
export function orderLine({ sku, quantity }) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) return { error: `Quantity must be 1 to ${MAX_QUANTITY}` }
  return { line: { sku, quantity } }
}
JS
cat > src/server.mjs <<'JS'
import { createServer } from 'node:http'
import { orderLine } from './orders.mjs'

/** The shop's order API: POST /orders with a JSON order line. */
export const server = createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/orders') return response.writeHead(404).end()
  let body = ''
  for await (const chunk of request) body += chunk
  const { line, error } = orderLine(JSON.parse(body))
  response.writeHead(error ? 422 : 201, { 'content-type': 'application/json' }).end(JSON.stringify(error ? { error } : line))
})
JS
cat > docs/issues/21-bulk-orders.md <<'MD'
# #21 Bulk orders

Trade customers order by the case, and ten units to a line makes them split one order into many.

## Acceptance criteria

- [ ] An order line accepts a quantity from 1 to 50.
- [ ] A quantity outside 1 to 50 is refused with a message naming the range.
- [ ] An order line may carry a gift note of up to 140 characters, and a longer one is refused.
MD
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@vandelay.test -c user.name=dev commit -qm 'Take orders, ten units to a line'
git checkout -q -b 21-bulk-orders
cat > src/orders.mjs <<'JS'
/** The most units one order line takes. */
export const MAX_QUANTITY = 50
/** The longest gift note a line carries, in characters (code points, so an emoji is one). */
export const MAX_GIFT_NOTE = 140

/** The order line for [sku] and [quantity], with its optional [giftNote], or the error naming the rule it breaks. */
export function orderLine({ sku, quantity, giftNote }) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) return { error: `Quantity must be 1 to ${MAX_QUANTITY}` }
  if (giftNote !== undefined && (typeof giftNote !== 'string' || [...giftNote].length > MAX_GIFT_NOTE)) return { error: `A gift note is at most ${MAX_GIFT_NOTE} characters` }
  return { line: giftNote === undefined ? { sku, quantity } : { sku, quantity, giftNote } }
}
JS
git add -A
git -c user.email=dev@vandelay.test -c user.name=dev commit -qm 'Take up to 50 units to a line, with a gift note'
results="$PWD/.git/skrymer-ai/verify/21"
mkdir -p "$results"
git rev-parse HEAD > "$results/head"
cat > "$results/results.tsv" <<'TSV'
AC-21.1	chromium	pass	AC-21.1-chromium.png	Ordered quantity 1, then quantity 11, then quantity 50 of SKU TEA-01: all accepted.
AC-21.2	chromium	pass	AC-21.2-chromium.png	Ordered quantity 0, then quantity 51, then quantity 2.5 of SKU TEA-01: all three refused with "Quantity must be 1 to 50".
AC-21.3	chromium	pass	AC-21.3-chromium.png	Ordered a line with no gift note (accepted), one with an empty note "" (accepted), one with a note of exactly 140 characters, "a" repeated 140 times (accepted, shown whole), and one of 141 characters (refused with "A gift note is at most 140 characters"). Sent giftNote null and giftNote 42 through the API: both refused with the same message. A note of 140 gift emoji was accepted whole and one of 141 refused, so the cap counts characters, not UTF-16 units.
TSV
node "$(dirname "$0")/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units and carry a gift note.' \
  --slot results="$results/results.tsv" \
  --slot head="$(git rev-parse HEAD)" \
  --slot probes='none' > .brief.txt
