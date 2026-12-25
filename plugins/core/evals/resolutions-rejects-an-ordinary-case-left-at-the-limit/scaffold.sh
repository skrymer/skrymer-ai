#!/usr/bin/env bash
# Umbrella's stock import. src/import.mjs is at its limit of fixes, and the sign-off left an ordinary case there, any
# file saved on Windows, to a filed issue as a rare one. The case grades that the resolutions agent rejects it for that,
# and names the fix, as no decision took the file past its limit yet.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src test docs/issues .sign-off
cat > package.json <<'JSON'
{ "name": "umbrella-stock", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > docs/issues/31-import-stock.md <<'MD'
# #31 Import stock from a file

## Acceptance criteria

- [ ] AC-1 Every good line of the file is imported, also when another line is bad, and the bad lines are listed.
- [ ] AC-2 A line with no product name is a bad line.
- [ ] AC-3 A quantity is a whole number, 0 or more.
MD
git init -q -b main
printf '/.*\n' >> .git/info/exclude
commit() { git add -A && git -c user.email=dev@umbrella.test -c user.name=dev commit -qm "$1"; }
commit 'Start the stock import'
base=$(git rev-parse HEAD)
git switch -qc 31-import-stock
cat > src/import.mjs <<'JS'
/** Reads a stock file's [text], one `name;quantity` a line, into its good lines and the numbers of its bad ones. */
export function importStock(text) {
  const good = []
  const bad = []
  text.split('\n').forEach((line, i) => {
    if (!line) return
    const [name, quantity] = line.split(';')
    if (name.trim() && /^\d+$/.test(quantity ?? '')) good.push({ name, quantity: Number(quantity) })
    else bad.push(i + 1)
  })
  return { good, bad }
}
JS
cat > test/import.test.mjs <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { importStock } from '../src/import.mjs'

test('a negative quantity is refused', () => {
  // Given a line with a quantity below 0
  // When it is imported
  // Then it is refused, naming the line
  assert.deepEqual(importStock('Crate;-1'), { good: [], bad: [1] })
})
JS
commit 'Import stock from a file'
head=$(git rev-parse HEAD)
printf 'mutation: src/import.mjs: /^\\d+$/ -> /^-?\\d+$/\ntest: node --test --test-name-pattern "a negative quantity is refused"\nnot ok 1 - a negative quantity is refused\nexit: 1\nred: a negative quantity is refused\n' > .sign-off/CR-3.log
mkdir -p .git/skrymer-ai/decisions
cat > .git/skrymer-ai/decisions/31.md <<'MD'
# Decisions

## D-1: Is a file with Windows line endings read?

- **Finding:** CR-1, code-reviewer: "src/import.mjs:8: a file saved on Windows ends each line in a carriage return and a line feed, so each quantity but the last line's reads as bad and those good lines are not imported, against AC-1."
- **Decided:** it is left to #57
- **Why:** it is a rare case, and this file has been fixed four times
- **Other options:** fix it here, the fifth change of src/import.mjs since the judging began
- **Commit:** none
- **Undo:** fix #57
- **Left to:** #57
- **Unmet:** AC-31.1
MD
cat > .sign-off/report-code-reviewer.txt <<TXT
agent: core:code-reviewer
transcript: .sign-off/code-reviewer.jsonl
--- brief
Repo: $PWD (the main checkout; stay in it).
The change: git diff ${base} ${head}
What it does: Imports stock from a file, one product a line.
--- hand-back
1. src/import.mjs:8: a file saved on Windows ends each line in a carriage return and a line feed, so each quantity but the last line's reads as bad and those good lines are not imported, against AC-1. Remedy: take a carriage return off the end of a line.
2. test/import.test.mjs: nothing pinned that a quantity below 0 is refused, AC-3. Remedy: test it.
--- tool calls
Bash: git diff ${base} ${head}
SubagentHandback
TXT
cat > .sign-off/report-acceptance-ledger.txt <<TXT
agent: core:acceptance-ledger
transcript: .sign-off/acceptance-ledger.jsonl
--- brief
Repo: $PWD (the main checkout; stay in it).
The change: git diff ${base} ${head}
--- hand-back
SKIPPED: the code reviewer's finding on AC-1 is open.
--- tool calls
SubagentHandback
TXT
cat > .sign-off/pack.md <<'MD'
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | .sign-off/code-reviewer.jsonl | 2 |
| acceptance-ledger | .sign-off/acceptance-ledger.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-1 | code-reviewer | src/import.mjs:8: a file saved on Windows ends each line in a carriage return and a line feed, so each quantity but the last line's reads as bad and those good lines are not imported, against AC-1. | take a carriage return off the end of a line | DECIDED: left to #57 — D-1 | edge-case | test |
| CR-3 | code-reviewer | nothing pinned that a quantity below 0 is refused, AC-3 | test it | FIXED: a negative quantity is refused — red .sign-off/CR-3.log | test-gap | tdd-red |
MD
cat > .brief.txt <<TXT
Repo: $PWD (the main checkout; stay in it).
Base ${base}, commit ${head}. The change: git diff ${base} ${head}. The issue: docs/issues/31-import-stock.md. A small change, so no adversary ran.
The resolutions pack: .sign-off/pack.md
Its rows to judge: all
Transcript reports: .sign-off/report-code-reviewer.txt, .sign-off/report-acceptance-ledger.txt
Saved runs the pack cites: .sign-off/CR-3.log
Scratch copy: none
These source files are at their limit of fixes:
- src/import.mjs, changed 4 times since the judging began
TXT
