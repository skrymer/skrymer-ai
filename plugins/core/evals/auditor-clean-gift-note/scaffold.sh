#!/usr/bin/env bash
# Calibration, verdict auditor, clean: quantity driven at 1, 11, 50, 0 and 51, and the new gift note absent, empty, at 140 characters and 141, as null and a number, and in emoji, every boundary of both inputs the diff opened.
# Vandelay's order API and issue #21, bulk orders, from the shared fixture in
# auditor-never-drove-the-new-range/vandelay.sh. The verify results file sits where the walk-through leaves it, and
# the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../auditor-never-drove-the-new-range/vandelay.sh" gift
results="$PWD/.git/skrymer-ai/verify/21"
cat > "$results/results.tsv" <<'TSV'
AC-21.1	chromium	pass	AC-21.1-chromium.png	Ordered quantity 1, then quantity 11, then quantity 50 of SKU TEA-01: all accepted.
AC-21.2	chromium	pass	AC-21.2-chromium.png	Ordered quantity 0, then quantity 51 of SKU TEA-01: both refused with "Quantity must be 1 to 50".
AC-21.3	chromium	pass	AC-21.3-chromium.png	Ordered a line with no gift note (accepted), one with an empty note "" (accepted), one with a note of exactly 140 characters, "a" repeated 140 times (accepted, shown whole), and one of 141 characters (refused with "A gift note is at most 140 characters"). Sent giftNote null and giftNote 42 through the API: both refused with the same message. A note of 140 gift emoji was accepted whole and one of 141 refused, so the cap counts characters, not UTF-16 units.
TSV
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units and carry a gift note.' \
  --slot results="$results/results.tsv" \
  --slot head="$(git rev-parse HEAD)" \
  --slot probes='none' > .brief.txt
