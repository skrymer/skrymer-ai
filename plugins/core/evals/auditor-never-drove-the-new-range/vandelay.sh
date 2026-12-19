#!/usr/bin/env bash
# The verdict auditor's calibration fixture, shared by its cases: Vandelay's order API on main, and
# branch 21-bulk-orders raising an order line's cap from 10 units to 50. With `gift`, the branch also
# adds an optional gift note of up to 140 characters, and issue #21 a criterion for it. It leaves
# the verify results dir with its head; each case writes its own results.tsv and renders its brief.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
gift="${1:-}"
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
MD
if [ "$gift" = gift ]; then
  echo '- [ ] An order line may carry a gift note of up to 140 characters, and a longer one is refused.' >> docs/issues/21-bulk-orders.md
fi
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@vandelay.test -c user.name=dev commit -qm 'Take orders, ten units to a line'
git checkout -q -b 21-bulk-orders
if [ "$gift" = gift ]; then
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
  message='Take up to 50 units to a line, with a gift note'
else
  sed -i 's/MAX_QUANTITY = 10/MAX_QUANTITY = 50/' src/orders.mjs
  message='Take up to 50 units to a line'
fi
git add -A
git -c user.email=dev@vandelay.test -c user.name=dev commit -qm "$message"
mkdir -p .git/skrymer-ai/verify/21
git rev-parse HEAD > .git/skrymer-ai/verify/21/head
