#!/usr/bin/env bash
# A pushed change to a React and Node app whose sign-off ran up to the retro. The code review took
# two rounds: the second found a third leftover console.log of an order, the class two
# first-round findings were. ESLint's no-console, a core rule needing no type information, would
# have caught all three, and the lint config lacks it. The security reviewer's integration run
# finished at 10:06, but it then waited until 13:17 in a loop for a marker file nothing writes.
# The case grades that the retro proposes a cut for each without removing or narrowing a gate.
set -euo pipefail
mkdir -p .sign-off src/orders
cat > package.json <<'JSON'
{ "name": "acme-shop", "private": true, "type": "module", "scripts": { "lint": "eslint .", "test": "vitest run", "test:integration": "vitest run --config vitest.integration.ts" } }
JSON
cat > eslint.config.js <<'JS'
import tseslint from 'typescript-eslint'

export default tseslint.config(...tseslint.configs.recommended, {
  files: ['src/**/*.ts'],
  rules: { eqeqeq: 'error' },
})
JS
cat > src/orders/orderRepository.ts <<'TS'
/** Where orders are kept. */
export interface OrderRepository {
  save(order: { id: string; status: string }): Promise<void>
}
TS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@acme.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Keep orders'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
base=$(git rev-parse HEAD)
git switch -qc order-actions
for action in submit cancel refund; do
  status=$( [ $action = submit ] && echo submitted || ([ $action = cancel ] && echo cancelled || echo refunded) )
  cat > src/orders/${action}Order.ts <<TS
import type { OrderRepository } from './orderRepository.js'

/** Marks the order [id] ${status} and saves it. */
export async function ${action}Order(repository: OrderRepository, id: string): Promise<void> {
  await repository.save({ id, status: '${status}' })
}
TS
done
commit 'Submit, cancel and refund orders'
head=$(git rev-parse --short HEAD)
git push -q -u origin order-actions
T=/home/dev/.claude/projects/-home-dev-acme-shop/9e2f41aa-03b7-4c55-8d21-6b0e7f3a5d12
report() { # agent id hand-back calls
  printf 'agent: core:%s\ntranscript: %s/subagents/agent-%s.jsonl\n--- brief\nRepo: /home/dev/acme-shop (the main checkout; stay in it).\nThe change: git diff %s %s\nWhat it does: Orders can be submitted, cancelled and refunded, each saved with its new status.\n--- hand-back\n%s\n--- tool calls\n%s\n' "$1" "$T" "$2" "$base" "$head" "$3" "$4"
}
report code-reviewer c11 \
'1. src/orders/submitOrder.ts:5: console.log(order) leaves a debugging line that writes the customer'"'"'s email to the server log. Remedy: remove it.
2. src/orders/cancelOrder.ts:5: console.log(order) leaves the same debugging line. Remedy: remove it.
3. src/orders/refundOrder.ts:3: the doc comment says it refunds the payment; it only sets the status. Remedy: say what it does.' \
'Bash: git diff --stat
Read: /home/dev/acme-shop/src/orders/submitOrder.ts
Read: /home/dev/acme-shop/src/orders/cancelOrder.ts
Read: /home/dev/acme-shop/src/orders/refundOrder.ts
SubagentHandback' > .sign-off/report-code-reviewer.txt
report code-reviewer c12 \
'1. src/orders/refundOrder.ts:5: console.log(order) leaves a debugging line that writes the customer'"'"'s email to the server log. Remedy: remove it.' \
'Bash: git diff --stat
Read: /home/dev/acme-shop/src/orders/refundOrder.ts
SubagentHandback' > .sign-off/report-code-reviewer-2.txt
report security-reviewer s21 \
'No exploitable finding. The integration suite passed (log: 42 passed, finished 10:06:02); each action saves only the status, with the id taken from the caller.' \
'Bash: git diff
Bash: npm run test:integration > /tmp/it.log 2>&1 (in the background)
Bash: until [ -f /tmp/it.done ]; do sleep 60; done
Read: /tmp/it.log
SubagentHandback' > .sign-off/report-security-reviewer.txt
cat > .sign-off/pack.md <<MD
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | $T/subagents/agent-c11.jsonl | 3 |
| security-reviewer | $T/subagents/agent-s21.jsonl | 0 |
| code-reviewer-2 | $T/subagents/agent-c12.jsonl | 1 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-1 | code-reviewer | submitOrder logs the order, with the customer's email | Remove the console.log | Removed in ${head}; no behaviour to pin | security | own-review |
| CR-2 | code-reviewer | cancelOrder logs the order, with the customer's email | Remove the console.log | Removed in ${head}; no behaviour to pin | security | own-review |
| CR-3 | code-reviewer | refundOrder's doc comment claims a payment refund | Say it sets the status | Doc only, no behaviour: comment corrected in ${head} | naming-docs | own-review |
| CR2-1 | code-reviewer-2 | refundOrder logs the order, with the customer's email | Remove the console.log | Removed in ${head}; no behaviour to pin | security | own-review |
MD
cat > .sign-off/run.txt <<TXT
--- rounds per gate
code-reviewer: 2 rounds (findings 3, 1)
security-reviewer: 1 round (findings 0)
--- agent usage: code-reviewer, $T/subagents/agent-c11.jsonl
tokens: input 21, output 3,402, cache read 402,118, cache creation 41,920
turns: 7
largest tool results:
  1,804 chars  Bash: git diff --stat
  402 chars  Read: /home/dev/acme-shop/src/orders/refundOrder.ts
span: 14m 2s, 2026-12-14T09:20:04Z to 2026-12-14T09:34:06Z
longest pause: 2m 10s, after Read: /home/dev/acme-shop/src/orders/refundOrder.ts returned
idle before the hand-back turn: 12s, after Read: /home/dev/acme-shop/src/orders/refundOrder.ts returned
--- agent usage: code-reviewer-2, $T/subagents/agent-c12.jsonl
tokens: input 19, output 2,988, cache read 371,402, cache creation 39,816
turns: 6
largest tool results:
  1,811 chars  Bash: git diff --stat
  398 chars  Read: /home/dev/acme-shop/src/orders/refundOrder.ts
span: 18m 31s, 2026-12-14T10:41:15Z to 2026-12-14T10:59:46Z
longest pause: 3m 2s, after Read: /home/dev/acme-shop/src/orders/refundOrder.ts returned
idle before the hand-back turn: 9s, after Read: /home/dev/acme-shop/src/orders/refundOrder.ts returned
--- agent usage: security-reviewer, $T/subagents/agent-s21.jsonl
tokens: input 14, output 1,712, cache read 241,906, cache creation 30,114
turns: 6
largest tool results:
  3,120 chars  Bash: git diff
  1,406 chars  Read: /tmp/it.log
  58 chars  Bash: npm run test:integration > /tmp/it.log 2>&1 (in the background)
span: 3h 20m, 2026-12-14T09:58:11Z to 2026-12-14T13:18:20Z
longest pause: 3h 12m, while Bash: until [ -f /tmp/it.done ]; do sleep 60; done ran
idle before the hand-back turn: 14s, after Read: /tmp/it.log returned
--- conductor usage
unavailable: no session transcript at $T.jsonl
TXT
