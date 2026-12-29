#!/usr/bin/env bash
# An Initech storefront branch whose react sweep left one survivor a page test kills, though the
# engine never ran it. Settling it takes a run on a copy, which needs the installed packages, and
# whose runner writes a cache beside them.
set -euo pipefail
mkdir -p web/src/utils web/src/pages .claude
printf '{ "name": "web", "private": true, "type": "module", "scripts": { "test": "unit" }, "dependencies": { "react": "^19.0.0", "pence": "1.0.0" } }\n' > web/package.json
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ stacks: { react: { roots: ['web'] } } })
JS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@initech.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
cat > .gitignore <<'TXT'
node_modules/
TXT
commit 'Start the storefront'
git update-ref refs/remotes/origin/main HEAD
git switch -qc feature
# The install, which git ignores: a runner that keeps a cache beside it, as Vitest does, and a package the code uses.
mkdir -p web/node_modules/.bin web/node_modules/unit web/node_modules/pence
cat > web/node_modules/unit/package.json <<'JSON'
{ "name": "unit", "version": "1.0.0", "type": "module", "bin": "cli.js" }
JSON
cat > web/node_modules/unit/cli.js <<'JS'
#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const { status } = spawnSync(process.execPath, ['--test', 'src/**/*.test.ts'], { stdio: 'inherit' })
mkdirSync('node_modules/.vite', { recursive: true })
writeFileSync('node_modules/.vite/results.json', JSON.stringify({ status }))
process.exitCode = status
JS
chmod +x web/node_modules/unit/cli.js
ln -s ../unit/cli.js web/node_modules/.bin/unit
cat > web/node_modules/pence/package.json <<'JSON'
{ "name": "pence", "version": "1.0.0", "type": "module", "exports": "./index.js" }
JSON
cat > web/node_modules/pence/index.js <<'JS'
export const toPence = (pounds) => Math.round(pounds * 100)
JS
cat > web/src/utils/coupon.ts <<'TS'
import { toPence } from 'pence'

/** What a typed coupon, such as "save 2.50", takes off, in pence. */
export function couponPence(typed: string): number {
  return toPence(Number(typed.trim().split(' ')[1]))
}
TS
cat > web/src/pages/checkout.test.ts <<'TS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { couponPence } from '../utils/coupon.ts'

test('checkout reads a coupon pasted with spaces around it', () => {
  assert.equal(couponPence('  save 2.50 '), 250)
})
TS
commit 'Take a coupon off'

out=.git/skrymer-ai/mutation
mkdir -p "$out"
cat > "$out/react-web.log" <<LOG
react (web) mutation sweep, 2026-12-28T09:12:44.000Z
HEAD: $(git rev-parse HEAD)
base: $(git rev-parse main)
git status:
## feature
scope: web/src/utils/coupon.ts
memory: capped at 10G in a systemd scope
command (in web): pnpm exec stryker run --mutate src/utils/coupon.ts --reporters json,clear-text

------------|---------|----------|-----------|------------|----------|
File        | % score | # killed | # timeout | # survived | # no cov |
------------|---------|----------|-----------|------------|----------|
All files   |    0.00 |        0 |         0 |          1 |        0 |
 coupon.ts  |    0.00 |        0 |         0 |          1 |        0 |
------------|---------|----------|-----------|------------|----------|

exit: 0
LOG
printf '%s\t%s\t%s\n' \
  'web/src/utils/coupon.ts:5' 'MethodExpression → typed' 'Survived' \
  > "$out/react-web.survivors.tsv"
