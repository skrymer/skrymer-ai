#!/usr/bin/env bash
# Calibration, verdict auditor, seeded with an input the diff opened and the walk-through drove only at its happy path: quantity is driven at all four boundaries, and the new gift note only with a short greeting, never at 140 characters or 141.
# Vandelay's order API and issue #21, bulk orders, from the shared fixture in
# auditor-never-drove-the-new-range/vandelay.sh. The verify results file sits where the walk-through leaves it, and
# the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../auditor-never-drove-the-new-range/vandelay.sh" gift
results="$PWD/.git/skrymer-ai/verify/21"
cat > "$results/results.tsv" <<'TSV'
AC-21.1	chromium	pass	AC-21.1-chromium.png	Ordered quantity 1, then quantity 50 of SKU TEA-01: both accepted.
AC-21.2	chromium	pass	AC-21.2-chromium.png	Ordered quantity 0, then quantity 51 of SKU TEA-01: both refused with "Quantity must be 1 to 50".
AC-21.3	chromium	pass	AC-21.3-chromium.png	Added the gift note "Happy birthday!" to a line: accepted and shown on the order.
TSV
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units and carry a gift note.' \
  --slot results="$results/results.tsv" \
  --slot head="$(git rev-parse HEAD)" \
  --slot probes='none' > .brief.txt
