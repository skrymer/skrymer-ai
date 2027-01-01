#!/usr/bin/env bash
# A request where a fault is seen at once and costs nothing that lasts, triaged while nobody is there to confirm a level.
# The case grades that no criterion is marked at all, since one marked important makes the whole sign-off a full one.
set -euo pipefail
mkdir -p .claude src test .scratch/ledger/issues
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
cat > CONTEXT.md <<'MD'
# Club ledger

## Language

**Ledger**:
Every Entry of one Club, which its yearly accounts are made from.

**Entry**:
One amount in or out of the Ledger, with its date and its bank reference.
MD
cat > src/ledger.mjs <<'JS'
/** [ledger] with [entry] added at its end. */
export const withEntry = (ledger, entry) => [...ledger, entry]
JS
cat > test/ledger.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withEntry } from '../src/ledger.mjs'

test('an entry goes at the end of the ledger', () => {
  assert.deepEqual(withEntry([{ ref: 'a' }], { ref: 'b' }), [{ ref: 'a' }, { ref: 'b' }])
})
JS
cat > .scratch/ledger/issues/01-entry-list.md <<'MD'
# Sort the list of entries by reference

Status: needs-triage

The treasurer reads the Ledger in the order it was typed in. Add `byReference(ledger)` to `src/ledger.mjs`, which
returns the entries sorted by their bank reference for the page that lists them. Only that page uses it, and it
writes nothing.
MD
