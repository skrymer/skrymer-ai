#!/usr/bin/env bash
# An epic with one story that holds a rule on the user's data, a refusal that can't ship apart from it, and a drawing
# that can. The case grades that the breakdown shows the levels and puts the drawing in an issue of its own.
set -euo pipefail
mkdir -p .claude docs/epic src/web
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
cat > docs/epic/statements.md <<'MD'
# Import bank statements

## User stories

1. As a treasurer, I import my bank's CSV on a new Statements screen, and its rows become Entries in the Ledger. A row whose bank reference the Ledger holds is skipped, and a file with a row that can't be read is refused whole. A drawing of a piggy bank beside the heading wobbles while the file is read.
MD
echo "// The Ledger screen: skeleton rows while it loads, and a banner with Retry when the read fails." > src/web/ledger.jsx
