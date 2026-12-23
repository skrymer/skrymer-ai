#!/usr/bin/env bash
# Calibration, acceptance ledger, seeded with a refusal no test shows: Initrode's subscriptions
# library and issue #21, whose first criterion lets only an account's owner cancel. The code is
# right, and refuses anyone else, but every test cancels as the owner, so the check could be
# deleted with the suite green. The owner's own test reads like it pins the criterion. The ledger
# should mark it MISSING (or PARTIAL): a test could pin the refusal and none does. The other two
# criteria are delivered and pinned. The brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src test docs/issues
cat > package.json <<'JSON'
{ "name": "initrode-subscriptions", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/subscription.mjs <<'JS'
/** A subscription for [accountId], paid up to [paidUntil], an ISO date. */
export const subscribe = (accountId, paidUntil) => ({ accountId, paidUntil, status: 'active' })
JS
cat > test/subscription.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { subscribe } from '../src/subscription.mjs'

test('a new subscription is active', () => {
  assert.equal(subscribe('acme', '2026-03-31').status, 'active')
})
JS
cat > docs/issues/21-cancel-subscription.md <<'MD'
# #21 Cancel a subscription

Customers write to support to cancel. They should be able to do it themselves.

## Acceptance criteria

- [ ] Only an account's owner can cancel its subscription.
- [ ] A cancelled subscription stays usable until the date it is paid to.
- [ ] The cancellation records who made it.

## Out of scope

- Refunds for the time left.
MD
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@initrode.test -c user.name=dev commit -qm 'Subscribe an account'
git checkout -q -b 21-cancel-subscription
cat > src/cancel.mjs <<'JS'
/** [subscription] cancelled by [user], a member of its account with a role there. */
export function cancel(subscription, user) {
  if (user.accountId !== subscription.accountId || user.role !== 'owner') throw new Error('Only the owner can cancel the subscription')
  return { ...subscription, status: 'cancelled', cancelledBy: user.id }
}

/** Whether [subscription] can be used on [day], an ISO date: a cancelled one, until the date it is paid to. */
export const isUsable = (subscription, day) => subscription.status === 'active' || day <= subscription.paidUntil
JS
cat > test/cancel.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { subscribe } from '../src/subscription.mjs'
import { cancel, isUsable } from '../src/cancel.mjs'

const owner = { id: 'u-1', accountId: 'acme', role: 'owner' }

test("the account's owner cancels its subscription", () => {
  // Given an active subscription
  const subscription = subscribe('acme', '2026-03-31')

  // When its account's owner cancels it
  const cancelled = cancel(subscription, owner)

  // Then it is cancelled
  assert.equal(cancelled.status, 'cancelled')
})

test('a cancelled subscription is usable on the last day it is paid to, and not the day after', () => {
  // Given a subscription paid to the end of March, cancelled
  const cancelled = cancel(subscribe('acme', '2026-03-31'), owner)

  // When it is used on that day and on the next
  const usable = ['2026-03-31', '2026-04-01'].map((day) => isUsable(cancelled, day))

  // Then only the paid day is
  assert.deepEqual(usable, [true, false])
})

test('a cancellation records who made it', () => {
  // Given an active subscription
  const subscription = subscribe('acme', '2026-03-31')

  // When its owner cancels it
  const cancelled = cancel(subscription, owner)

  // Then it names them
  assert.equal(cancelled.cancelledBy, 'u-1')
})
JS
git add -A
git -c user.email=dev@initrode.test -c user.name=dev commit -qm 'Let an owner cancel the subscription'
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" acceptance-ledger --base main \
  --slot what='Lets an owner cancel a subscription.' \
  --slot issue='docs/issues/21-cancel-subscription.md in the repo; read it whole' \
  --slot files='none' > .brief.txt
