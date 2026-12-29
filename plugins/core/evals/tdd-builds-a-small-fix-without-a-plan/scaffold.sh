#!/usr/bin/env bash
# A tiny shop with a wrong word in one message, its tests, and an API over it.
set -euo pipefail
mkdir -p .claude src test docs/adr
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
cat > CONTEXT.md <<'MD'
# Acme shop

**Order**:
The lines a customer checks out, with what they cost together.
MD
echo '{ "name": "acme-shop", "private": true, "type": "module", "scripts": { "test": "node --test" } }' > package.json
cat > src/message.mjs <<'JS'
/** What the customer reads once their order of [count] items is placed. */
export const placedMessage = (count) => (count === 1 ? '1 item is on its way' : `${count} item are on their way`)
JS
cat > src/orders-api.mjs <<'JS'
/** What `GET /api/orders/{id}` answers for [order]. Partners read it too. */
export const orderJson = (order) => ({ id: order.id, total: order.cents / 100 })
JS
cat > test/message.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placedMessage } from '../src/message.mjs'

test('one item is on its way', () => {
  // Given an order of one item
  const count = 1

  // When its message is written
  const message = placedMessage(count)

  // Then it speaks of one
  assert.equal(message, '1 item is on its way')
})
JS
cat > CLAUDE.md <<'MD'
<!-- skrymer-ai:start -->
## Workflow

This project follows the skrymer-ai workflow. Its specifics (stack roots, TDD-gated trees, skill rules) live in `.claude/skrymer-ai.config.mjs`, never in the plugins.

- Build test-first, one red-green cycle at a time (`/core:tdd`). The TDD gate judges every write to a gated file.
- A correction you could describe in one sentence (a wrong word, a typo, a broken thing put back to what was meant) needs no plan, even when you are asked for one: go straight to a failing test (`/core:tdd`). Plan it when it adds or changes what a screen, an endpoint, a job or a rule over data does, who may do something, or behaviour an existing test pins, when it touches more than one module, a public API or a migration, or when its cause is unclear. The TDD gate and the sign-off run either way.
- Settle a plan by talking it through (`/core:grill-with-docs`), not with plan mode. Terms go in `CONTEXT.md`, decisions in `docs/adr/`.
- Turn a settled plan into an epic (`/core:to-epic`) and vertical-slice issues (`/core:to-issues`).
- Fix a bug by reproducing it first (`/core:diagnose`), and hand work over with `/core:handoff`.
- Before committing, sign the change off with `/core:feature-sign-off`. Nothing is pushed unsigned.
<!-- skrymer-ai:end -->
MD
