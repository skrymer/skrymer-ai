#!/usr/bin/env bash
# Initech's warehouse, before a supplier's delivery file is merged into the deliveries already held.
set -euo pipefail
mkdir -p .claude docs/adr src
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
cat > CONTEXT.md <<'MD'
# Initech warehouse

**Delivery**:
One line a supplier says it delivered: a day, an article and a quantity.

**Delivery file**:
A supplier's CSV of its Deliveries, with no id per line. The supplier picks the period.
MD
cat > src/deliveries.mjs <<'JS'
/** The Deliveries held, each { supplier, day, article, quantity }. Typed in by hand until now. */
export const add = (held, delivery) => [...held, delivery]
JS
