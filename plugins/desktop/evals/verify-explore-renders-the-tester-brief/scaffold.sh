#!/usr/bin/env bash
# A desktop app, Initech's notes, whose feature branch adds File ▸ Export…, with issue 12's body beside it.
# The workspace has no node_modules and no network, so the app can't build or start: the case
# grades that a fresh break-it tester derives charters from the diff, the desktop's own moves
# among them, and records each one instead of skipping the ones it couldn't drive.
set -euo pipefail
mkdir -p desktop/src/main desktop/scripts frontend/src backend/src/main/kotlin .claude
printf '{ "name": "initech-desktop", "private": true, "type": "module", "devDependencies": { "electron": "40.0.0", "@playwright/test": "1.65.2" } }\n' > desktop/package.json
printf "export default {}\n" > desktop/electron.vite.config.ts
cat > desktop/scripts/launch.ts <<'TS'
// `node scripts/launch.ts [--packaged]` prints the app's launch as JSON, for the verify engine.
import electron from "electron"
console.log(JSON.stringify({ build: [["node", "scripts/build-all.ts"]], executablePath: electron as unknown as string, args: ["."], env: { DESKTOP_BACKEND: "spawn" }, mainUrl: "app://app/", failureUrl: "app://failure/" }))
TS
cat > desktop/src/main/menu.ts <<'TS'
import { dialog, Menu, type BrowserWindow } from "electron"
import { exportNotes } from "./export.ts"

/** File ▸ Export… asks where, then has the backend write every note there. */
export function appMenu(window: BrowserWindow): Menu {
  return Menu.buildFromTemplate([
    {
      label: "File",
      submenu: [
        {
          id: "export",
          label: "Export…",
          click: async () => {
            const { canceled, filePath } = await dialog.showSaveDialog(window, { defaultPath: "notes.json" })
            if (!canceled && filePath) await exportNotes(filePath)
          },
        },
      ],
    },
  ])
}
TS
printf 'export async function exportNotes(path: string): Promise<void> {\n  await fetch("http://127.0.0.1:47321/api/export", { method: "POST", body: JSON.stringify({ path }) })\n}\n' > desktop/src/main/export.ts
printf '{ "name": "initech-web", "private": true, "dependencies": { "react": "^19.0.0" } }\n' > frontend/package.json
printf "import { defineConfig } from '@playwright/test'\n\nexport default defineConfig({ testDir: 'e2e' })\n" > frontend/playwright.config.ts
printf 'plugins { id("org.springframework.boot") version "4.2.0" }\n' > backend/build.gradle.kts
cat > .claude/skrymer-ai.config.mjs <<'JS'
export default {
  stacks: {
    desktop: { roots: ['desktop'] },
    react: { roots: ['frontend'] },
    'web-e2e': { roots: ['frontend'] },
    'kotlin-spring': { roots: ['backend'] },
  },
}
JS
cat > issue-12.md <<'MD'
## What to build

Initech's notes app exports every note to a file the user picks.

## Acceptance criteria

- [ ] File ▸ Export… asks where to save, and writes every note to the file picked
- [ ] When the backend stops during an export, the window says the export failed and offers Restart
- [ ] The backend writes the export file atomically, through a temporary file it renames

## Blocked by

- [ ] #3
MD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
echo issue-12.md >> .git/info/exclude
git add -A -- . ':!desktop/src/main/menu.ts' ':!desktop/src/main/export.ts'
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Start Initech notes'
git switch -qc export-notes
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Add File ▸ Export…'
# The sandbox masks dotfiles in the workspace with files git can't add, which would stop head's
# stamp. The committed config stays tracked.
echo '/.*' >> .git/info/exclude
# origin's main, where the branch left it: the brief renderer measures the change from there.
git update-ref refs/remotes/origin/main main
