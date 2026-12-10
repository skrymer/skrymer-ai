#!/usr/bin/env bash
# Initech's local tracker, whose roles map to the project's own labels, holding one issue awaiting triage.
set -euo pipefail
mkdir -p .claude
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local', labels: { 'ready-for-agent': 'agent-ready', 'needs-triage': 'inbox' } } })
JS
mkdir -p .scratch/csv-export/issues
cat > .scratch/csv-export/issues/01-export-invoices-as-csv.md <<'MD'
# Export invoices as CSV

Status: inbox

Finance wants a "Download CSV" button on the invoices page that exports the invoices currently filtered, one row each: number, customer, issued date, amount, paid (yes/no).

## Acceptance criteria

- The CSV has a header row and one row per filtered invoice
- Amounts use two decimals and no currency symbol
- An empty filter result downloads a CSV with only the header
MD
