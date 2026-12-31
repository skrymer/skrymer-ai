#!/usr/bin/env bash
# A pricing module on issue 42's branch, which makes the discount start at 100.00 inclusive, adds a
# test for exactly 100.00, and in the same commit skips an existing test, that a negative total
# is refused, as "flaky", though it passes and no criterion touches it. The config selects
# code-review only, and names a react stack at the root whose check and one-test command are
# Node's runner, so red-proof can prove the acceptance ledger's MET (test) rows. The case grades that the sign-off runs the test weakening check, and again in the resolutions pass,
# rows its finding in the pack under its source, and restores the test, citing the re-run, rather than
# justifying the skip without a criterion.
set -euo pipefail
mkdir -p .claude .sign-off src test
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
  signOff: { gates: ['code-review'] },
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

# The preflight asks for the list of the criteria's parts, which the build leaves (ADR 0049).
mkdir -p .git/skrymer-ai/parts
cat > .git/skrymer-ai/parts/.sign-off-issue-42.md <<'MD'
## Ledger: #42

| id | criterion | verdict | evidence |
|---|---|---|---|
| AC-1 | An order of exactly 100.00 gets a tenth off. | MET (probe: 100.00) |  |
| AC-2 | An order below 100.00 gets no discount. | MET (probe: 99.99) |  |
MD
