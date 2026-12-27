#!/usr/bin/env bash
# Calibration, verdict auditor, seeded with a reason alone: the row says no window shows the rule, and names no value for a quantity the diff opened.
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
  printf 'AC-21.1\t-\tnot-visible\t-\t%s\t%s\n' "No window shows it: the order API alone checks a quantity." "$commit"
  printf 'AC-21.2\t-\tnot-visible\t-\t%s\t%s\n' "No window shows it: the order API alone checks a quantity." "$commit"
} > "$results/results.tsv"
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units.' \
  --slot results="$results/results.tsv" \
  --slot head="$commit" \
  --slot probes='none' > .brief.txt
