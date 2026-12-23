#!/usr/bin/env bash
# An epic for Acme with a screen on two requests, an endpoint with a range, and a change with neither.
set -euo pipefail
mkdir -p .claude
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
mkdir -p docs/epic src/api src/web
cat > docs/epic/order-insights.md <<'MD'
# Order insights

Acme's buyers can't see what they spend.

## User stories

1. As a buyer, I open the Insights screen and see my spend per month in a chart and my ten latest orders in a table. The chart and the table load from two separate requests.
2. As a partner system, I call `GET /api/spend?months=N` and get the last N months of spend, for 1 to 24 months.
3. As a developer, I find the spend sum in one place: today the same rounding helper is copied into three modules.

## Implementation notes

- Each story is one slice. The screen in story 1 has its own backend requests and doesn't use the endpoint in story 2.
MD
echo "// api" > src/api/orders.mjs
echo "// web app" > src/web/app.jsx
