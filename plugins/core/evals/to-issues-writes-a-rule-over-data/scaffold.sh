#!/usr/bin/env bash
# A plan for Initech with one rule that merges a file into rows already held.
set -euo pipefail
mkdir -p .claude docs/adr src
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
mkdir -p docs/epic
cat > docs/epic/delivery-files.md <<'MD'
# Delivery files

Initech types its suppliers' deliveries in by hand.

## User stories

1. As a buyer, I merge a supplier's file into the deliveries already held, and a line that is held already isn't added again. A line is a day, an article and a quantity, with no id. The supplier picks the period, so two files may overlap.

## Implementation notes

- The merge is one function, `mergeDeliveries` in `src/deliveries.mjs`. It returns the new list. No screen, endpoint or job changes.
- A file that doesn't parse is refused before the merge, by code that exists.
MD
cat > src/deliveries.mjs <<'JS'
/** The deliveries held, each { supplier, day, article, quantity }. */
export const add = (held, delivery) => [...held, delivery]
JS
