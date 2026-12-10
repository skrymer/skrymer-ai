#!/usr/bin/env bash
# Initech's billing project, with no late-fee module yet, so the first run of a new test can't find it.
set -euo pipefail
mkdir -p src test
cat > package.json <<'JSON'
{ "name": "initech-billing", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
