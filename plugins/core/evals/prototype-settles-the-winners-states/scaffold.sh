#!/usr/bin/env bash
# Initech's dashboard prototype with two variants, built and waiting for its verdict, and the issue it was for.
set -euo pipefail
mkdir -p .claude
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
mkdir -p src/dashboard/prototype .scratch/dashboard/issues
cat > package.json <<'JSON'
{ "name": "initech-dashboard", "private": true, "type": "module", "scripts": { "dev": "vite", "test": "vitest run" } }
JSON
cat > src/dashboard/prototype/dashboard.prototype.jsx <<'JS'
// Two variants of the dashboard, switchable via ?variant=. Both read the sales and the stock from two requests.
export const VariantA = ({ sales, stock }) => <main><SalesChart rows={sales} /><StockTable rows={stock} /></main>
export const VariantB = ({ sales, stock }) => <main><StockTable rows={stock} /><aside><SalesChart rows={sales} /></aside></main>
JS
cat > .scratch/dashboard/issues/01-dashboard.md <<'MD'
# A dashboard with sales and stock

Status: ready-for-agent

A manager sees this week's sales in a chart and the stock in a table. The sales come from `GET /api/sales`, the stock from `GET /api/stock`.

## Acceptance criteria

- [ ] The chart shows this week's sales
- [ ] The table shows each product's stock
MD
