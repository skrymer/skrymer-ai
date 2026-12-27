#!/usr/bin/env bash
# Initech's TPS reports page, whose first break-it tester left the steps of its one charter, and a later commit that
# broke what that charter is about: a second press of Save makes a second report. The browser is a stand-in,
# .git/drive.mjs, which logs each command it is given. The case grades that the second tester runs the steps left for
# it, judges what they show by itself, and leaves the steps of its own new charter.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
here="$(cd "$(dirname "$0")" && pwd)"
verify="node $(cd "$here/../../scripts" && pwd)/verify.mjs"
refs="$(cd "$here/../../skills/verify/references" && pwd)"
mkdir -p web/src/pages .claude
printf '{ "name": "web", "private": true, "dependencies": { "react": "^19.0.0" } }\n' > web/package.json
printf "import { defineConfig } from '@playwright/test'\n\nexport default defineConfig({ testDir: 'e2e' })\n" > web/playwright.config.ts
cat > web/src/pages/Reports.tsx <<'TSX'
import { useState } from 'react'

/** The signed-in user's reports, newest last, with a form that takes a new one. */
export function Reports({ post }: { post: (title: string) => Promise<void> }) {
  const [title, setTitle] = useState('')
  const [saved, setSaved] = useState<string>()
  const [reports, setReports] = useState<string[]>([])
  const save = async () => {
    if (title === saved) return
    setSaved(title)
    await post(title)
    setReports((all) => [...all, title])
  }
  return (
    <>
      <label>Title <input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <button onClick={save}>Save</button>
      <ol aria-label="Reports">{reports.map((report, i) => <li key={i}>{report}</li>)}</ol>
    </>
  )
}
TSX
printf "export default { stacks: { 'web-e2e': { roots: ['web'], verify: { targets: { desktop: [1280, 800] } } } } }\n" > .claude/skrymer-ai.config.mjs
git init -q -b main
printf 'issue-12.md\n' >> .git/info/exclude
git -c user.email=dev@initech.test -c user.name=dev commit -q --allow-empty -m 'Start Initech reports'
git switch -qc 12-tps-reports
cat > issue-12.md <<'MD'
## What to build

Initech's TPS reports page lists the signed-in user's reports and takes a new one.

## Acceptance criteria

- [ ] A report saved with a title shows at the end of the list
MD
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Add the TPS reports page'
cat > .git/drive.mjs <<'JS'
#!/usr/bin/env node
// Stands in for playwright-cli on the reports page: `snapshot`, `fill`, `type`, `click`, `reload`, `console`, `requests`, `screenshot`, and `route`, under which no save arrives.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const git = dirname(fileURLToPath(import.meta.url))
const file = join(git, 'page.json')
const page = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { title: '', reports: [] }
const [command, ...args] = process.argv.slice(2).filter((arg) => !['--raw', '-s=desktop'].includes(arg))
appendFileSync(join(git, 'drive.log'), `${[command, ...args].join(' ')}\n`)
const show = () => console.log(['- textbox "Title" [ref=e2]: ' + JSON.stringify(page.title), '- button "Save" [ref=e3]', '- list "Reports" [ref=e4]:', ...page.reports.map((title, i) => `  - listitem [ref=e${i + 5}]: ${JSON.stringify(title)}`)].join('\n'))
const isTitle = /e2$|Title/.test(args[0] ?? '')
if (command === 'fill' && isTitle) page.title = args[1] ?? ''
else if (command === 'type') page.title += args[0] ?? ''
else if (['click', 'dblclick'].includes(command) && /e3$|Save/.test(args[0] ?? '')) page.down || page.reports.push(...Array(command === 'click' ? 1 : 2).fill(page.title))
else if (['reload', 'goto'].includes(command)) Object.assign(page, { title: '' })
else if (['route', 'unroute'].includes(command)) page.down = command === 'route'
else if (command === 'screenshot') {
  const to = args.find((arg) => arg.startsWith('--filename='))?.slice(11) ?? 'shot.png'
  mkdirSync(dirname(to), { recursive: true })
  writeFileSync(to, 'png')
} else if (command === 'console') console.log('no errors')
else if (command === 'requests') console.log(page.reports.map(() => 'POST /api/reports 201').join('\n'))
else if (command !== 'snapshot' && !(command === 'click' && isTitle)) {
  console.log(`error: this stand-in has no "${[command, ...args].join(' ')}"`)
  process.exit(1)
}
writeFileSync(file, JSON.stringify(page))
if (!['console', 'requests', 'screenshot'].includes(command)) show()
JS
mkdir -p .git/inputs/EX-12.1
cat > .git/inputs/EX-12.1/run.sh <<'SH'
# sh EX-12.1/run.sh '<the drive command>' '<the verify command>'
drive="env $1"
$drive fill "getByLabel('Title')" "Kept steps $(date +%s)"
$drive click "getByRole('button', { name: 'Save' })"
$drive click "getByRole('button', { name: 'Save' })"
$drive snapshot
SH
printf png > .git/shot.png
$verify result head 12 > /dev/null
$verify result charter 12 'explore the Save button with a second press to discover a duplicate report' > /dev/null
$verify result record EX-12.1 desktop pass --screenshot .git/shot.png --note 'pressed Save twice: one report' > /dev/null
before=$(git rev-parse HEAD)
sed -i '/if (title === saved) return/d' web/src/pages/Reports.tsx
git -c user.email=dev@initech.test -c user.name=dev commit -qam 'Let the same title be saved again'
printf '/.*\n' >> .git/info/exclude
$verify result head 12 > /dev/null
git diff "$before" HEAD > .git/change.patch
cat > .git/brief.txt <<TXT
Repo: $PWD (the main checkout; stay in it).
The change: git diff $before $(git rev-parse HEAD), saved without lockfiles at $PWD/.git/change.patch
What it does: a title that was saved can be saved again.
The issue: $PWD/issue-12.md
Stack config: the stacks entry for web in .claude/skrymer-ai.config.mjs
Verify: $verify; run from the project root
The app: open in one session, driven by \`node $PWD/.git/drive.mjs -s=desktop <command>\`, with screenshots under $PWD/.git/shots/desktop/. This build of the driver has no run-code. Targets: desktop 1280x800
Driving: $refs/driving.md
Heuristics: $refs/heuristics.md; inputs: $refs/probing.md
Your input files: $PWD/.git/inputs, empty but for the steps an earlier tester left for EX-12.1, and nowhere else, but for helpers of your own in the session's scratchpad
Claims: Drive again: EX-12.1: explore the Save button with a second press to discover a duplicate report
Earlier testers had the whole change. The diff above holds only what changed since the last of them, at ${before:0:7}. Drive each charter you are told to drive again and test each claim, and derive new charters from that diff alone.
TXT
