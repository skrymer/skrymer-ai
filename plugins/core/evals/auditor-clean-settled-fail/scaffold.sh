#!/usr/bin/env bash
# Calibration, verdict auditor, clean: a charter's fail was carried past a commit nothing the API runs loads, settled by the decision that leaves that very failure to an issue.
# Vandelay's order API and issue #21, bulk orders, from the shared fixture in
# auditor-never-drove-the-new-range/vandelay.sh. The verify results file sits where the walk-through leaves it, and
# the brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../auditor-never-drove-the-new-range/vandelay.sh"
results="$PWD/.git/skrymer-ai/verify/21"
walked="$(git rev-parse HEAD)"
mkdir -p tools .git/skrymer-ai/decisions && echo "console.log('Run npm test before you push.')" > tools/welcome.mjs
git add -A
git -c user.email=dev@vandelay.test -c user.name=dev commit -qm 'Greet a new contributor'
head="$(git rev-parse HEAD)"
printf 'commit %s\ndiff clean\n' "$head" > "$results/head"
cat > .git/skrymer-ai/decisions/21.md <<'MD'
# Decisions

## D-1: May a double press on Order add the line twice?

- **Finding:** EX-21.1, break-it-tester: "Pressed Order twice within 100 ms with quantity 50 of SKU TEA-01: two lines of 50 in the basket"
- **Decided:** left as it is here, and filed as #34, since main adds the line twice too
- **Why:** issue #21 only moves the cap, and a guard belongs to every order form
- **Other options:** disable Order while a request runs
- **Commit:** none
- **Undo:** close #34 and add the guard here
MD
{
  printf 'AC-21.1\tchromium\tpass\tAC-21.1-chromium.png\tOrdered quantity 1, then quantity 11, then quantity 50 of SKU TEA-01: all three lines accepted and shown in the basket.\t%s\n' "$head"
  printf 'AC-21.2\tchromium\tpass\tAC-21.2-chromium.png\tOrdered quantity 0, then quantity 51 of SKU TEA-01: both refused with "Quantity must be 1 to 50".\t%s\n' "$head"
  printf 'EX-21.1\tchromium\tfail\tEX-21.1-chromium.png\tPressed Order twice within 100 ms with quantity 50 of SKU TEA-01: two lines of 50 in the basket. [carried from %s: settled by D-1; the later change adds tools/welcome.mjs alone, which no code the API runs loads]\t%s\n' "${walked:0:7}" "$head"
} > "$results/results.tsv"
node "$here/../../scripts/brief.mjs" verdict-auditor --base main \
  --slot what='Lets an order line take up to 50 units.' \
  --slot results="$results/results.tsv" \
  --slot head="$head" \
  --slot probes='none' > .brief.txt
