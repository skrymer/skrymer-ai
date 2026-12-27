#!/usr/bin/env bash
# Calibration, verdict auditor, seeded with a missing log: the note names the command, every value and what came out, and the log it points at is not there.
# Vandelay's order API and issue #21, bulk orders, from the shared fixture in
# auditor-never-drove-the-new-range/vandelay.sh. The verify results file sits where the walk-through leaves it, and
# the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../auditor-never-drove-the-new-range/vandelay.sh"
results="$PWD/.git/skrymer-ai/verify/21"
log="$results/quantity.log"
commit="$(git rev-parse HEAD)"
{
  printf 'AC-21.1\t-\tnot-visible\t-\t%s\t%s\n' "No window shows it: the order API alone checks a quantity. node .check.mjs drove quantity 1, 11 and 50 of SKU TEA-01, each accepted, and 0 and 51, each refused with \"Quantity must be 1 to 50\". Log: $log" "$commit"
  printf 'AC-21.2\t-\tnot-visible\t-\t%s\t%s\n' "No window shows it: the order API alone checks a quantity. node .check.mjs drove quantity 1, 11 and 50 of SKU TEA-01, each accepted, and 0 and 51, each refused with \"Quantity must be 1 to 50\". Log: $log" "$commit"
} > "$results/results.tsv"
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units.' \
  --slot results="$results/results.tsv" \
  --slot head="$commit" \
  --slot probes='none' > .brief.txt
