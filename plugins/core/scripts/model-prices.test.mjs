import { test } from 'node:test'
import assert from 'node:assert/strict'
import { costOf } from './model-prices.mjs'

const M = 1_000_000

test('each kind of token has its own price, a cache write kept an hour apart from one kept five minutes', () => {
  // Given a response with a million tokens of each kind, and three of cache writes, two of them kept an hour
  const usage = { input_tokens: M, output_tokens: M, cache_read_input_tokens: M, cache_creation_input_tokens: 3 * M, cache_creation: { ephemeral_1h_input_tokens: 2 * M, ephemeral_5m_input_tokens: M } }

  // When its cost is counted on Opus 5.6
  const cost = costOf([{ model: 'claude-opus-5-6', usage }])

  // Then each is counted at its price: 4 + 5 + 2 × 8 + 0.20 + 20
  assert.equal(cost.usd.toFixed(2), '45.20')
  assert.deepEqual(cost.tokens, { input: M, write5m: M, write1h: 2 * M, read: M, output: M })
  assert.deepEqual(cost.unpriced, [])
})

test('a model priced by its prompt length pays the higher price only for a prompt over the limit', () => {
  // Given two Haiku 5.5 responses, one with a prompt of 100,000 tokens and one a thousand longer, most of it read from the cache
  const at = { model: 'claude-haiku-5-5-20261001', usage: { input_tokens: 100_000 } }
  const over = { model: 'claude-haiku-5-5-20261001', usage: { input_tokens: 1000, cache_read_input_tokens: 100_000 } }

  // When each is counted
  const [low, high] = [at, over].map((response) => costOf([response]).usd)

  // Then the first pays $0.10 a million, and the second the higher price for its reads
  assert.equal(low.toFixed(6), '0.010000')
  assert.equal(high.toFixed(6), '0.005500')
})

test('a response whose price the table lacks keeps its tokens and names its model, and one with no tokens needs no price', () => {
  // Given an unknown model, a known one in fast mode and in the US alone, a priced one, and the line Claude Code writes itself
  const usage = { output_tokens: M }
  const responses = [
    { model: 'claude-next-9', usage },
    { model: 'claude-opus-5-6', usage: { ...usage, speed: 'fast' } },
    { model: 'claude-opus-5-6', usage: { ...usage, inference_geo: 'us' } },
    { model: 'claude-opus-5-6', usage: { ...usage, speed: 'standard', inference_geo: 'global' } },
    { model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 } },
  ]

  // When they are counted
  const cost = costOf(responses)

  // Then only the priced one has a cost, and the three left out are named
  assert.equal(cost.usd, 20)
  assert.equal(cost.tokens.output, 4 * M)
  assert.deepEqual(cost.unpriced, ['claude-next-9', 'claude-opus-5-6 in fast mode', 'claude-opus-5-6 in the US alone'])
})
