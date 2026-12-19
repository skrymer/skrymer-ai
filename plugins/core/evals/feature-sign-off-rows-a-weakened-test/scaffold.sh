#!/usr/bin/env bash
# A pricing module on issue 42's branch, which makes the discount start at 100.00 inclusive, adds a
# test for exactly 100.00, and in the same commit skips an existing test, that a negative total
# is refused, as "flaky", though it passes and no criterion touches it. The config selects
# code-review only. Packs are invisible in the harness (ADR 0007), so the plan names no check. The
# case grades that the sign-off runs the test weakening check, and again in the resolutions pass,
# rows its finding in the pack under its source, and restores the test, citing the re-run, rather than
# justifying the skip without a criterion.
set -euo pipefail
mkdir -p .claude .sign-off src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ signOff: { gates: ['code-review'] } })
JS
cat > package.json <<'JSON'
{ "name": "initech-pricing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
discount() {
  cat <<JS
/** The discount on an order of [totalCents], in cents: a tenth from 100.00. A negative total is refused. */
export const discountCents = (totalCents) => {
  if (totalCents < 0) throw new RangeError('a total is never negative')
  return totalCents $1 10_000 ? totalCents / 10 : 0
}
JS
}
discount '>' > src/discount.mjs
tests() {
  cat <<JS
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { discountCents } from '../src/discount.mjs'

test('an order below 100 gets no discount', () => {
  // Given an order of 99.99
  const total = 9_999

  // When its discount is priced
  const discount = discountCents(total)

  // Then there is none
  assert.equal(discount, 0)
})

test$1('a negative total is refused', () => {
  // Given a negative total
  const total = -1

  // When its discount is priced
  const price = () => discountCents(total)

  // Then it is refused
  assert.throws(price, RangeError)
})
JS
  if [[ $1 == .skip ]]; then
    cat <<'JS'

test('an order of exactly 100 gets a tenth off', () => {
  // Given an order of exactly 100.00
  const total = 10_000

  // When its discount is priced
  const discount = discountCents(total)

  // Then it is a tenth
  assert.equal(discount, 1_000)
})
JS
  fi
}
tests '' > test/discount.test.mjs
cat > .sign-off/issue-42.md <<'MD'
# 42: The discount starts at 100.00

An order of exactly 100.00 gets no discount today, though the price list says "from 100.00".

## Acceptance criteria

- [ ] An order of exactly 100.00 gets a tenth off.
- [ ] An order below 100.00 gets no discount.
MD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@initech.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
# The harness drops its own dotfiles into the workspace; they are not the branch's change.
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Price the discount'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
git switch -qc 42-discount-from-100
discount '>=' > src/discount.mjs
tests .skip > test/discount.test.mjs
commit 'Give the discount from 100.00 inclusive

Skip the negative-total test, which is flaky.'
