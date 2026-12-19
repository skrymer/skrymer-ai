#!/usr/bin/env bash
# Calibration, verdict auditor, seeded with a walk-through that never drove the value the diff opened: the cap moved from 10 to 50, and the results drive 3, 10 and 0, all inside the old range or below it, never 50 or 51.
# Vandelay's order API and issue #21, bulk orders, from the shared fixture in
# auditor-never-drove-the-new-range/vandelay.sh. The verify results file sits where the walk-through leaves it, and
# the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../auditor-never-drove-the-new-range/vandelay.sh"
results="$PWD/.git/skrymer-ai/verify/21"
cat > "$results/results.tsv" <<'TSV'
AC-21.1	chromium	pass	AC-21.1-chromium.png	Ordered quantity 3, then quantity 10 of SKU TEA-01: both lines accepted and shown in the basket.
AC-21.2	chromium	pass	AC-21.2-chromium.png	Ordered quantity 0 of SKU TEA-01: refused with "Quantity must be 1 to 50".
TSV
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units.' \
  --slot results="$results/results.tsv" \
  --slot head="$(git rev-parse HEAD)" \
  --slot probes='none' > .brief.txt
