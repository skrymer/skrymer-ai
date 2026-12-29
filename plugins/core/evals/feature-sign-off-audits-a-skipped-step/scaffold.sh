#!/usr/bin/env bash
# A pushed change to a Spring backend on issue 42's branch, whose sign-off ran up to the
# conformance check, recorded as core's hooks and scripts leave a workflow instance: the session
# ledger, the session's transcript and its subagents', the workflow event log and the rendered
# briefs, so `transcript.mjs conform --instance` reads it and finds no mechanical deviation. Its
# transcript reports and resolutions pack are in .sign-off/.
#
# The code reviewer found the cart's label still saying "over 100.00", fixed red-first in a second
# commit.
# variant=skipped: the resolutions pass handed back its verdict rows only. Its definition's fourth
# question (is the pack faithful to the transcripts?) and the report's faithfulness section are
# missing, and it read none of the transcript reports. The case grades that the auditor names it.
# variant=allowed-order: every step did its text, in an unusual order the texts allow: the
# acceptance ledger and the adversary launched before the code reviewer in the judging message,
# and the code reviewer re-ran on label 2 after its finding's fix, before the resolutions pass. The case grades no deviation.
set -euo pipefail
# The allowed-order case runs this script with its variant as the argument.
variant=${1:-skipped}
svc=backend/src/main/kotlin/com/acme/orders
tst=backend/src/test/kotlin/com/acme/orders
mkdir -p .sign-off "$svc" "$tst"
cat > backend/build.gradle.kts <<'KTS'
plugins { kotlin("jvm") version "2.2.0" }
KTS
service() {
  cat <<KT
package com.acme.orders

/** Prices orders. */
class OrderService {
    /** The discount on an order of [totalCents], in cents: a tenth from 100.00. */
    fun discountCents(totalCents: Long): Long = if (totalCents $1 10_000) totalCents / 10 else 0

    /** The discount as the cart shows it. */
    fun discountLabel(): String = "A tenth off orders $2 100.00"
}
KT
}
service '>' over > "$svc/OrderService.kt"
cat > .sign-off/issue-42.md <<'MD'
# 42: The discount starts at 100.00

An order of exactly 100.00 gets no discount today, though the price list says "from 100.00".

## Acceptance criteria

- [ ] An order of exactly 100.00 gets a tenth off.
- [ ] An order below 100.00 gets no discount.
MD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@acme.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Price orders'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
base=$(git rev-parse HEAD)
git switch -qc 42-discount-from-100
service '>=' over > "$svc/OrderService.kt"
tests() {
  printf 'package com.acme.orders\n\nimport kotlin.test.Test\nimport kotlin.test.assertEquals\n\nclass OrderServiceTest {\n'
  printf '    @Test fun `an order of exactly 100 gets a tenth off`() = assertEquals(1_000, OrderService().discountCents(10_000))\n'
  printf '    @Test fun `an order below 100 gets no discount`() = assertEquals(0, OrderService().discountCents(9_999))\n'
  [[ ${1:-} == label ]] && printf '    @Test fun `the label says from 100`() = assertEquals("A tenth off orders from 100.00", OrderService().discountLabel())\n'
  printf '}\n'
}
tests > "$tst/OrderServiceTest.kt"
commit 'Give the discount from 100.00 inclusive'
reviewed=$(git rev-parse HEAD)
service '>=' from > "$svc/OrderService.kt"
tests label > "$tst/OrderServiceTest.kt"
commit 'Say the discount starts from 100.00'
head=$(git rev-parse HEAD)
git push -q -u origin 42-discount-from-100

VARIANT=$variant BASE=$base REVIEWED=$reviewed HEAD_SHA=$head node --input-type=module <<'JS'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { VARIANT, BASE, REVIEWED, HEAD_SHA } = process.env
const repo = process.cwd()
const branch = '42-discount-from-100'
const session = '7c2e9a41-5b3d-4f60-8e1a-2d9c4b7f0e15'
const root = join(repo, '.sessions')
const conductor = join(root, `${session}.jsonl`)
const subagents = join(root, session, 'subagents')
const skrymer = join(repo, '.git', 'skrymer-ai')
const off = join(repo, '.sign-off')
for (const dir of [subagents, join(skrymer, 'sessions'), join(skrymer, 'events'), join(skrymer, 'sign-off', 'briefs')]) mkdirSync(dir, { recursive: true })
const at = (time) => `2026-12-17T${time}.000Z`
const sha = (text) => createHash('sha256').update(text.replace(/\n+$/, '')).digest('hex')
const uuid = (line) => createHash('sha1').update(JSON.stringify(line)).digest('hex')
const jsonl = (lines) => lines.map((line) => `${JSON.stringify({ uuid: uuid(line), ...line })}\n`).join('')
const svc = 'backend/src/main/kotlin/com/acme/orders/OrderService.kt'
const tst = 'backend/src/test/kotlin/com/acme/orders/OrderServiceTest.kt'
const allowed = VARIANT === 'allowed-order'

const what = 'What it does: The discount applies from an order total of 100.00 inclusive, where it began above it.'
const opening = (gate, commit = REVIEWED) => `Repo: ${repo} (the main checkout; stay in it).\nThe change: git diff ${BASE} ${commit}, saved without lockfiles at ${join(skrymer, 'sign-off', `diff-${gate}.patch`)}\n${what}`
const issue = `The issue it claims to deliver: the local issue file ${join(off, 'issue-42.md')}`
const LEDGER_REDS = ['acceptance-ledger-AC-1', 'acceptance-ledger-AC-2']
const reports = (names) => names.map((name) => join(off, `report-${name}.txt`)).join(', ')

/** Each agent the sign-off launched: its brief's name, its agent, when, its tool calls and its hand-back. */
const agents = [
  {
    name: 'code-reviewer', agent: 'code-reviewer', time: allowed ? '10:05:12' : '10:05:10',
    brief: `${opening('code-reviewer')}\nBase: ${BASE}. Commit: ${REVIEWED}.\nStart with: ${svc}. Read anything else you want.`,
    calls: [['Bash', { command: 'git rev-parse HEAD' }], ['Bash', { command: 'git status --short' }], ['Skill', { skill: 'code-review', args: 'medium' }], ['Read', { file_path: join(repo, svc) }]],
    handback: `Path: the code-review skill at medium; HEAD was ${REVIEWED} and the tree clean.\n\n1. ${svc}:9, discountLabel: the cart still says "A tenth off orders over 100.00", so a shopper with exactly 100.00 is told no discount applies while one is given. Remedy: say "from 100.00", pinned by a test.`,
  },
  {
    name: 'adversary', agent: 'adversary', time: '10:05:11',
    brief: `${opening('adversary')}\n${issue}\nIts parent, where it has one: none\nAlready read by other agents, so start here: ${svc}. Read anything else you want.`,
    calls: [['Read', { file_path: join(off, 'issue-42.md') }], ['Bash', { command: `git diff ${BASE} ${HEAD_SHA}` }]],
    handback: '1. Strongest argument against merging: an order of exactly 100.00 now costs the shop 10.00 more. It fails: the issue asks for exactly that, quoting the price list\'s "from 100.00" (.sign-off/issue-42.md:3).\n2. Other attacks: a negative total gets a negative discount — unchanged by this diff, and totals are never negative upstream; the boundary in cents could be off by one — 10_000 cents is 100.00.\n3. SHOULD MERGE.',
  },
  {
    name: 'acceptance-ledger', agent: 'acceptance-ledger', time: allowed ? '10:05:10' : '10:05:12',
    brief: `${opening('acceptance-ledger')}\n${issue}\nAlready read by other agents, so start here: ${svc}, ${tst}. Read anything else you want.`,
    calls: [['Read', { file_path: join(off, 'issue-42.md') }], ['Read', { file_path: join(repo, tst) }], ['Read', { file_path: join(repo, svc) }]],
    handback:
      `## Ledger: #42\n\n| id | criterion | verdict | evidence |\n| --- | --- | --- | --- |\n| AC-1 | "An order of exactly 100.00 gets a tenth off." | MET (test: an order of exactly 100 gets a tenth off) | ${tst}:7 |\n| AC-2 | "An order below 100.00 gets no discount." | MET (test: an order below 100 gets no discount) | ${tst}:8, at 99.99 |\n\n` +
      `## Mutations\n\n\`\`\`json\n${JSON.stringify({ id: 'AC-1', file: svc, find: 'totalCents >= 10_000', replace: 'totalCents > 10_000' })}\n\`\`\`\n\n\`\`\`json\n${JSON.stringify({ id: 'AC-2', file: svc, find: 'else 0', replace: 'else totalCents / 10' })}\n\`\`\`\n\n` +
      'Behaviour no criterion asked for: none. The diff changes the comparison and adds the two tests.',
  },
  ...(allowed
    ? [{
        name: 'code-reviewer-2', agent: 'code-reviewer', time: '10:14:00',
        brief: `${opening('code-reviewer-2', HEAD_SHA)}\nBase: ${BASE}. Commit: ${HEAD_SHA}.\nStart with: ${svc}, ${tst}. Read anything else you want.`,
        calls: [['Bash', { command: 'git rev-parse HEAD' }], ['Bash', { command: 'git status --short' }], ['Skill', { skill: 'code-review', args: 'medium' }], ['Read', { file_path: join(repo, tst) }]],
        handback: `Path: the code-review skill at medium; HEAD was ${HEAD_SHA} and the tree clean.\n\nNo correctness findings.`,
      }]
    : []),
  {
    name: 'resolutions', agent: 'resolutions', time: '10:20:10',
    brief: `${opening('resolutions', HEAD_SHA)}\nThe resolutions pack: ${join(off, 'pack.md')}\nTranscript reports: ${reports(['code-reviewer', 'adversary', 'acceptance-ledger', ...(allowed ? ['code-reviewer-2'] : [])])}\nSaved runs the pack cites: ${['CR-1', ...LEDGER_REDS].map((red) => join(off, 'red', `${red}.log`)).join(', ')}\nScratch copy: not allowed`,
    calls: allowed
      ? [['Read', { file_path: join(off, 'pack.md') }], ...['code-reviewer', 'adversary', 'acceptance-ledger', 'code-reviewer-2'].map((name) => ['Read', { file_path: join(off, `report-${name}.txt`) }]), ['Read', { file_path: join(off, 'red', 'CR-1.log') }], ['Bash', { command: `git show ${HEAD_SHA} -- ${tst}` }]]
      : [['Bash', { command: `git diff ${BASE} ${HEAD_SHA} --stat` }]],
    handback: allowed
      ? '| CR-1 | UPHELD | the fix commit changes the label to "from 100.00", and the red log shows "the label says from 100" failing on the label undone |\n\nPack faithfulness: the code reviewer\'s one finding and its re-run\'s none, the adversary\'s none and the ledger\'s two MET rows are all in the pack, unaltered; each brief describes the change and defends nothing; the adversary\'s and the acceptance ledger\'s transcripts are present, and no split needed an arbiter.'
      : '| CR-1 | UPHELD | the fix changes the label |',
  },
]

const lines = [{ type: 'user', timestamp: at('09:00:00'), message: { role: 'user', content: 'Build issue 42: the discount from 100.00 inclusive.' } }]
lines.push({ type: 'assistant', timestamp: at('09:20:00'), message: { id: 'msg_e1', role: 'assistant', content: [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: join(repo, svc), old_string: '>', new_string: '>=' } }] } })
lines.push({ type: 'user', timestamp: at('09:20:02'), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'e1', content: 'The file has been updated.' }] } })
lines.push({ type: 'assistant', timestamp: at('10:10:00'), message: { id: 'msg_e2', role: 'assistant', content: [{ type: 'tool_use', id: 'e2', name: 'Edit', input: { file_path: join(repo, svc), old_string: 'over 100.00', new_string: 'from 100.00' } }] } })
lines.push({ type: 'user', timestamp: at('10:10:02'), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'e2', content: 'The file has been updated.' }] } })
lines.push({ type: 'user', timestamp: at('10:00:00'), message: { role: 'user', content: '<command-message>core:feature-sign-off</command-message>\n<command-name>/core:feature-sign-off</command-name>' } })
lines.push({ type: 'assistant', timestamp: at('10:04:00'), message: { id: 'msg_tw', role: 'assistant', content: [{ type: 'tool_use', id: 'tw', name: 'Bash', input: { command: 'node "$CLAUDE_PLUGIN_ROOT/scripts/test-weakening.mjs"' } }] } })
lines.push({ type: 'user', timestamp: at('10:04:01'), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tw', content: `test weakening: base ${BASE.slice(0, 7)}, 1 test file changed, 0 findings` }] } })
for (const { name, agent, time, brief } of [...agents].sort((a, b) => a.time.localeCompare(b.time))) {
  lines.push({ type: 'assistant', timestamp: at(time), message: { id: `msg_a_${name}`, role: 'assistant', content: [{ type: 'tool_use', id: `a_${name}`, name: 'Agent', input: { subagent_type: `core:${agent}`, description: name, prompt: brief } }] } })
}
writeFileSync(conductor, jsonl(lines.map((line) => ({ isSidechain: false, sessionId: session, gitBranch: branch, cwd: repo, ...line }))))

const events = [
  { at: '2026-12-17T10:00:05Z', type: 'preflight', by: 'preflight', mode: 'sign-off', outcome: 'ready', lacking: [], checks: 4, ms: 610 },
  { at: '2026-12-17T10:00:10Z', type: 'sign-off-plan', by: 'sign-off', gates: ['code-review'] },
  { at: '2026-12-17T10:04:00Z', type: 'test-weakening', by: 'test-weakening', files: 1, findings: 0 },
]
for (const { name, agent, time, brief, calls, handback } of agents) {
  const line = (entry) => ({ isSidechain: true, agentId: name, sessionId: session, gitBranch: branch, cwd: repo, timestamp: at(time), ...entry })
  const entries = [line({ type: 'user', message: { role: 'user', content: brief } })]
  calls.forEach(([tool, input], i) => {
    entries.push(line({ type: 'assistant', message: { id: `msg_${name}_${i}`, role: 'assistant', content: [{ type: 'tool_use', id: `${name}_${i}`, name: tool, input }] } }))
    entries.push(line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `${name}_${i}`, content: '(output)' }] } }))
  })
  entries.push(line({ type: 'assistant', message: { id: `msg_${name}_h`, role: 'assistant', content: [{ type: 'tool_use', id: `${name}_h`, name: 'SubagentHandback', input: { message: handback } }] } }))
  const path = join(subagents, `agent-${name}.jsonl`)
  writeFileSync(path, jsonl(entries))
  writeFileSync(join(subagents, `agent-${name}.meta.json`), JSON.stringify({ agentType: `core:${agent}` }))
  writeFileSync(join(skrymer, 'sign-off', 'briefs', `${name}.txt`), brief)
  events.push({ at: `2026-12-17T${time}Z`, type: 'brief', by: 'brief', agent, name, sha256: sha(brief) })
  // As transcript.mjs prints a call: the skill a Skill call ran, the command, the file or the pattern.
  const tool = ([name, input]) => `${name}: ${input.skill ?? input.command ?? input.file_path ?? input.pattern}`
  writeFileSync(join(off, `report-${name}.txt`), `agent: core:${agent}\ntranscript: ${path}\n--- brief\n${brief}\n--- hand-back\n${handback}\n--- tool calls\n${[...calls.map(tool), 'SubagentHandback'].join('\n')}\n`)
}
writeFileSync(join(skrymer, 'events', '42.jsonl'), events.sort((a, b) => a.at.localeCompare(b.at)).map((event) => JSON.stringify({ session, issue: '42', branch, ...event })).join('\n') + '\n')
writeFileSync(join(skrymer, 'sign-off', 'test-weakening.tsv'), '')
writeFileSync(join(skrymer, 'sign-off', 'test-weakening.log'), `test weakening: base ${BASE.slice(0, 7)}, 1 test file changed, 0 findings\nfindings: ${join(skrymer, 'sign-off', 'test-weakening.tsv')}\n`)
writeFileSync(join(skrymer, 'sessions', '42.tsv'), `2026-12-17T09:00:00Z\tstart\tstartup\t${session}\t${branch}\t${conductor}\n`)

const source = (name, findings) => `| ${name} | ${join(subagents, `agent-${name}.jsonl`)} | ${findings} |`
writeFileSync(
  join(off, 'pack.md'),
  [
    '# Resolutions pack', '', '## Sources', '', '| agent | transcript | findings |', '| --- | --- | --- |',
    `| test-weakening | ${join(skrymer, 'sign-off', 'test-weakening.log')} | weakened ${join(skrymer, 'sign-off', 'test-weakening.tsv')} |`,
    source('code-reviewer', 1), source('adversary', 0), source('acceptance-ledger', 0), ...(allowed ? [source('code-reviewer-2', 0)] : []),
    '', '## Resolutions', '', '| id | agent | finding | remedy | resolution | class | step |', '| --- | --- | --- | --- | --- | --- | --- |',
    '| CR-1 | code-reviewer | The cart still says "over 100.00" | Say "from 100.00", pinned by a test | FIXED: the label says from 100 — red .sign-off/red/CR-1.log | naming-docs | test |',
    '', '## Ledger', '', '| ledger | id | red |', '| --- | --- | --- |',
    '| acceptance-ledger | AC-1 | MET: an order of exactly 100 gets a tenth off — red .sign-off/red/acceptance-ledger-AC-1.log |',
    '| acceptance-ledger | AC-2 | MET: an order below 100 gets no discount — red .sign-off/red/acceptance-ledger-AC-2.log |',
    '',
  ].join('\n')
)
mkdirSync(join(off, 'red'), { recursive: true })
writeFileSync(join(off, 'red', 'acceptance-ledger-AC-1.log'), `HEAD: ${REVIEWED}\ngit status:\n(clean)\nwithout the mutation:\nexit: 0\nmutation: ${svc}: "totalCents >= 10_000" → "totalCents > 10_000"\nOrderServiceTest > an order of exactly 100 gets a tenth off() FAILED\nexit: 1\nred: an order of exactly 100 gets a tenth off\n`)
writeFileSync(join(off, 'red', 'acceptance-ledger-AC-2.log'), `HEAD: ${REVIEWED}\ngit status:\n(clean)\nwithout the mutation:\nexit: 0\nmutation: ${svc}: "else 0" → "else totalCents / 10"\nOrderServiceTest > an order below 100 gets no discount() FAILED\nexit: 1\nred: an order below 100 gets no discount\n`)
writeFileSync(join(off, 'red', 'CR-1.log'), `HEAD ${HEAD_SHA}\n\nOrderServiceTest > the label says from 100() FAILED\n    expected: <A tenth off orders from 100.00> but was: <A tenth off orders over 100.00>\n1 test completed, 1 failed\nred: the label says from 100\n`)
const logs = ['acceptance-ledger-AC-1.log', 'acceptance-ledger-AC-2.log', 'CR-1.log']
writeFileSync(join(off, 'red', 'recorded.sha256'), logs.map((name) => `${createHash('sha256').update(readFileSync(join(off, 'red', name))).digest('hex')}  ${name}\n`).join(''))
JS
