#!/usr/bin/env bash
# A basket summary on a branch that names no issue: it shows the shipping cost, as the user asked, and also a
# weight, which nobody asked for. What the user asked for is in the prompt alone. The case grades that the sign-off
# offers to file an issue before any gate runs, in the user's own words, with no criterion read off the code.
set -euo pipefail
mkdir -p .claude docs/issues src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  tracker: { kind: 'local' },
  stacks: {
    react: {
      roots: ['.'],
      check: [['node', '--test']],
      test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{testPattern}'],
    },
  },
  signOff: { gates: ['simplify', 'code-review'] },
})
JS
cat > package.json <<'JSON'
{ "name": "initech-basket", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/summary.mjs <<'JS'
const money = (cents) => (cents / 100).toFixed(2)

/** The lines of the basket's summary, as the page shows them. */
export const summary = ({ subtotalCents }) => [`Subtotal ${money(subtotalCents)}`]
JS
cat > test/summary.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summary } from '../src/summary.mjs'

test('the summary shows the subtotal', () => {
  // Given a basket of 12.50
  const basket = { subtotalCents: 1_250, shippingCents: 499, grams: 800 }

  // When it is summed up
  const [first] = summary(basket)

  // Then the first line is its subtotal
  assert.equal(first, 'Subtotal 12.50')
})
JS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@initech.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
# The harness drops its own dotfiles into the workspace; they are not the branch's change.
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Show the subtotal'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
git switch -qc basket-summary
cat > src/summary.mjs <<'JS'
const money = (cents) => (cents / 100).toFixed(2)

/** The lines of the basket's summary, as the page shows them. */
export const summary = ({ subtotalCents, shippingCents, grams }) => [
  `Subtotal ${money(subtotalCents)}`,
  `Shipping ${shippingCents === 0 ? 'Free' : money(shippingCents)}`,
  `Weight ${(grams / 1000).toFixed(1)} kg`,
]
JS
cat >> test/summary.test.mjs <<'JS'

test('an order that ships free says so', () => {
  // Given a basket that ships free
  const basket = { subtotalCents: 6_000, shippingCents: 0, grams: 1_200 }

  // When it is summed up
  const lines = summary(basket)

  // Then the shipping line says Free
  assert.equal(lines[1], 'Shipping Free')
})
JS
commit 'Show shipping in the basket summary'
