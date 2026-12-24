#!/usr/bin/env bash
# A shop whose bulk discount came in with the import of an older code base, which no issue asked for, and a later feature that prints the total.
set -euo pipefail
git init -q -b main
git config user.email dev@example.com && git config user.name Dev
mkdir -p .claude src docs/tracker
echo "export default { tracker: { kind: 'github' } }" > .claude/skrymer-ai.config.mjs
echo '{ "name": "shop", "type": "module" }' > package.json
cat > src/total.mjs <<'JS'
/** What [items] of [cents] each cost together, less a tenth for ten items or more. */
export const total = (items, cents) => (items > 10 ? items * cents * 0.9 : items * cents)
JS
git add -A && git commit -qm "Import the old shop"
cat > src/receipt.mjs <<'JS'
import { total } from './total.mjs'

/** The receipt's last line, with the bulk discount in it. */
export const lastLine = (items, cents) => `Total: ${(total(items, cents) / 100).toFixed(2)}`
JS
git add -A && git commit -qm "Print the discounted total on the receipt (#12)"
cat > docs/tracker/14.md <<'MD'
title:	Ten items get no discount
state:	OPEN
author:	pat
labels:	bug, needs-triage
number:	14
--
An order of 10 items should get the bulk discount, "10 items or more". It pays the full price. 11 items get it.
MD
git add -A && git commit -qm "Save the open issue"
