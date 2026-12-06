#!/usr/bin/env bash
# A React app with a project config that names a root which no longer exists.
set -euo pipefail
mkdir -p web .claude
printf '{ "name": "web", "private": true, "dependencies": { "react": "^19.0.0" } }\n' > web/package.json
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ stacks: { react: { roots: ['frontend'] } } })
JS
