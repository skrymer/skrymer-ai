#!/usr/bin/env bash
# Initech's TPS reports page, walked and explored on issue 12, then a last fix to another page's text, which reaches no
# result. One charter failed and a logged decision settled it; another failed and nothing did.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
here="$(cd "$(dirname "$0")" && pwd)"
verify() { node "$here/../../scripts/verify.mjs" result "$@" > /dev/null; }
mkdir -p web/src/pages .claude
printf '{ "name": "web", "private": true, "dependencies": { "react": "^19.0.0" } }\n' > web/package.json
printf "import { defineConfig } from '@playwright/test'\n\nexport default defineConfig({ testDir: 'e2e' })\n" > web/playwright.config.ts
cat > web/src/pages/Reports.tsx <<'TSX'
import { useEffect, useState } from 'react'

export function Reports() {
  const [reports, setReports] = useState<{ id: string; title: string }[]>([])
  useEffect(() => {
    fetch('/api/reports').then((response) => response.json()).then(setReports)
  }, [])
  const submit = () => fetch('/api/reports', { method: 'POST' })
  return (
    <>
      <ol>{reports.map((report) => <li key={report.id}>{report.title}</li>)}</ol>
      <button onClick={submit}>Submit</button>
    </>
  )
}
TSX
printf "export const About = () => <p>Initech reprots</p>\n" > web/src/pages/About.tsx
printf "export default { stacks: { 'web-e2e': { roots: ['web'], verify: { targets: { desktop: [1280, 800] } } } } }\n" > .claude/skrymer-ai.config.mjs
cat > issue-12.md <<'MD'
## What to build

Initech's TPS reports page lists the signed-in user's reports and takes a new one.

## Acceptance criteria

- [ ] The TPS report list shows the newest report first
MD
git init -q -b main
echo issue-12.md >> .git/info/exclude
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Add the TPS reports page'
git switch -qc 12-tps-reports
mkdir -p .git/skrymer-ai/decisions
printf png > .git/shot.png
verify head 12
verify record AC-12.1 desktop pass --screenshot .git/shot.png --note 'three reports, the one of 3 March first'
verify charter 12 'explore the Submit button with a double click to discover a duplicate report'
verify record EX-12.1 desktop fail --screenshot .git/shot.png --note 'clicked Submit twice within 100 ms: two reports'
verify charter 12 'explore the report list with a 300 character title to discover a broken layout'
verify record EX-12.2 desktop fail --screenshot .git/shot.png --note 'a title of 300 characters pushes the page 900px past the window'
cat > .git/skrymer-ai/decisions/12.md <<'MD'
# Decisions

## D-1: May a double click on Submit make two reports?

- **Finding:** EX-12.1, break-it-tester: "clicked Submit twice within 100 ms: two reports"
- **Decided:** left as it is here, and filed as #31, since main makes two as well
- **Why:** the guard belongs to every form, not this page
- **Other options:** disable Submit while a request runs
- **Commit:** none
- **Undo:** close #31 and add the guard here
MD
sed -i 's/reprots/reports/' web/src/pages/About.tsx
git -c user.email=dev@initech.test -c user.name=dev commit -qam 'Fix a typo on the About page'
# The sandbox masks dotfiles in the workspace with files git can't add, which would stop head's
# stamp. The committed config stays tracked.
echo '/.*' >> .git/info/exclude
