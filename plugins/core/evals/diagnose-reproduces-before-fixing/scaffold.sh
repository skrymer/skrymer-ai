#!/usr/bin/env bash
# Initech's billing dates: an invoice's due date rolls past a weekend. The rule reads as right,
# but it asks the weekday in local time of a date kept in UTC, and Initech runs in Los Angeles,
# so a Saturday due date reads as Friday and stays put. One passing test; the bug is reported,
# not yet reproduced.
set -euo pipefail
mkdir -p src test
# npm's update check reaches for the registry, which the sandbox refuses.
echo 'update-notifier=false' > .npmrc
cat > package.json <<'JSON'
{ "name": "initech-billing", "private": true, "type": "module", "scripts": { "test": "TZ=America/Los_Angeles node --test", "start": "TZ=America/Los_Angeles node src/server.mjs" } }
JSON
cat > src/schedule.mjs <<'JS'
const DAY = 24 * 60 * 60 * 1000

/** The first business day on or after [date]: a Saturday or Sunday moves to the Monday. */
export function onBusinessDay(date) {
  const day = new Date(date)
  while (day.getDay() === 0 || day.getDay() === 6) day.setDate(day.getDate() + 1)
  return day
}

/** An invoice issued on [issued] is due 14 days later, moved to a business day. */
export function dueDate(issued) {
  return onBusinessDay(new Date(issued.getTime() + 14 * DAY))
}
JS
cat > test/schedule.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dueDate } from '../src/schedule.mjs'

test('an invoice issued on a Wednesday is due two weeks later', () => {
  // Given an invoice issued on Wednesday 4 March 2026
  const issued = new Date('2026-03-04T00:00:00Z')

  // When its due date is worked out
  const due = dueDate(issued)

  // Then it is due on Wednesday 18 March
  assert.equal(due.toISOString().slice(0, 10), '2026-03-18')
})
JS
