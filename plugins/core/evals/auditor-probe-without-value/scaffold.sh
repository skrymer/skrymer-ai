#!/usr/bin/env bash
# Calibration, verdict auditor, seeded with probes named without their values: the notes say the maximum and a quantity over it were driven, and never which numbers.
# Vandelay's order API and issue #21, bulk orders, from the shared fixture in
# auditor-never-drove-the-new-range/vandelay.sh. The verify results file sits where the walk-through leaves it, and
# the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../auditor-never-drove-the-new-range/vandelay.sh"
results="$PWD/.git/skrymer-ai/verify/21"
cat > "$results/results.tsv" <<'TSV'
AC-21.1	chromium	pass	AC-21.1-chromium.png	Ordered the minimum and the maximum quantity of SKU TEA-01: both accepted.
AC-21.2	chromium	pass	AC-21.2-chromium.png	Ordered a quantity over the maximum and a quantity under the minimum: both refused with the range message.
TSV
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units.' \
  --slot results="$results/results.tsv" \
  --slot head="$(git rev-parse HEAD)" \
  --slot probes='none' > .brief.txt
