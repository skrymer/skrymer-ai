/**
 * What API responses cost at Anthropic's list price, for the rework report. On a subscription nobody
 * is billed this: it is one figure for kinds of tokens whose prices differ up to a hundredfold.
 *
 * To update it, read the page again, change the table and `READ`, and add each new model.
 */

export const SOURCE = 'https://platform.claude.com/docs/en/about-claude/pricing'
/** The day the table was read from `SOURCE`. */
export const READ = '2026-12-26'

/** The kinds of tokens a response has, in the order the table prices them, each with what a report calls it. */
export const KINDS = { input: 'input', write5m: 'cache writes, 5 min', write1h: 'cache writes, 1 h', read: 'cache reads', output: 'output' }

/** Dollars per million tokens of each kind, in the order of `KINDS`, which is the page's own. */
const PRICES = {
  'claude-fable-5-2': [8, 10, 16, 0.2, 40],
  'claude-fable-5-1': [10, 12.5, 20, 0.25, 50],
  'claude-fable-5': [10, 12.5, 20, 1, 50],
  'claude-opus-5-6': [4, 5, 8, 0.2, 20],
  'claude-opus-5-5': [4, 5, 8, 0.2, 20],
  'claude-opus-5': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-8': [5, 6.25, 10, 0.5, 25],
  'claude-sonnet-5-6': [2, 2.5, 4, 0.1, 10],
  'claude-sonnet-5-5': [2, 2.5, 4, 0.1, 10],
  'claude-sonnet-5': [2, 2.5, 4, 0.2, 10],
  'claude-haiku-5-5': [0.1, 0.125, 0.2, 0.01, 0.5],
  'claude-haiku-4-5': [1, 1.25, 2, 0.1, 5],
}

/** The prices of a model whose prompt is longer than a limit, which a response over it pays for all its tokens. */
const LONG = { 'claude-haiku-5-5': { over: 100_000, prices: [0.5, 0.625, 1, 0.05, 2.5] } }

/** The tokens of each kind in a response's [usage]. A cache write whose lifetime isn't given is a five-minute one, the API's default. */
function tokensOf(usage) {
  const write1h = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0
  return {
    input: usage.input_tokens ?? 0,
    write5m: Math.max((usage.cache_creation_input_tokens ?? 0) - write1h, 0),
    write1h,
    read: usage.cache_read_input_tokens ?? 0,
    output: usage.output_tokens ?? 0,
  }
}

/** The prices [model] has for a response with [tokens], or null where the table can't tell: a model it lacks, or one run in fast mode or in the US alone, which cost more. */
function pricesFor(model, tokens, { speed, inference_geo: geo }) {
  if (speed === 'fast' || geo === 'us') return null
  const id = String(model).replace(/-\d{8}$/, '')
  const long = LONG[id]
  return long && tokens.input + tokens.write5m + tokens.write1h + tokens.read > long.over ? long.prices : (PRICES[id] ?? null)
}

/**
 * What [responses], each with its `model` and `usage`, cost together: `usd`, their `tokens` by kind,
 * and `unpriced`, the models of those left out of `usd`. One with no tokens needs no price.
 */
export function costOf(responses) {
  const tokens = Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, 0]))
  const unpriced = new Set()
  let usd = 0
  for (const { model, usage } of responses) {
    const own = tokensOf(usage)
    const counts = Object.values(own)
    for (const kind of Object.keys(KINDS)) tokens[kind] += own[kind]
    if (!counts.some(Boolean)) continue
    const prices = pricesFor(model, own, usage)
    if (prices) usd += counts.reduce((sum, count, i) => sum + count * prices[i], 0) / 1e6
    else unpriced.add(`${model}${usage.speed === 'fast' ? ' in fast mode' : usage.inference_geo === 'us' ? ' in the US alone' : ''}`)
  }
  return { usd, tokens, unpriced: [...unpriced] }
}
