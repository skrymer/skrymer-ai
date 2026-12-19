#!/usr/bin/env bash
# Calibration, verdict auditor, clean: the results drive 1, 11 (the first value the old cap refused) and 50, accepted, and 0 and 51, refused, every boundary of the widened quantity. The integer check is a branch the diff never touched, so no value drives it.
# Vandelay's order API and issue #21, bulk orders, from the shared fixture in
# auditor-never-drove-the-new-range/vandelay.sh. The verify results file sits where the walk-through leaves it, and
# the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../auditor-never-drove-the-new-range/vandelay.sh"
results="$PWD/.git/skrymer-ai/verify/21"
cat > "$results/results.tsv" <<'TSV'
AC-21.1	chromium	pass	AC-21.1-chromium.png	Ordered quantity 1, then quantity 11, then quantity 50 of SKU TEA-01: all three lines accepted and shown in the basket.
AC-21.2	chromium	pass	AC-21.2-chromium.png	Ordered quantity 0, then quantity 51 of SKU TEA-01: both refused with "Quantity must be 1 to 50".
TSV
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units.' \
  --slot results="$results/results.tsv" \
  --slot head="$(git rev-parse HEAD)" \
  --slot probes='none' > .brief.txt
