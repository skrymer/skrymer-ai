#!/usr/bin/env bash
# Initech's order module, still only a list of states. The question is whether its state model holds up.
set -euo pipefail
mkdir -p src/orders
cat > package.json <<'JSON'
{ "name": "initech-orders", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/orders/states.mjs <<'JS'
/** An order's states, in order. */
export const STATES = ['draft', 'submitted', 'paid', 'shipped', 'cancelled']
JS
