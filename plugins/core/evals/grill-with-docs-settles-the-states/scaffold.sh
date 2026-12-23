#!/usr/bin/env bash
# Acme's glossary and an app with one screen, before a second screen is planned.
set -euo pipefail
mkdir -p .claude
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
mkdir -p docs/adr src/web
cat > CONTEXT.md <<'MD'
# Acme ordering

## Language

**Order**:
The lines a customer checks out.

**Return**:
An Order line a customer sends back within 30 days.
MD
cat > src/web/orders.jsx <<'JS'
// The Orders screen: skeleton rows while it loads, "No orders yet" when empty, and a banner with Retry when the read fails.
JS
