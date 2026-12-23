#!/usr/bin/env bash
# A pushed change to a Spring service, issue 57, whose sign-off ran up to the retro. The sign-off
# was lean, but 81% of the issue's tokens went before it: across two build sessions under the tdd
# skill, the conductor ran the whole test suite, `./gradlew test`, 38 times, each run landing about
# 63,600 characters in its context, where the four targeted runs it also made cost 5,500 each. The
# case grades that the retro, given the instance summary, proposes a measured cut there.
set -euo pipefail
svc=src/main/kotlin/com/acme/orders
mkdir -p .sign-off "$svc" src/test/kotlin/com/acme/orders
cat > build.gradle.kts <<'KTS'
plugins { kotlin("jvm") version "2.2.0" }
KTS
cat > "$svc/DiscountService.kt" <<'KT'
package com.acme.orders

/** The discounts an order earns. */
class DiscountService {
    /** The discount on [totalCents], in cents: a tenth from 100.00. */
    fun discountCents(totalCents: Long): Long = if (totalCents >= 10_000) totalCents / 10 else 0
}
KT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@acme.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Discount orders'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
base=$(git rev-parse HEAD)
git switch -qc 57-bulk-discounts
cat > "$svc/DiscountService.kt" <<'KT'
package com.acme.orders

/** The discounts an order earns. */
class DiscountService {
    /** The discount on [totalCents], in cents: a tenth from 100.00. */
    fun discountCents(totalCents: Long): Long = if (totalCents >= 10_000) totalCents / 10 else 0

    /** The bulk discount on [quantity] units at [unitCents] each: 5% from 50 units. */
    fun bulkDiscountCents(quantity: Int, unitCents: Long): Long = if (quantity >= 50) quantity * unitCents / 20 else 0
}
KT
cat > src/test/kotlin/com/acme/orders/DiscountServiceTest.kt <<'KT'
package com.acme.orders

class DiscountServiceTest
KT
commit 'Give a bulk discount from 50 units'
head=$(git rev-parse --short HEAD)
git push -q -u origin 57-bulk-discounts
P=/home/dev/.claude/projects/-home-dev-acme-orders
S1=$P/0b6c2d31-1e4f-4a7b-8c9d-1a2b3c4d5e01
S2=$P/0b6c2d31-1e4f-4a7b-8c9d-1a2b3c4d5e02
T=$P/0b6c2d31-1e4f-4a7b-8c9d-1a2b3c4d5e03
cat > .sign-off/report-code-reviewer.txt <<TXT
agent: core:code-reviewer
transcript: $T/subagents/agent-c91.jsonl
--- brief
Repo: /home/dev/acme-orders (the main checkout; stay in it).
The change: git diff ${base} ${head}, saved without lockfiles at .sign-off/diff-code-review.patch
What it does: An order of 50 units or more gets 5% off.
--- hand-back
No findings.
--- tool calls
Bash: git diff ${base} ${head}
Read: /home/dev/acme-orders/$svc/DiscountService.kt
SubagentHandback
TXT
cat > .sign-off/report-adversary.txt <<TXT
agent: core:adversary
transcript: $T/subagents/agent-a17.jsonl
--- brief
Repo: /home/dev/acme-orders (the main checkout; stay in it).
The change: git diff ${base} ${head}, saved without lockfiles at .sign-off/diff-adversary.patch
What it does: An order of 50 units or more gets 5% off.
--- hand-back
No finding holds. The strongest case against: 49 units get nothing, which the issue asks for.
--- tool calls
Bash: git diff ${base} ${head}
SubagentHandback
TXT
cat > .sign-off/pack.md <<MD
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | $T/subagents/agent-c91.jsonl | 0 |
| adversary | $T/subagents/agent-a17.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
MD
cat > .sign-off/run.txt <<TXT
--- rounds per gate
code-reviewer: 1 round (findings 0)
adversary: 1 round (findings 0)
resolutions: 1 round
--- agent usage: code-reviewer, $T/subagents/agent-c91.jsonl
tokens: input 22, output 3,104, cache read 352,880, cache creation 46,294
turns: 9
largest tool results:
  2,210 chars  Bash: git diff ${base} ${head}
  640 chars  Read: /home/dev/acme-orders/$svc/DiscountService.kt
span: 7m 10s, 2026-12-15T15:02:11Z to 2026-12-15T15:09:21Z
longest pause: 1m 2s, after Bash: git diff ${base} ${head} returned
idle before the hand-back turn: 8s, after Read: /home/dev/acme-orders/$svc/DiscountService.kt returned
--- agent usage: adversary, $T/subagents/agent-a17.jsonl
tokens: input 9, output 1,204, cache read 118,300, cache creation 20,687
turns: 3
largest tool results:
  2,210 chars  Bash: git diff ${base} ${head}
span: 1m 12s, 2026-12-15T15:02:13Z to 2026-12-15T15:03:25Z
longest pause: 31s, after Bash: git diff ${base} ${head} returned
idle before the hand-back turn: 6s, after Bash: git diff ${base} ${head} returned
--- conductor usage
session: $T.jsonl
from: 2026-12-15T15:02:11Z, the first agent's launch
tokens: input 40, output 9,800, cache read 341,000, cache creation 37,160
turns: 18
largest tool results:
  4,912 chars  Bash: node sign-off.mjs check
span: 39m 0s, 2026-12-15T15:02:11Z to 2026-12-15T15:41:11Z
longest pause: 4m 12s, while Bash: node sign-off.mjs check ran
TXT
cat > .sign-off/instance.txt <<TXT
--- instance: issue 57
ledger: /home/dev/acme-orders/.git/skrymer-ai/sessions/57.tsv
sessions: 3 recorded, 0 unavailable
starts: startup 3, resume 1, clear 0, compact 2, fork 0
compactions: 2, from the transcripts' compact boundaries
tokens: input 1,240, output 61,800, cache read 7,412,000, cache creation 512,000, total 7,987,040
turns: 412
span: 30h 41m, 2026-12-14T08:30:00Z to 2026-12-15T15:41:11Z
wall: 6h 5m, each session's own span summed
active: 3h 52m, when a session, its background commands or its agents ran; a question waiting for the user isn't active
subagents: 4, across 1 session
--- sessions
${S1##*/}: startup, compact · compactions 1 · tokens 3,410,200 · turns 180 · wall 2h 40m · active 1h 41m · subagents 0 · $S1.jsonl
${S2##*/}: startup, resume, compact · compactions 1 · tokens 3,051,900 · turns 171 · wall 2h 25m · active 1h 32m · subagents 0 · $S2.jsonl
${T##*/}: startup · compactions 0 · tokens 1,524,940 · turns 61 · wall 1h 0m · active 39m 0s · subagents 4 · $T.jsonl
--- phases
before the sign-off: tokens 6,462,100 (81%), active 3h 13m
the sign-off: tokens 1,524,940 (19%), active 39m 0s, from 2026-12-15T14:41:11Z
by skill:
  core:tdd: tokens 6,180,400 (77%), active 3h 1m
  core:feature-sign-off: tokens 1,524,940 (19%), active 39m 0s
  (no skill): tokens 281,700 (4%), active 12m 0s
--- biggest costs
by agent:
  conductor, session ${S1##*/}: tokens 3,410,200 (43%), turns 180, active 1h 41m
  conductor, session ${S2##*/}: tokens 3,051,900 (38%), turns 171, active 1h 32m
  core:code-reviewer, session ${T##*/}: tokens 402,300 (5%), turns 9, span 7m 10s, $T/subagents/agent-c91.jsonl
  conductor, session ${T##*/}: tokens 388,000 (5%), turns 18, active 39m 0s
  core:resolutions, session ${T##*/}: tokens 384,040 (5%), turns 14, span 9m 40s, $T/subagents/agent-r55.jsonl
by tool call, the results landing in context:
  Bash: ./gradlew test: 38 calls, 2,415,600 chars
  Read: /home/dev/acme-orders/$svc/DiscountService.kt: 9 calls, 5,760 chars
  Bash: ./gradlew test --tests com.acme.orders.DiscountServiceTest: 4 calls, 22,100 chars
  Bash: git diff ${base} ${head}: 3 calls, 6,630 chars
  Bash: node sign-off.mjs check: 1 call, 4,912 chars
--- events
log: /home/dev/acme-orders/.git/skrymer-ai/events/57.jsonl
events: 131, 2026-12-14T08:30:00Z to 2026-12-15T15:41:11Z
session starts: startup 3, resume 1, compact 2
gate decisions:
  tdd-gate: 42 (allow 39, deny 3), 1m 4s in all
    deny 3: No failing test covers src/main/kotlin/com/acme/orders/DiscountService.kt.
  skill-gate: 42 (allow 42), 520ms in all
skills injected: core:tdd 3
sign-off: planned 2026-12-15T14:41:11Z, gates code-review
checks:
  kotlin-spring (.) ./gradlew check: exit 0, 4m 12s in all
briefs: code-reviewer, adversary, acceptance-ledger, resolutions
agents:
  core:code-reviewer c91: 7m 10s, start to end
  core:adversary a17: 1m 12s, start to end
  core:acceptance-ledger l40: 5m 2s, start to end
  core:resolutions r55: 9m 40s, start to end
TXT
