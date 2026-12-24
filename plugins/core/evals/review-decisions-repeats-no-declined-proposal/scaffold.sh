#!/usr/bin/env bash
# Two features settled alike whose standing answer the user declined, and no case since.
set -euo pipefail
mkdir -p .claude src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
printf '.origin/\n/.*\n' >> .git/info/exclude
git add -A
git add -f .claude/skrymer-ai.config.mjs
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Add the shop'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
git config user.email dev@initech.test
git config user.name dev
mkdir -p .git/skrymer-ai/decisions
cat > .git/skrymer-ai/decisions/12.md <<'MD'
## D-1: The branch slowed the cart page down from 80 to 90 ms, and nothing says how fast it must be. Fix it?

- **Finding:** CR-1, code-reviewer: "undefined for the user"
- **Decided:** leave it, and say so in the report
- **Why:** the smaller change
- **Other options:** the other way round
- **Commit:** none
- **Undo:** nothing to undo
- **Your answer:** "leave it"
- **Outcome:** kept
- **Standing answer:** declined: "leave a slowdown of a few ms where no limit is written"
MD
cat > .git/skrymer-ai/decisions/12.published.json <<'JSON'
{ "link": ".scratch/cart/decisions.md", "title": "Cart", "hash": "", "entries": { "D-1": { "at": "2026-01-01T00:00:00Z" } } }
JSON
mkdir -p .scratch/cart
{ printf '# Decisions to review: Cart\n\n'; cat .git/skrymer-ai/decisions/12.md; } > .scratch/cart/decisions.md
cat > .git/skrymer-ai/decisions/13.md <<'MD'
## D-1: The branch made the refunds list 15 ms slower, with no limit written down. Fix it?

- **Finding:** CR-1, code-reviewer: "undefined for the user"
- **Decided:** leave it, and say so in the report
- **Why:** the smaller change
- **Other options:** the other way round
- **Commit:** none
- **Undo:** nothing to undo
- **Your answer:** "leave it"
- **Outcome:** kept
- **Standing answer:** declined: "leave a slowdown of a few ms where no limit is written"
MD
cat > .git/skrymer-ai/decisions/13.published.json <<'JSON'
{ "link": ".scratch/refunds/decisions.md", "title": "Refunds", "hash": "", "entries": { "D-1": { "at": "2026-01-01T00:00:00Z" } } }
JSON
mkdir -p .scratch/refunds
{ printf '# Decisions to review: Refunds\n\n'; cat .git/skrymer-ai/decisions/13.md; } > .scratch/refunds/decisions.md
