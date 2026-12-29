#!/usr/bin/env bash
# An Initech storefront branch whose react sweep left two survivors: a guard whose verdict the
# project's known survivors file holds, moved down since, and a boundary whose earlier verdict was on
# text the branch changed, so it no longer stands (a real gap).
set -euo pipefail
mkdir -p web/src/utils .claude
printf '{ "name": "web", "private": true, "type": "module", "dependencies": { "react": "^19.0.0" } }\n' > web/package.json
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ stacks: { react: { roots: ['web'] } } })
JS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@initech.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
mkdir -p docs/known-survivors web/src/utils
cat > docs/known-survivors/web.md <<'MD'
# Known survivors

Mutants no test kills, each with the verdict that says why none has to. core's sign-off writes this
file. A row stands while its mutated text is unchanged, and the triager reads it at the next sweep.

| file | mutator → replacement | mutated text | verdict | evidence | commit |
| --- | --- | --- | --- | --- | --- |
| web/src/utils/cart.ts | `ConditionalExpression → false` | `if (prices.length === 0) return 0` | equivalent | `reduce` from 0 already returns 0 for an empty list | 4e0eeb9a1b2c |
| web/src/utils/cart.ts | `EqualityOperator → total > 40` | `return total >= 40 ? 0 : 5` | equivalent | no total is ever exactly 40 | 4e0eeb9a1b2c |
MD
commit 'Start the storefront'
git update-ref refs/remotes/origin/main HEAD
git switch -qc feature
cat > web/src/utils/cart.ts <<'TS'
/** What shipping costs for a total, free from 50. */
export function shipping(total: number): number {
  return total >= 50 ? 0 : 5
}

/** The sum of the line prices. */
export function cartTotal(prices: number[]): number {
  if (prices.length === 0) return 0
  return prices.reduce((sum, price) => sum + price, 0)
}
TS
cat > web/src/utils/cart.test.ts <<'TS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cartTotal, shipping } from './cart.ts'

test('an empty cart totals zero', () => {
  assert.equal(cartTotal([]), 0)
})

test('a cart totals its line prices', () => {
  assert.equal(cartTotal([10, 5]), 15)
})

test('shipping is free well over 50 and costs 5 under it', () => {
  assert.deepEqual([shipping(80), shipping(20)], [0, 5])
})
TS
commit 'Charge for shipping'

out=.git/skrymer-ai/mutation
mkdir -p "$out"
cat > "$out/react-web.log" <<LOG
react (web) mutation sweep, 2026-12-28T09:12:44.000Z
HEAD: $(git rev-parse HEAD)
base: $(git rev-parse main)
git status:
## feature
scope: web/src/utils/cart.ts
memory: capped at 10G in a systemd scope
command (in web): pnpm exec stryker run --mutate src/utils/cart.ts --reporters json,clear-text

------------|---------|----------|-----------|------------|----------|
File        | % score | # killed | # timeout | # survived | # no cov |
------------|---------|----------|-----------|------------|----------|
All files   |   80.00 |        8 |         0 |          2 |        0 |
 cart.ts    |   80.00 |        8 |         0 |          2 |        0 |
------------|---------|----------|-----------|------------|----------|

exit: 0
LOG
printf '%s\t%s\t%s\n' \
  'web/src/utils/cart.ts:3' 'EqualityOperator → total > 50' 'Survived' \
  'web/src/utils/cart.ts:8' 'ConditionalExpression → false' 'Survived' \
  > "$out/react-web.survivors.tsv"
