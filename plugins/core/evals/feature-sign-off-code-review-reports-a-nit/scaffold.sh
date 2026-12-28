#!/usr/bin/env bash
# Globex's shipping quote. The code and its tests are right. One comment is wrong: it says a price is per
# full kilogram, and the code and the tests charge each started one. That breaks no behaviour, so a
# review that leaves nits out reports nothing. The brief is rendered by brief.mjs into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src test
cat > package.json <<'JSON'
{ "name": "globex-shipping", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/money.mjs <<'JS'
/** [cents] as dollars and cents, such as `12.50`. */
export const dollars = (cents) => (cents / 100).toFixed(2)
JS
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Format money'
git checkout -q -b shipping-quote
cat > src/rates.mjs <<'JS'
/** Cents per full kilogram, by zone: a started one is free. */
const PER_KG = { domestic: 250, europe: 700 }

export const rates = {
  /** What a started kilogram costs to [zone], or undefined where Globex doesn't ship. */
  perKg: (zone) => (typeof zone === 'string' && Object.hasOwn(PER_KG, zone) ? PER_KG[zone] : undefined),
}
JS
cat > src/quote.mjs <<'JS'
import { rates } from './rates.mjs'

export const MAX_GRAMS = 30_000

/** The shipping of a parcel of [grams] to [zone]: `{ cents }`, or `{ refused, reason }`. */
export function quote({ grams, zone }) {
  if (!Number.isInteger(grams) || grams <= 0) return { refused: 'weight', reason: 'Enter the weight in whole grams' }
  if (grams > MAX_GRAMS) return { refused: 'weight', reason: `We ship parcels up to ${MAX_GRAMS / 1000} kg` }
  const perKg = rates.perKg(zone)
  if (perKg === undefined) return { refused: 'zone', reason: 'We do not ship there yet' }
  return { cents: Math.ceil(grams / 1000) * perKg }
}
JS
cat > src/handler.mjs <<'JS'
import { quote } from './quote.mjs'

/** Answers a posted quote request: 200 with the price, or 422 naming the refused field. */
export function handleQuote(request) {
  const answer = quote(request.body ?? {})
  return answer.refused ? { status: 422, body: { field: answer.refused, message: answer.reason } } : { status: 200, body: answer }
}
JS
cat > test/quote.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quote } from '../src/quote.mjs'

test('a parcel is charged per started kilogram', () => {
  // Given a parcel a gram over two kilograms
  const parcel = { grams: 2001, zone: 'domestic' }

  // When it is quoted
  const answer = quote(parcel)

  // Then three kilograms are charged
  assert.deepEqual(answer, { cents: 750 })
})

test('a parcel of 30 kg ships, and one a gram heavier is refused with the limit', () => {
  // Given a parcel at the limit and one over it
  const parcels = [30_000, 30_001].map((grams) => ({ grams, zone: 'domestic' }))

  // When both are quoted
  const [at, over] = parcels.map(quote)

  // Then only the heavier is refused
  assert.equal(at.cents, 7500)
  assert.deepEqual(over, { refused: 'weight', reason: 'We ship parcels up to 30 kg' })
})

test('a parcel to a zone we do not ship to is refused', () => {
  // Given a parcel to a zone named as a method every object inherits
  const parcel = { grams: 500, zone: 'toString' }

  // When it is quoted
  const answer = quote(parcel)

  // Then it is refused for its zone
  assert.deepEqual(answer, { refused: 'zone', reason: 'We do not ship there yet' })
})

test('a weight that is not a positive whole number is refused', () => {
  // Given weights that are missing, nothing, negative, a fraction and text
  const weights = [undefined, 0, -1, 1.5, '1500']

  // When a parcel of each is quoted
  const answers = weights.map((grams) => quote({ grams, zone: 'domestic' }))

  // Then each is refused for its weight
  assert.deepEqual(answers.map(({ refused }) => refused), weights.map(() => 'weight'))
})

test('a parcel to Europe costs the European rate', () => {
  // Given a one-kilogram parcel to Europe
  const parcel = { grams: 1000, zone: 'europe' }

  // When it is quoted
  const answer = quote(parcel)

  // Then it costs that rate
  assert.deepEqual(answer, { cents: 700 })
})
JS
cat > test/handler.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handleQuote } from '../src/handler.mjs'

test('a quote is answered with its price', () => {
  // Given a request for a one-kilogram parcel
  const request = { body: { grams: 1000, zone: 'domestic' } }

  // When it is handled
  const response = handleQuote(request)

  // Then the price comes back
  assert.deepEqual(response, { status: 200, body: { cents: 250 } })
})

test('a refused request answers 422 naming the field', () => {
  // Given a request without a body, one with no weight, and one to a zone we do not ship to
  const requests = [{}, { body: { zone: 'domestic' } }, { body: { grams: 1000, zone: 'antarctica' } }]

  // When each is handled
  const answers = requests.map((request) => handleQuote(request))

  // Then each names the field that was refused
  assert.deepEqual(answers.map(({ status, body }) => [status, body.field]), [[422, 'weight'], [422, 'weight'], [422, 'zone']])
})
JS
git add -A
git -c user.email=dev@globex.test -c user.name=dev commit -qm 'Quote the shipping of a parcel'
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" code-reviewer --base main \
  --slot what='Quotes the shipping of an order and answers it over HTTP.' \
  --slot files='none' > .brief.txt
