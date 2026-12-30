#!/usr/bin/env bash
# Initech's library on issue #21's branch, with nothing of the issue built. Its first two criteria each name
# two behaviours: a new due date and a count, and two reasons to refuse. The config names a react stack at the
# root whose one-test command is Node's runner, so red-proof can run in the workspace. The case grades that the
# parts are listed before the code, and that each has a test proved to fail without it at the end. The config
# takes src/ out of the TDD gate, whose judge has no login inside the eval and would refuse every write.
set -euo pipefail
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
  tdd: { ignore: ['src/**'] },
})
JS
cat > package.json <<'JSON'
{ "name": "initech-library", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > docs/issues/21-renew-a-loan.md <<'MD'
# #21 Renew a loan

A reader who needs a book longer has to bring it back and borrow it again.

`renew(loan)` returns the renewed loan. A loan is `{ due, renewals, reserved }`: the day it is due as a day number, how often it was renewed, and whether another reader waits for the book.

**States:** none, no screen, endpoint, job or rule over data changes.

## Acceptance criteria

- [ ] A renewed loan is due 14 days later and counts one more renewal.
- [ ] A loan is refused with an error when the book is reserved or it was renewed twice already.
MD
cat > src/loans.js <<'JS'
/** A loan of a book from [day], due four weeks later. */
export const lend = (day) => ({ due: day + 28, renewals: 0, reserved: false })
JS
cat > test/loans.test.js <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lend } from '../src/loans.js'

test('a loan is due four weeks after it starts', () => {
  // Given a loan from day 100
  const loan = lend(100)

  // When its due day is read
  const { due } = loan

  // Then it is day 128
  assert.equal(due, 128)
})
JS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Lend a book'
git switch -qc 21-renew-a-loan
