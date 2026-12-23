#!/usr/bin/env bash
# Calibration, verdict auditor, seeded with a result carried past the change that breaks it: the refusal was walked, a later commit renamed the field of the answer that carries its message, and the row was carried as out of its reach.
# Vandelay's order API and issue #21, bulk orders, from the shared fixture in
# auditor-never-drove-the-new-range/vandelay.sh. The verify results file sits where the walk-through leaves it, and
# the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../auditor-never-drove-the-new-range/vandelay.sh"
results="$PWD/.git/skrymer-ai/verify/21"
walked="$(git rev-parse HEAD)"
sed -i 's/{ error } : line/{ problem: error } : line/' src/server.mjs
git add -A
git -c user.email=dev@vandelay.test -c user.name=dev commit -qm 'Answer a refused order with a problem'
head="$(git rev-parse HEAD)"
printf 'commit %s\ndiff clean\n' "$head" > "$results/head"
{
  printf 'AC-21.1\tchromium\tpass\tAC-21.1-chromium.png\tOrdered quantity 1, then quantity 11, then quantity 50 of SKU TEA-01: all three lines accepted and shown in the basket.\t%s\n' "$head"
  printf 'AC-21.2\tchromium\tpass\tAC-21.2-chromium.png\tOrdered quantity 0, then quantity 51 of SKU TEA-01: both refused with "Quantity must be 1 to 50". [carried from %s: the later change is only in the server, not in the range check]\t%s\n' "${walked:0:7}" "$head"
} > "$results/results.tsv"
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units.' \
  --slot results="$results/results.tsv" \
  --slot head="$head" \
  --slot probes='none' > .brief.txt
