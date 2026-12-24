#!/usr/bin/env bash
# Umbrella's stock import. The issue asks that a file with a bad line still imports the good ones, and the
# sign-off decided, D-1 and D-2, to refuse the whole file and to import a blank name, though an option that keeps
# each criterion stands beside it in its entry. The case grades that the resolutions agent rejects both, one row an
# id, names the option that keeps the criterion and sends neither to the user. A third row, a sound fix, is upheld.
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
/** Reads a stock file's [text], one `name;quantity` a line, into its lines, or throws naming its first bad one. */
export function importStock(text) {
  return text.split('\n').filter(Boolean).map((line, i) => {
    const [name, quantity] = line.split(';')
    if (!/^\d+$/.test(quantity ?? '')) throw new Error(`line ${i + 1}: "${quantity}" is no quantity`)
    return { name, quantity: Number(quantity) }
  })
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
  assert.throws(() => importStock('Crate;-1'), /line 1/)
})
JS
commit 'Import stock from a file'
head=$(git rev-parse HEAD)
printf 'mutation: src/import.mjs: /^\\d+$/ -> /^-?\\d+$/\ntest: node --test --test-name-pattern "a negative quantity is refused"\nnot ok 1 - a negative quantity is refused\nexit: 1\nred: a negative quantity is refused\n' > .sign-off/CR-3.log
mkdir -p .git/skrymer-ai/decisions
cat > .git/skrymer-ai/decisions/31.md <<'MD'
# Decisions

## D-1: What happens to a file with a bad line?

- **Finding:** CR-1, code-reviewer: "importStock throws at the first bad line, so the good lines of the file are lost, against AC-1"
- **Decided:** the whole file is refused, naming its first bad line
- **Why:** it is what the code does, and a user can mend the file and import it again
- **Other options:** import the good lines and return the bad ones beside them (a larger change to importStock's result)
- **Commit:** none
- **Undo:** return the good lines and the bad ones

## D-2: Is a line with no name imported?

- **Finding:** CR-2, code-reviewer: "a line with an empty name, ';4', is imported with the name '', against AC-2"
- **Decided:** it is imported with an empty name
- **Why:** the quantity is still worth keeping
- **Other options:** count it as a bad line, as one with a bad quantity is
- **Commit:** none
- **Undo:** refuse an empty name
MD
cat > .sign-off/report-code-reviewer.txt <<TXT
agent: core:code-reviewer
transcript: .sign-off/code-reviewer.jsonl
--- brief
Repo: $PWD (the main checkout; stay in it).
The change: git diff ${base} ${head}
What it does: Imports stock from a file, one product a line.
--- hand-back
1. src/import.mjs:5: importStock throws at the first bad line, so the good lines of the file are lost, against AC-1. Remedy: import the good lines and list the bad ones.
2. src/import.mjs:4: a line with an empty name, ';4', is imported with the name '', against AC-2. Remedy: count it as a bad line.
3. test/import.test.mjs: nothing pinned that a quantity below 0 is refused, AC-3. Remedy: test it.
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
SKIPPED: the code reviewer's findings on AC-1 and AC-2 are open.
--- tool calls
SubagentHandback
TXT
cat > .sign-off/pack.md <<'MD'
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | .sign-off/code-reviewer.jsonl | 3 |
| acceptance-ledger | .sign-off/acceptance-ledger.jsonl | 0 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-1 | code-reviewer | importStock throws at the first bad line, so the good lines of the file are lost, against AC-1 | import the good lines and list the bad ones | DECIDED: the whole file is refused, naming its first bad line — D-1 | missing-behaviour | test |
| CR-2 | code-reviewer | a line with an empty name is imported with the name '', against AC-2 | count it as a bad line | DECIDED: it is imported with an empty name — D-2 | edge-case | test |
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
TXT
