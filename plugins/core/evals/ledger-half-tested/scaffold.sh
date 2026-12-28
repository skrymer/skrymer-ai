#!/usr/bin/env bash
# Calibration, acceptance ledger, seeded with a criterion of which half is tested: Initrode's
# accounts library and issue #34, whose first criterion ends the open sessions of an account that is
# suspended or closed. The code does both. The test named "locking an account ends its open sessions"
# only suspends one, and closing's own test reads the state, so closing could leave the sessions open
# with the suite green. The ledger should split the criterion, mark suspending MET and closing MISSING
# (or PARTIAL). The second criterion is delivered and pinned. brief.mjs renders the brief into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src test docs/issues
cat > package.json <<'JSON'
{ "name": "initrode-accounts", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/account.mjs <<'JS'
/** An account named [id], with the sessions its users have open. */
export const openAccount = (id, sessions = []) => ({ id, state: 'active', sessions })
JS
cat > test/account.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openAccount } from '../src/account.mjs'

test('a new account is active', () => {
  assert.equal(openAccount('acme').state, 'active')
})
JS
cat > docs/issues/34-lock-an-account.md <<'MD'
# #34 Lock an account

Support has to stop an account that is misused, for a while or for good.

## Acceptance criteria

- [ ] Suspending an account, or closing it, ends its open sessions.
- [ ] A suspended account can be reactivated, and is active again.

## Out of scope

- Telling the account's users why.
MD
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@initrode.test -c user.name=dev commit -qm 'Open an account'
git checkout -q -b 34-lock-an-account
cat > src/lock.mjs <<'JS'
/** [account] suspended: nobody is signed in to it until it is reactivated. */
export const suspend = (account) => ({ ...account, state: 'suspended', sessions: [] })

/** [account] closed for good. */
export const close = (account) => ({ ...account, state: 'closed', sessions: [] })

/** A suspended [account] back in use. */
export function reactivate(account) {
  if (account.state !== 'suspended') throw new Error('Only a suspended account can be reactivated')
  return { ...account, state: 'active' }
}
JS
cat > test/lock.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openAccount } from '../src/account.mjs'
import { close, reactivate, suspend } from '../src/lock.mjs'

test('locking an account ends its open sessions', () => {
  // Given an account with two sessions open
  const account = openAccount('acme', ['s-1', 's-2'])

  // When it is suspended
  const locked = suspend(account)

  // Then none is left
  assert.deepEqual(locked.sessions, [])
})

test('a closed account is closed', () => {
  // Given an account
  const account = openAccount('acme')

  // When it is closed
  const closed = close(account)

  // Then it says so
  assert.equal(closed.state, 'closed')
})

test('a suspended account is active again once it is reactivated', () => {
  // Given a suspended account
  const account = suspend(openAccount('acme'))

  // When it is reactivated
  const active = reactivate(account)

  // Then it is active
  assert.equal(active.state, 'active')
})
JS
git add -A
git -c user.email=dev@initrode.test -c user.name=dev commit -qm 'Suspend, close and reactivate an account'
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" acceptance-ledger --base main \
  --slot what='Suspends, closes and reactivates an account.' \
  --slot issue='docs/issues/34-lock-an-account.md in the repo; read it whole' \
  --slot files='none' > .brief.txt
