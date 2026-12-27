#!/usr/bin/env bash
# Acme's ordering app, before an open order can be cancelled from its details.
set -euo pipefail
mkdir -p .claude docs/adr src
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
mkdir -p src/web
cat > CONTEXT.md <<'MD'
# Acme ordering

**Order**:
The lines a customer checks out. It is open until it ships or its customer cancels it, and neither can be undone.
MD
cat > src/web/orders.jsx <<'JS'
// The Orders screen: skeleton rows while it loads, "No orders yet" when empty, and a banner with Retry when the read fails.
// An Order's row opens its details in a sheet beside the table.
JS
