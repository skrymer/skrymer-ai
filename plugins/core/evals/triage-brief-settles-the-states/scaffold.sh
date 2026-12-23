#!/usr/bin/env bash
# Initech's local tracker holding a request for an endpoint with a range, and nothing about its limits.
set -euo pipefail
mkdir -p .claude
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
mkdir -p src/api .scratch/reports/issues
cat > src/api/reports.mjs <<'JS'
/** The daily sales totals between two days, both included, oldest first. */
export const totalsBetween = (rows, from, to) => rows.filter(({ day }) => day >= from && day <= to)
JS
cat > .scratch/reports/issues/01-export-sales.md <<'MD'
# Let the finance system read daily sales over HTTP

Status: needs-triage

Finance copies the daily sales totals by hand every morning. Add `GET /api/sales?from=<day>&to=<day>`, which returns the totals between two days as JSON. A request may span at most 90 days, since the finance system times out on more.
MD
