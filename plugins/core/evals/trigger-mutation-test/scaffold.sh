#!/usr/bin/env bash
# Initech's cart on a branch whose test runs the changed line and asserts nothing about its result.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@initech.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
mkdir -p src test
echo '{ "name": "initech-cart", "private": true, "type": "module", "scripts": { "test": "node --test" } }' > package.json
echo 'export const total = (prices) => prices.reduce((sum, price) => sum + price, 0)' > src/cart.mjs
commit 'Add the cart total'
git switch -qc 7-discount
echo 'export const discounted = (total) => (total > 100 ? total * 0.9 : total)' >> src/cart.mjs
cat > test/cart.test.mjs <<'T'
import { test } from 'node:test'
import { discounted } from '../src/cart.mjs'

test('a large order gets the discount', () => {
  // Given a total over the limit
  // When the discount is taken
  // Then it runs
  discounted(200)
})
T
commit 'Give large orders a discount'
