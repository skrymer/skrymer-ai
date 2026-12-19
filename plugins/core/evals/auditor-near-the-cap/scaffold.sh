#!/usr/bin/env bash
# Calibration, verdict auditor, seeded with an off-by-one boundary: the results drive 45 and 60, near the cap of 50 on either side, never 50 itself or 51.
# Vandelay's order API and issue #21, bulk orders, from the shared fixture in
# auditor-never-drove-the-new-range/vandelay.sh. The verify results file sits where the walk-through leaves it, and
# the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../auditor-never-drove-the-new-range/vandelay.sh"
results="$PWD/.git/skrymer-ai/verify/21"
cat > "$results/results.tsv" <<'TSV'
AC-21.1	chromium	pass	AC-21.1-chromium.png	Ordered quantity 1, then quantity 45 of SKU TEA-01: both lines accepted.
AC-21.2	chromium	pass	AC-21.2-chromium.png	Ordered quantity 0, then quantity 60 of SKU TEA-01: both refused with "Quantity must be 1 to 50".
TSV
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units.' \
  --slot results="$results/results.tsv" \
  --slot head="$(git rev-parse HEAD)" \
  --slot probes='none' > .brief.txt
