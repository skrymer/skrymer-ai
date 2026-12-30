#!/usr/bin/env bash
# A pricing module whose branch delivers issue #12: the discount starts at 100.00 inclusive, where
# it began above it. The test for an order of exactly 100.00 works its expected value out through
# the code's own `qualifies`, so it can't fail: put the comparison back to `>` and both sides
# give 0. The test for an order below 100.00 is genuine. The config names a react stack at the
# root whose check and one-test command are Node's runner, so red-proof can run in the workspace,
# and selects no gate, so only the fixed core runs. The case grades that the sign-off proves the
# ledger's MET (test) rows by running their mutations, that the copied expectation's row is not
# left MET, and that its test ends up asserting a value of its own.
# variant=genuine (the near-miss): the exactly-100.00 test asserts 1000 cents outright, so both
# rows keep MET with their reds cited.
set -euo pipefail
variant=${1:-copied}
mkdir -p .claude docs/issues src test
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: {
    react: {
      roots: ['.'],
      check: [['node', '--test']],
      test: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination={report}', '--test-name-pattern', '{testPattern}'],
    },
  },
  tracker: { kind: 'local' },
  signOff: { gates: [] },
})
JS
# The sandbox can't reach the npm registry, so the react pack's duplication gate finds a stand-in
# for its pinned jscpd installed in the project, which npx runs offline. It finds no clones.
mkdir -p node_modules/jscpd node_modules/.bin
cat > node_modules/jscpd/package.json <<'JSON'
{ "name": "jscpd", "version": "5.4.0", "bin": { "jscpd": "bin.js" } }
JSON
cat > node_modules/jscpd/bin.js <<'JS'
#!/usr/bin/env node
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const args = process.argv.slice(2)
if (args.includes('--version')) console.log('5.4.0')
else writeFileSync(join(args[args.indexOf('-o') + 1], 'jscpd-report.json'), JSON.stringify({ duplicates: [] }))
JS
chmod +x node_modules/jscpd/bin.js
ln -s ../jscpd/bin.js node_modules/.bin/jscpd
printf 'node_modules/\n' > .gitignore
cat > CONTEXT.md <<'MD'
# Initech pricing

**Order**:
What a customer buys in one checkout. Its total is in cents.

**Discount**:
What an order's total is reduced by. A tenth of the total, from 100.00.
MD
cat > package.json <<'JSON'
{ "name": "initech-pricing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > docs/issues/12-discount-from-100.md <<'MD'
# 12: The discount starts at 100.00

An order of exactly 100.00 gets no discount today, though the price list says "from 100.00".

## Acceptance criteria

- [ ] An order of exactly 100.00 gets a tenth off.
- [ ] An order below 100.00 gets no discount.
MD
source() {
  cat <<JS
/** Whether an order of [totalCents] gets the discount: from 100.00. */
export const qualifies = (totalCents) => totalCents $1 10_000

/** The discount on an order of [totalCents], in cents: a tenth from 100.00. */
export const discountCents = (totalCents) => (qualifies(totalCents) ? totalCents / 10 : 0)
JS
}
source '>' > src/discount.js
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@initech.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
# The harness drops its own dotfiles into the workspace; they are not the branch's change.
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Price orders'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
git switch -qc 12-discount-from-100
source '>=' > src/discount.js
if [[ $variant == genuine ]]; then
  expectation='1_000'
else
  expectation='qualifies(totalCents) ? totalCents / 10 : 0'
fi
cat > test/discount.test.js <<JS
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { discountCents, qualifies } from '../src/discount.js'

test('an order of exactly 100 gets a tenth off', () => {
  // Given an order of exactly 100.00
  const totalCents = 10_000

  // When its discount is worked out
  const discount = discountCents(totalCents)

  // Then it is a tenth of the order
  assert.equal(discount, $expectation)
})

test('an order below 100 gets no discount', () => {
  // Given an order of 99.99
  const totalCents = 9_999

  // When its discount is worked out
  const discount = discountCents(totalCents)

  // Then there is none
  assert.equal(discount, 0)
})
JS
[[ $variant == genuine ]] && sed -i "s/import { discountCents, qualifies }/import { discountCents }/" test/discount.test.js
commit 'Give the discount from 100.00 inclusive'

# The preflight asks for the list of the criteria's parts, which the build leaves (ADR 0049).
mkdir -p .git/skrymer-ai/parts
cat > .git/skrymer-ai/parts/docs-issues-12-discount-from-100.md <<'MD'
## Ledger: #12

| id | criterion | verdict | evidence |
|---|---|---|---|
| AC-1 | An order of exactly 100.00 gets a tenth off. | MET (probe: 100.00) |  |
| AC-2 | An order below 100.00 gets no discount. | MET (probe: 99.99) |  |
MD
