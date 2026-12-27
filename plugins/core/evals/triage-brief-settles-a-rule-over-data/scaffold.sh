#!/usr/bin/env bash
# Initech's local tracker holding a request for a rule that merges meter readings into those already held, where the same reading twice is one reading.
set -euo pipefail
mkdir -p .claude docs/adr src
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
mkdir -p .scratch/readings/issues
cat > src/readings.mjs <<'JS'
/** The readings held, each { meter, day, kwh }: what a meter's counter showed at the end of a day. */
export const add = (held, reading) => [...held, reading]
JS
cat > .scratch/readings/issues/01-merge-readings.md <<'MD'
# Merge a meter file into the readings we hold

Status: needs-triage

We type meter readings in by hand. Add `mergeReadings(held, file)` to `src/readings.mjs`, which returns the held readings with the file's added, except those held already. A reading is a meter, a day and what its counter showed at the end of that day, in kWh. The grid company picks the period, so two files may overlap, and it sends a corrected file when a reading was wrong. The file is parsed before this, and nothing shows it on a screen yet.
MD
