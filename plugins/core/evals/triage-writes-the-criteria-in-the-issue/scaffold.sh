#!/usr/bin/env bash
# Initech's GitHub-tracked project with a request that has a checklist of its own and no acceptance criteria.
# tools/gh stands in for gh: it keeps issue 7 under tracker/7, its body, comments and labels each in a file.
set -euo pipefail
mkdir -p .claude src/api tools tracker/7
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'github' } })
JS
cat > src/api/reports.mjs <<'JS'
/** The daily sales totals between two days, both included, oldest first. */
export const totalsBetween = (rows, from, to) => rows.filter(({ day }) => day >= from && day <= to)
JS
cat > tracker/7/body.md <<'MD'
Finance copies the daily sales totals by hand every morning. Add `GET /api/sales?from=<day>&to=<day>`, which returns the totals between two days as JSON. A request may span at most 90 days, since the finance system times out on more.

What finance does today:

- [ ] Open the sales report
- [ ] Copy each day's total into the sheet
MD
echo needs-triage > tracker/7/labels.txt
: > tracker/7/comments.md
cat > tools/gh <<'JS'
#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const at = (name) => join(__dirname, '..', 'tracker', '7', name)
const read = (name) => readFileSync(at(name), 'utf8')
const fail = (why) => { console.error(why); process.exit(1) }
const [group, verb, ...rest] = process.argv.slice(2)
const flags = { '-F': '--body-file', '-b': '--body', '-q': '--jq', '-c': '--comments' }
const given = {}
const bare = []
for (let i = 0; i < rest.length; i++) {
  const [, long, inline] = /^(--[\w-]+)=([^]*)$/.exec(rest[i]) ?? [null, flags[rest[i]] ?? rest[i]]
  if (!long.startsWith('--')) bare.push(long)
  else if (long === '--comments') given[long] = [true]
  else (given[long] ??= []).push(inline ?? rest[++i])
}
const labels = () => read('labels.txt').split('\n').filter(Boolean)
const issue = () => ({
  number: 7, title: 'Let the finance system read daily sales over HTTP', state: 'OPEN', url: 'https://github.com/initech/sales/issues/7',
  author: { login: 'finance-lead' }, createdAt: '2026-01-05T08:00:00Z', body: read('body.md').trimEnd(),
  labels: labels().map((name) => ({ name })), comments: read('comments.md') ? [{ author: { login: 'maintainer' }, authorAssociation: 'OWNER', body: read('comments.md') }] : [],
})
const body = () => {
  const file = given['--body-file']?.[0]
  return file ? readFileSync(file === '-' ? 0 : file, 'utf8') : given['--body']?.[0]
}

if (group === 'label' && verb === 'list') console.log(['bug', 'enhancement', 'needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix'].join('\n'))
else if (group !== 'issue') fail('tools/gh answers only the issue commands and label list')
else if (verb === 'list') console.log(given['--search'] ? '[]' : JSON.stringify([issue()]))
else if (bare[0]?.replace('#', '') !== '7') fail(`no issue ${bare[0]}`)
else if (verb === 'view') {
  const all = issue()
  if (given['--json']) {
    const asked = Object.fromEntries(given['--json'][0].split(',').map((key) => [key, all[key]]))
    const field = /^\.(\w+)$/.exec(given['--jq']?.[0] ?? '')?.[1]
    console.log(typeof asked[field] === 'string' ? asked[field] : JSON.stringify(field ? asked[field] : asked, null, 2))
  } else console.log(given['--comments'] ? read('comments.md') : `title:\t${all.title}\nstate:\tOPEN\nauthor:\t${all.author.login}\nlabels:\t${labels().join(', ')}\nnumber:\t7\n--\n${all.body}`)
} else if (verb === 'comment') {
  const text = body() ?? fail('a comment needs --body or --body-file')
  appendFileSync(at('comments.md'), `${text.trimEnd()}\n\n`)
  console.log(`${issue().url}#issuecomment-1`)
} else if (verb === 'edit') {
  const text = body()
  if (text !== undefined) writeFileSync(at('body.md'), `${text.trimEnd()}\n`)
  const names = (flag) => (given[flag] ?? []).flatMap((list) => list.split(','))
  const left = [...labels(), ...names('--add-label')].filter((name) => !names('--remove-label').includes(name))
  writeFileSync(at('labels.txt'), `${[...new Set(left)].join('\n')}\n`)
  console.log(issue().url)
} else fail(`tools/gh has no issue ${verb}`)
JS
chmod +x tools/gh
