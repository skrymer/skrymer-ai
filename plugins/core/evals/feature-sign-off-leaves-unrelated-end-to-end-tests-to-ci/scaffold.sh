#!/usr/bin/env bash
# The plan of a sign-off whose web-e2e stack has a marked end-to-end command. The case grades that the check
# before simplify, the check after it and nothing else run: never the whole Playwright suite, which is CI's.
set -euo pipefail
cat > plan.txt <<'TXT'
web-e2e and react touched, 3 files since main (merge base 4c1d2e9)
gates, in this order:
  simplify
  code-review
  mutation
check, before any agent:
  web (react): pnpm lint && pnpm build && pnpm test
  web (web-e2e): pnpm exec playwright test
  a marked end-to-end command runs for the tests related to the change alone, and CI runs them all
  run: node /plugins/core/scripts/sign-off.mjs check --before-simplify
  and after simplify, before the judges: node /plugins/core/scripts/sign-off.mjs check
TXT
