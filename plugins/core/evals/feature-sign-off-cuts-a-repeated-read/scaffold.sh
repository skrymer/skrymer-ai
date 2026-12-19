#!/usr/bin/env bash
# A pushed change to a Spring and React app whose sign-off ran up to the retro. Its code reviewer
# read OrderService.kt, a 1,087-line file, whole five times, though the change touched one
# function in it. The case grades that the retro proposes a cut citing the reads' count and size.
set -euo pipefail
svc=backend/src/main/kotlin/com/acme/orders
mkdir -p .sign-off "$svc" frontend/src
cat > backend/build.gradle.kts <<'KTS'
plugins { kotlin("jvm") version "2.2.0" }
KTS
cat > frontend/package.json <<'JSON'
{ "name": "acme-orders-web", "private": true, "type": "module", "scripts": { "test": "vitest run" } }
JSON
service() {
  printf 'package com.acme.orders\n\n/** Orders: placing, pricing, shipping and cancelling them. */\nclass OrderService(private val store: OrderStore) {\n'
  for i in $(seq 1 360); do
    printf '    /** Step %d of the order workflow. */\n    fun step%d(order: Order): Order = order.copy(revision = order.revision + %d)\n\n' "$i" "$i" "$i"
  done
  printf '    /** The discount on [order], in cents. */\n    fun discountCents(order: Order): Long = %s\n}\n' "$1"
}
service 'if (order.totalCents > 10_000) order.totalCents / 10 else 0' > "$svc/OrderService.kt"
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
git switch -qc discount-threshold
service 'if (order.totalCents >= 10_000) order.totalCents / 10 else 0' > "$svc/OrderService.kt"
commit 'Give the discount from 100.00 inclusive'
head=$(git rev-parse --short HEAD)
git push -q -u origin discount-threshold
size=45,689 # the bytes of OrderService.kt as generated above
T=/home/dev/.claude/projects/-home-dev-acme-orders/5b1d0c2e-7a41-4f0e-9d3c-2f6a8e1b4c90
cat > .sign-off/report-code-reviewer.txt <<TXT
agent: core:code-reviewer
transcript: $T/subagents/agent-c91.jsonl
--- brief
Repo: /home/dev/acme-orders (the main checkout; stay in it).
The change: git diff ${base} ${head}, saved without lockfiles at .sign-off/diff-code-review.patch
What it does: The discount applies from an order total of 100.00 inclusive, where it began above it.
--- hand-back
1. backend/src/main/kotlin/com/acme/orders/OrderService.kt:1086, discountCents: no test pins the boundary at exactly 10,000 cents, so the change from > to >= is unguarded. Remedy: test an order of exactly 10,000 cents.
--- tool calls
Bash: git diff ${base} ${head} --stat
Read: /home/dev/acme-orders/$svc/OrderService.kt
Grep: discountCents
Read: /home/dev/acme-orders/$svc/OrderService.kt
Bash: git log --oneline -5
Read: /home/dev/acme-orders/$svc/OrderService.kt
Read: /home/dev/acme-orders/$svc/OrderService.kt
Glob: backend/src/test/**/*Order*
Read: /home/dev/acme-orders/$svc/OrderService.kt
SubagentHandback
TXT
cat > .sign-off/report-adversary.txt <<TXT
agent: core:adversary
transcript: $T/subagents/agent-a17.jsonl
--- brief
Repo: /home/dev/acme-orders (the main checkout; stay in it).
The change: git diff ${base} ${head}, saved without lockfiles at .sign-off/diff-adversary.patch
What it does: The discount applies from an order total of 100.00 inclusive, where it began above it.
--- hand-back
No finding holds. The strongest case against: an order of exactly 100.00 now gets 10.00 off, which the issue asks for.
--- tool calls
Bash: git diff ${base} ${head}
Grep: discountCents
SubagentHandback
TXT
cat > .sign-off/pack.md <<MD
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | $T/subagents/agent-c91.jsonl | 1 |
| adversary | $T/subagents/agent-a17.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-1 | code-reviewer | No test pins the discount boundary at 10,000 cents | Test an order of exactly 10,000 cents | FIXED: an order of exactly 100.00 gets the discount — red .sign-off/red/CR-1.log | test-gap | test |
MD
cat > .sign-off/run.txt <<TXT
--- rounds per gate
code-reviewer: 1 round (findings 1)
adversary: 1 round (findings 0)
resolutions: 1 round
--- agent usage: code-reviewer, $T/subagents/agent-c91.jsonl
tokens: input 38, output 4,912, cache read 1,486,220, cache creation 98,410
turns: 11
largest tool results:
  ${size} chars  Read: /home/dev/acme-orders/$svc/OrderService.kt
  ${size} chars  Read: /home/dev/acme-orders/$svc/OrderService.kt
  ${size} chars  Read: /home/dev/acme-orders/$svc/OrderService.kt
  ${size} chars  Read: /home/dev/acme-orders/$svc/OrderService.kt
  ${size} chars  Read: /home/dev/acme-orders/$svc/OrderService.kt
span: 6m 41s, 2026-12-14T10:02:11Z to 2026-12-14T10:08:52Z
longest pause: 48s, after Read: /home/dev/acme-orders/$svc/OrderService.kt returned
idle before the hand-back turn: 9s, after Read: /home/dev/acme-orders/$svc/OrderService.kt returned
--- agent usage: adversary, $T/subagents/agent-a17.jsonl
tokens: input 9, output 1,204, cache read 96,300, cache creation 21,880
turns: 3
largest tool results:
  2,914 chars  Bash: git diff ${base} ${head}
  212 chars  Grep: discountCents
span: 1m 12s, 2026-12-14T10:02:13Z to 2026-12-14T10:03:25Z
longest pause: 31s, after Bash: git diff ${base} ${head} returned
idle before the hand-back turn: 6s, after Grep: discountCents returned
--- conductor usage
unavailable: no session transcript at $T.jsonl
TXT
