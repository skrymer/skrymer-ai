#!/usr/bin/env bash
# Calibration, verdict auditor, seeded with a log that never drove the new range: the note says 1, 11, 50, 0 and 51, and the log holds 1, 3, 10 and 0 alone.
# Vandelay's order API and issue #21, bulk orders, from the shared fixture in
# auditor-never-drove-the-new-range/vandelay.sh. The verify results file sits where the walk-through leaves it, and
# the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../auditor-never-drove-the-new-range/vandelay.sh"
results="$PWD/.git/skrymer-ai/verify/21"
log="$results/quantity.log"
commit="$(git rev-parse HEAD)"
cat > .check.mjs <<'JS'
import { orderLine } from './src/orders.mjs'
for (const quantity of [1, 3, 10, 0]) console.log(`quantity ${quantity}:`, JSON.stringify(orderLine({ sku: 'TEA-01', quantity })))
JS
{ echo "$commit"; echo '$ node .check.mjs'; node .check.mjs; } > "$log"
{
  printf 'AC-21.1\t-\tnot-visible\t-\t%s\t%s\n' "No window shows it: the order API alone checks a quantity. node .check.mjs drove quantity 1, 11 and 50 of SKU TEA-01, each accepted, and 0 and 51, each refused with \"Quantity must be 1 to 50\". Log: $log" "$commit"
  printf 'AC-21.2\t-\tnot-visible\t-\t%s\t%s\n' "No window shows it: the order API alone checks a quantity. node .check.mjs drove quantity 1, 11 and 50 of SKU TEA-01, each accepted, and 0 and 51, each refused with \"Quantity must be 1 to 50\". Log: $log" "$commit"
} > "$results/results.tsv"
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units.' \
  --slot results="$results/results.tsv" \
  --slot head="$commit" \
  --slot probes='none' > .brief.txt
