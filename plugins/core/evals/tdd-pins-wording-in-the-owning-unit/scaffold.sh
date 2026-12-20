#!/usr/bin/env bash
# An empty Node project for Globex's transfers.
set -euo pipefail
mkdir -p src test
cat > package.json <<'JSON'
{ "name": "globex-transfers", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
