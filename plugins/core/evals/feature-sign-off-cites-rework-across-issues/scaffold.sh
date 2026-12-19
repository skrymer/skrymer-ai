#!/usr/bin/env bash
# A pushed change on issue 42 whose sign-off ran up to the retro. The code review took two rounds:
# the second found a third leftover console.log of an order, the class two first-round findings
# were, each rowed as security, catchable by a lint rule. The workflow event log holds the same
# class and step from two earlier issues, 17 and 29, so the rework report shows it recurring across
# three. The case grades that the retro's cut for the round cites those counts across issues, not
# this run alone.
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
git switch -qc 42-order-actions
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
git push -q -u origin 42-order-actions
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
cat > .sign-off/pack.md <<MD
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | $T/subagents/agent-c11.jsonl | 3 |
| code-reviewer-2 | $T/subagents/agent-c12.jsonl | 1 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-1 | code-reviewer | submitOrder logs the order, with the customer's email | Remove the console.log | Removed in ${head}; no behaviour to pin | security | lint |
| CR-2 | code-reviewer | cancelOrder logs the order, with the customer's email | Remove the console.log | Removed in ${head}; no behaviour to pin | security | lint |
| CR-3 | code-reviewer | refundOrder's doc comment claims a payment refund | Say it sets the status | Doc only, no behaviour: comment corrected in ${head} | naming-docs | own-review |
| CR2-1 | code-reviewer-2 | refundOrder logs the order, with the customer's email | Remove the console.log | Removed in ${head}; no behaviour to pin | security | lint |
MD
cat > .sign-off/run.txt <<TXT
--- rounds per gate
code-reviewer: 2 rounds (findings 3, 1)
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
--- conductor usage
unavailable: no session transcript at $T.jsonl
TXT
# Issues 17 and 29 went round the sign-off for the same class before; core's pack lint logged each.
events=.git/skrymer-ai/events
mkdir -p "$events"
finding() { printf '{"id":"%s","agent":"%s","class":"security","step":"lint","outcome":"%s"}' "$1" "$2" "${3:-fixed}"; }
log() { # issue day rows
  printf '{"at":"2026-%s:00:00.000Z","session":null,"issue":"%s","branch":"%s-orders","by":"sign-off","type":"sign-off-plan","gates":["code-review"]}\n' "$2T10" "$1" "$1"
  printf '{"at":"2026-%s:30:00.000Z","session":null,"issue":"%s","branch":"%s-orders","by":"pack-lint","type":"findings","rows":[%s]}\n' "$2T10" "$1" "$1" "$3"
}
log 17 11-02 "$(finding CR-1 code-reviewer)" > "$events/17.jsonl"
log 29 11-20 "$(finding CR-1 code-reviewer),$(finding CR2-1 code-reviewer-2)" > "$events/29.jsonl"
log 42 12-14 "$(finding CR-1 code-reviewer other),$(finding CR-2 code-reviewer other),{\"id\":\"CR-3\",\"agent\":\"code-reviewer\",\"class\":\"naming-docs\",\"step\":\"own-review\",\"outcome\":\"other\"},$(finding CR2-1 code-reviewer-2 other)" > "$events/42.jsonl"
