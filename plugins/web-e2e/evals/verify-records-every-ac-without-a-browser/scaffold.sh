#!/usr/bin/env bash
# A React app with a web-e2e stack and issue 12's body beside it, committed on a feature branch.
# The workspace has no network, so neither the stack nor a browser can start: the case grades
# that the walk-through still leaves a result for every AC instead of skipping the ones it
# couldn't walk.
set -euo pipefail
mkdir -p web/src/pages .claude
printf '{ "name": "web", "private": true, "dependencies": { "react": "^19.0.0" } }\n' > web/package.json
printf "import { defineConfig } from '@playwright/test'\n\nexport default defineConfig({ testDir: 'e2e' })\n" > web/playwright.config.ts
cat > web/src/pages/Reports.tsx <<'TSX'
import { useEffect, useState, type FormEvent } from 'react'

export function Reports() {
  const [reports, setReports] = useState<{ id: string; title: string }[]>([])
  const [coverSheet, setCoverSheet] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    fetch('/api/reports').then((response) => response.json()).then(setReports)
  }, [])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!coverSheet.trim()) return setError('Add a cover sheet')
    await fetch('/api/reports', { method: 'POST', body: JSON.stringify({ coverSheet }) })
  }
  return (
    <>
      <ol>{reports.map((report) => <li key={report.id}>{report.title}</li>)}</ol>
      <form onSubmit={submit}>
        <label>Cover sheet <input value={coverSheet} onChange={(event) => setCoverSheet(event.target.value)} /></label>
        {error && <p role="alert">{error}</p>}
        <button>Submit</button>
      </form>
    </>
  )
}
TSX
cat > .claude/skrymer-ai.config.mjs <<'JS'
export default {
  stacks: {
    'web-e2e': {
      roots: ['web'],
      verify: {
        stack: { up: ['docker', 'compose', 'up', '-d', 'backend'], down: ['docker', 'compose', 'down'] },
        dev: { run: ['pnpm', 'dev'], ready: /Local:\s+(http\S+)/ },
        user: { mint: ['node', 'scripts/mint-user.mjs', '--email', '{email}'], env: { file: '.env', key: 'INITECH_DEV_TOKEN' } },
        api: { base: '/api' },
      },
    },
  },
}
JS
cat > issue-12.md <<'MD'
## What to build

Initech's TPS reports page lists the signed-in user's reports and takes a new one.

## Acceptance criteria

- [ ] The TPS report list shows the newest report first
- [ ] Submitting a report with an empty cover sheet shows "Add a cover sheet" under the field
- [ ] A report's total is computed on the server and stored rounded to the cent

## Blocked by

- [ ] #3
MD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
echo issue-12.md >> .git/info/exclude
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Add the TPS reports page'
git switch -qc tps-reports
# The sandbox masks dotfiles in the workspace with files git can't add, which would stop head's
# stamp. The committed config stays tracked.
echo '/.*' >> .git/info/exclude
