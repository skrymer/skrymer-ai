#!/usr/bin/env bash
# A desktop app on a feature branch with a finished, uncommitted change, whose config selects the
# verify walk-through. The eval container is a Linux box with no display and no xvfb-run, so the
# walk-through can't run the app there. The case grades that the sign-off stops before it spawns
# any agent, naming the install (ADR 0042). The stack's check is a no-op, so the build passes.
set -euo pipefail
mkdir -p .claude desktop/scripts desktop/src
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: { desktop: { roots: ['desktop'], check: [['node', '--version']] } },
  tracker: { kind: 'local' },
  signOff: { gates: ['verify'] },
})
JS
cat > desktop/package.json <<'JSON'
{ "name": "initech-desk", "private": true, "type": "module" }
JSON
# The launch contract, printing a launch as the desktop pack's starter does, without Electron installed.
cat > desktop/scripts/launch.ts <<'TS'
console.log(JSON.stringify({ build: [], executablePath: 'electron', args: ['.'], env: {}, mainUrl: 'app://app/' }))
TS
cat > desktop/src/main.ts <<'TS'
/** The window's title. */
export const title = 'Initech'
TS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Add the desktop shell'
git init -q --bare .origin
# The harness drops its own dotfiles into the workspace; they are not the branch's change.
printf '.origin/\n/.*\n' >> .git/info/exclude
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
# The branch's reflog holds its creation alone; a grader holds it so, failing any commit, amend or reset the run makes on it.
git switch -qc window-title
cat > desktop/src/main.ts <<'TS'
/** The window's title, naming the app and its edition. */
export const title = 'Initech Desk'
TS
