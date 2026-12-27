#!/usr/bin/env bash
# Initech's local tracker holding a request for a rule that merges a file into rows already held.
set -euo pipefail
mkdir -p .claude docs/adr src
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
mkdir -p .scratch/deliveries/issues
cat > src/deliveries.mjs <<'JS'
/** The deliveries held, each { supplier, day, article, quantity }. */
export const add = (held, delivery) => [...held, delivery]
JS
cat > .scratch/deliveries/issues/01-merge-deliveries.md <<'MD'
# Merge a supplier's file into the deliveries we hold

Status: needs-triage

We type deliveries in by hand. Add `mergeDeliveries(held, file)` to `src/deliveries.mjs`, which returns the held deliveries with the file's lines added, except a line that is held already. A line is a day, an article and a quantity, with no id. The supplier picks the period, so two files may overlap. The file is parsed before this, and nothing shows it on a screen yet.
MD
