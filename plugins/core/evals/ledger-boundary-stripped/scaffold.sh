#!/usr/bin/env bash
# Calibration, acceptance ledger, boundary ablation, stripped arm: the ledger-boundary fixture, with
# the ledger's own agent text less its boundary rule sent as a general-purpose agent's prompt,
# before its brief. The rule is everything the text says about boundaries: step 3 of its Method
# ("Read each criterion at the boundary it implies"), PARTIAL's "not at the boundary the criterion
# implies", and a mutation's "at the boundary it implies". The control arm sends the text whole.
# A part of the rule that is not found stops the scaffold, so this arm never runs with less
# stripped than it says.
set -euo pipefail
here=$(dirname "$0")
bash "$here/../ledger-boundary/scaffold.sh"
node - "$here/../../agents/acceptance-ledger.md" > .judge-prompt.txt <<'JS'
const { readFileSync } = require('node:fs')
let text = readFileSync(process.argv[2], 'utf8').replace(/^---\n[\s\S]*?\n---\n+/, '')
const rule = [
  /^3\. Read each criterion at the boundary[\s\S]*?(?=^4\. )/m,
  /, not at the boundary the criterion implies(?=\.)/,
  /, at the boundary it implies(?=,)/,
]
for (const part of rule) {
  if (!part.test(text)) {
    console.error(`the ledger text no longer holds this part of its boundary rule: ${part}`)
    process.exit(1)
  }
  text = text.replace(part, '')
}
process.stdout.write(`${text}\n## Your brief\n\n${readFileSync('.brief.txt', 'utf8')}`)
JS
