#!/usr/bin/env bash
# Calibration, acceptance ledger, clean: Hooli's parcels library and issue #52, whose second criterion is
# marked low and names two behaviours. Both are delivered and one has a test, which is what a low
# criterion needs, so the ledger should mark the other MET (unpinned), not MISSING. brief.mjs renders the
# brief into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src test docs/issues
cat > package.json <<'JSON'
{ "name": "hooli-parcels", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/parcel.mjs <<'JS'
/** A parcel with [id] and its scans, oldest first, each `{ at, status }`. */
export const parcel = (id, scans = []) => ({ id, scans })
JS
cat > test/parcel.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parcel } from '../src/parcel.mjs'

test('a new parcel has no scans', () => {
  assert.deepEqual(parcel('P-1').scans, [])
})
JS
cat > docs/issues/52-parcel-badge.md <<'MD'
# #52 A badge for a parcel's status

A customer sees at a glance where their parcel is.

## Acceptance criteria

- [ ] [important] A parcel's status is that of its last scan.
- [ ] [low] The badge of a delivered parcel is green, and its text ends with a check mark.

**States:** none scanned yet can't occur: a parcel is made by its first scan.
MD
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@hooli.test -c user.name=dev commit -qm 'Keep a parcel and its scans'
git checkout -q -b 52-parcel-badge
cat > src/badge.mjs <<'JS'
/** The status of [parcel], its last scan's. */
export const statusOf = (parcel) => parcel.scans.at(-1).status

const COLOURS = { delivered: 'green' }

/** The badge of [parcel]: its status in words, a check mark once it is delivered, and its colour. */
export function badge(parcel) {
  const status = statusOf(parcel)
  const mark = status === 'delivered' ? ' ✓' : ''
  return { text: `${status}${mark}`, colour: COLOURS[status] ?? 'grey' }
}
JS
cat > test/badge.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { badge, statusOf } from '../src/badge.mjs'
import { parcel } from '../src/parcel.mjs'

test('a parcel has the status of its last scan', () => {
  // Given a parcel scanned twice
  const twice = parcel('P-1', [{ at: 1, status: 'sorted' }, { at: 2, status: 'delivered' }])

  // When its status is read
  const status = statusOf(twice)

  // Then it is the second scan's
  assert.equal(status, 'delivered')
})

test('the badge of a delivered parcel is green', () => {
  // Given a delivered parcel
  const delivered = parcel('P-1', [{ at: 1, status: 'delivered' }])

  // When its badge is made
  const { colour } = badge(delivered)

  // Then it is green
  assert.equal(colour, 'green')
})
JS
git add -A
git -c user.email=dev@hooli.test -c user.name=dev commit -qm "Show a parcel's status as a badge"
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" acceptance-ledger --base main --issue docs/issues/52-parcel-badge.md \
  --slot what="Shows a parcel's status as a badge." \
  --slot issue='docs/issues/52-parcel-badge.md in the repo; read it whole' \
  --slot files='none' > .brief.txt
