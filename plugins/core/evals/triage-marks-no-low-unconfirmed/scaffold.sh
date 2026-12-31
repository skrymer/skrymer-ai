#!/usr/bin/env bash
# A request with a part on the user's data and a part on looks, triaged while nobody is there to confirm a level.
# The case grades that the criterion on the data is marked important and that no criterion is marked low.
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
cat > .scratch/ledger/issues/01-import-statement.md <<'MD'
# Import a bank statement

Status: needs-triage

The treasurer types every bank row into the Ledger by hand. Let them import the bank's CSV
(`date,reference,cents`, one row a line). A row whose reference the Ledger already holds is skipped,
so importing the same file twice adds nothing. A line that can't be read refuses the whole file and
is named. The import's log line is printed in green when it worked.
MD
