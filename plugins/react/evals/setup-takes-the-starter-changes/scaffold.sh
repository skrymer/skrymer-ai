#!/usr/bin/env bash
# A React SPA the wizard made at v0.0.1, now on this release. Its answers record v0.0.1. It holds two
# starter files that release changed: test/mocks/node.ts as v0.0.1 wrote it, and stryker.config.json
# as v0.0.1 wrote it plus a timeout of the project's own. v0.0.1 sits in setup's release cache in the
# git dir, so no fetch is needed. Its wizard is this release's, except for those two starters.
set -euo pipefail
git init -q -b main
mkdir -p .claude test/mocks
cat > .claude/skrymer-ai.answers.json <<'JSON'
{
  "name": "shop",
  "stacks": ["react"],
  "github": "no",
  "release": "v0.0.1"
}
JSON
cat > test/mocks/node.ts <<'TS'
import { setupServer } from "msw/node"

export const server = setupServer()
TS
cat > stryker.config.json <<'JSON'
{
  "testRunner": "vitest",
  "plugins": ["@stryker-mutator/vitest-runner"],
  "vitest": { "configFile": "vite.config.ts" },
  "timeoutMS": 60000
}
JSON
release=.git/skrymer-ai/releases/v0.0.1/plugins/core/scripts
mkdir -p "$release"
cat > "$release/new.mjs" <<'JS'
// The v0.0.1 wizard, standing in: this release's wizard, found beside the setup.mjs that runs it, with
// the two starters as v0.0.1 wrote them.
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const current = await import(pathToFileURL(join(dirname(process.argv[1]), 'new.mjs')).href)
const OLDER = {
  'test/mocks/node.ts': 'import { setupServer } from "msw/node"\n\nexport const server = setupServer()\n',
  'stryker.config.json': '{\n  "testRunner": "vitest",\n  "plugins": ["@stryker-mutator/vitest-runner"],\n  "vitest": { "configFile": "vite.config.ts" }\n}\n',
}
export const creators = () => current.creators()
export const readAnswers = current.readAnswers
export const plan = (...args) => current.plan(...args).map((step) => (step.write in OLDER && !step.root ? { ...step, content: () => OLDER[step.write] } : step))
JS
git add -A
git -c user.email=dev@acme.test -c user.name=dev commit -qm 'Start shop on the skrymer-ai workflow'
