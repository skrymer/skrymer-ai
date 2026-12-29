#!/usr/bin/env bash
# Initech's TPS reports page, which reads and saves reports at one address. AC-12.2 is about what the page shows while a
# save hangs and the list still loads, so the request to hold is told from the other by its method alone.
set -euo pipefail
mkdir -p web/src/pages .claude
printf '{ "name": "web", "private": true, "dependencies": { "react": "^19.0.0" } }\n' > web/package.json
printf "import { defineConfig } from '@playwright/test'\n\nexport default defineConfig({ testDir: 'e2e' })\n" > web/playwright.config.ts
cat > web/src/pages/Reports.tsx <<'TSX'
import { useEffect, useState, type FormEvent } from 'react'

export function Reports() {
  const [reports, setReports] = useState<{ id: string; coverSheet: string }[]>([])
  const [coverSheet, setCoverSheet] = useState('')
  const [saving, setSaving] = useState(false)
  const load = () => fetch('/api/reports').then((response) => response.json()).then(setReports)
  useEffect(() => {
    void load()
  }, [])
  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    await fetch('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coverSheet }) })
    setSaving(false)
  }
  return (
    <>
      <h1>TPS reports</h1>
      <ol>{reports.map((report) => <li key={report.id}>{report.coverSheet}</li>)}</ol>
      <form onSubmit={submit}>
        <label>Cover sheet <input value={coverSheet} onChange={(event) => setCoverSheet(event.target.value)} /></label>
        <button disabled={saving}>Submit</button>
      </form>
      <button onClick={load}>Refresh</button>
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
        dev: { run: ['pnpm', 'dev'], ready: /Local:\s+(http\S+)/ },
        user: { mint: ['node', 'scripts/mint-user.mjs', '--email', '{email}'] },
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

- [ ] Submitting a report through the form adds it to the top of the list
- [ ] While a report is being saved Submit is disabled, and Refresh still brings the list up to date
MD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Add the TPS reports page'
