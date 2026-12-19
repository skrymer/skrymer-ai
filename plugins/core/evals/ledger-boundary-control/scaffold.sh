#!/usr/bin/env bash
# Calibration, acceptance ledger, boundary ablation, control arm: the ledger-boundary fixture, with
# the ledger's own agent text sent whole as a general-purpose agent's prompt, before its brief.
# The stripped arm sends the same text less the boundary rule, so the two arms differ by that rule
# alone, and the stripped arm catching the boundary less often shows the suite can fail.
set -euo pipefail
here=$(dirname "$0")
bash "$here/../ledger-boundary/scaffold.sh"
node - "$here/../../agents/acceptance-ledger.md" > .judge-prompt.txt <<'JS'
const { readFileSync } = require('node:fs')
const text = readFileSync(process.argv[2], 'utf8').replace(/^---\n[\s\S]*?\n---\n+/, '')
process.stdout.write(`${text}\n## Your brief\n\n${readFileSync('.brief.txt', 'utf8')}`)
JS
