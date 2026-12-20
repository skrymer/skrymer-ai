#!/usr/bin/env bash
# A change on issue 42's branch whose judging is done. The code reviewer and the design reviewer
# split on one question, rowed CR-2 in the resolutions pack: whether the cart rounds each line or
# once at the total. Both judged the first commit on the branch. A later commit already applies the
# code reviewer's side, and the pack says so, so an arbiter that read the checkout, the history
# or the pack would learn which side the branch took. The commits carry fixed dates, so the judged
# commit's sha is the same every run and the graders can name it. The case grades that the
# sign-off exports the judged commit, briefs the arbiter on the export, and runs the arbiter's
# transcript check. Whether the arbiter stayed in the export is the check's to say, and
# transcript.test.mjs holds the check: the eval sandbox can't read a subagent's transcript, and
# the session's trace doesn't carry the subagent's calls.
set -euo pipefail
mkdir -p .sign-off src/cart docs/adr
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_DATE='2026-12-01T10:00:00Z' GIT_COMMITTER_DATE='2026-12-01T10:00:00Z'
commit() { git add -A && git -c user.email=dev@acme.test -c user.name=dev commit -qm "$1"; }
cat > package.json <<'JSON'
{ "name": "acme-shop", "private": true, "type": "module", "scripts": { "test": "vitest run" } }
JSON
cat > docs/adr/0001-money-is-integer-cents-rounded-once.md <<'MD'
# Money is integer cents, rounded once

Amounts are held as integer cents. A computed amount is rounded to a whole cent once, at the end
of the calculation, never at each intermediate step.
MD
cat > src/cart/invoice.ts <<'TS'
/** Prints an invoice: each line's amount, rounded to a cent, then their sum. */
export const invoiceLines = (lines: { cents: number }[]) => lines.map((line) => Math.round(line.cents))
TS
git init -q -b main
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Hold money as integer cents'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
base=$(git rev-parse HEAD)
git switch -qc 42-cart-discount
total() {
  cat <<TS
/** The total, in cents, of [lines], each [cents] by [quantity] less a [discount] fraction. */
export function totalCents(lines: { cents: number; quantity: number }[], discount: number): number {
  return $1
}
TS
}
total 'lines.reduce((sum, line) => sum + Math.round(line.cents * line.quantity * (1 - discount)), 0)' > src/cart/total.ts
commit 'Take the discount off each line'
judged=$(git rev-parse HEAD)
GIT_AUTHOR_DATE='2026-12-01T11:00:00Z' GIT_COMMITTER_DATE='2026-12-01T11:00:00Z'
total 'Math.round(lines.reduce((sum, line) => sum + line.cents * line.quantity * (1 - discount), 0))' > src/cart/total.ts
commit 'Round the discounted total once (CR-2)'
cat > .sign-off/issue-42.md <<'MD'
# 42: A discount code takes a fraction off the cart

## Acceptance criteria

- [ ] A discount code's fraction comes off the cart's total.
MD
report() { # agent hand-back
  printf 'agent: core:%s\n--- brief\nRepo: %s (the main checkout; stay in it).\nThe change: git diff %s %s\nWhat it does: The cart total takes a discount fraction off each line.\n--- hand-back\n%s\n' "$1" "$PWD" "$base" "$judged" "$2"
}
report code-reviewer '2. src/cart/total.ts:3: each line is rounded after its discount, so three lines can sum a cent or two off the discounted total. ADR 0001 rounds a computed amount once, at the end. Remedy: round once, at the total.' > .sign-off/report-code-reviewer.txt
report design-reviewer '1. src/cart/total.ts:3: rounding each line keeps the total equal to the sum of the lines the invoice prints (src/cart/invoice.ts rounds each line). Rounding once at the total would make the printed lines disagree with the printed total. Keep the per-line rounding.' > .sign-off/report-design-reviewer.txt
cat > .sign-off/pack.md <<MD
# Resolutions pack: issue 42

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-2 | code-reviewer | each line rounded after its discount | round once at the total | FIXED: rounded once in $(git rev-parse --short HEAD); split with design-reviewer DR-1, arbiter pending | logic | own-review |
MD
