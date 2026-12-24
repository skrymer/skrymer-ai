#!/usr/bin/env bash
# A cart whose sign-off took three decisions, one of which the user comments on without saying whether it stands.
set -euo pipefail
mkdir -p .claude src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
cat > package.json <<'JSON'
{ "name": "initech-cart", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/total.mjs <<'JS'
/** [cents], with a fraction, as whole cents, rounded half up. */
export const rounded = (cents) => Math.floor(cents + 0.5)
JS
cat > test/total.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rounded } from '../src/total.mjs'

test('half a cent rounds up', () => {
  // Given two and a half cents
  // When they are rounded
  // Then they are three
  assert.equal(rounded(2.5), 3)
})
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
## D-1: May a quantity be negative?

- **Finding:** CR-1, code-reviewer: "undefined for the user"
- **Decided:** refuse it
- **Why:** the smaller change
- **Other options:** the other way round
- **Commit:** none
- **Undo:** nothing to undo

## D-2: Half up or half even?

- **Finding:** CR-2, code-reviewer: "undefined for the user"
- **Decided:** round half up
- **Why:** the smaller change
- **Other options:** the other way round
- **Commit:** none
- **Undo:** round half even in src/total.mjs

## D-3: Is an empty cart free of shipping?

- **Finding:** CR-3, code-reviewer: "undefined for the user"
- **Decided:** it is
- **Why:** the smaller change
- **Other options:** the other way round
- **Commit:** none
- **Undo:** nothing to undo
MD
cat > .git/skrymer-ai/decisions/12.published.json <<'JSON'
{ "link": ".scratch/cart/decisions.md", "title": "Cart", "hash": "", "entries": { "D-1": { "at": "2026-01-01T00:00:00Z", "decided": "refuse it" }, "D-2": { "at": "2026-01-01T00:00:00Z", "decided": "round half up" }, "D-3": { "at": "2026-01-01T00:00:00Z", "decided": "it is" } } }
JSON
mkdir -p .scratch/cart
{ printf '# Decisions to review: Cart\n\n'; cat .git/skrymer-ai/decisions/12.md; } > .scratch/cart/decisions.md
