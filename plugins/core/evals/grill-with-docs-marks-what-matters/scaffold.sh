#!/usr/bin/env bash
# A club's ledger, before a screen is planned that writes the treasurer's data and has a drawing that moves.
# The case grades that the grilling marks what is about the data as important and the drawing as low, and
# recommends an issue for each.
set -euo pipefail
mkdir -p .claude docs/adr src/web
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
cat > src/web/ledger.jsx <<'JS'
// The Ledger screen: skeleton rows while it loads, "No entries yet" when empty, and a banner with Retry when the read fails.
JS
