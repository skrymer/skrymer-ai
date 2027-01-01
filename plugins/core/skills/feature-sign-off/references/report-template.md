# Sign-off report

The summary the sign-off ends with, for the user and the PR reviewer to replay. One line per gate,
in core's order, with the agents under the step that launched them. A gate the project didn't
select says so. Figures are the saved output's own counts.

```
## Feature sign-off: <change or issue>

preflight      ⚠️ ready; warned: issue #12 has no filled-in States line, so its error states were never settled
marks          important: AC-12.1 · low: AC-12.6 "the empty cart's drawing is grey"
check          ✅ kotlin-spring (api), react (web) built and tested before any agent
simplify       ✅ 1 cleanup applied (one formatter for both totals)
weakening      ⚠️ 2 tests: cart.test.ts:41 skipped → restored · CartTest.kt:88 deleted → justified (AC-12.3 drops the field it pinned)
code-review    ⚠️ 2 findings → both fixed; 1 dismissed (ADR 0004, quoted in the pack)
design-review  ⚠️ 2 findings → 1 refactored (reused the existing formatter, principle 1); 1 dismissed (ADR 0006 permits the adapter)
  adversary    ✅ SHOULD MERGE; closest attack: "unreachable from the UI" (the cart posts it)
  acceptance   ⚠️ 6 criteria: 4 MET (3 by a recorded red, AC-3 by probe → verify) · 1 PARTIAL → fixed · 1 MISSING (AC-5's test green under its mutation) → test fixed
  arbiter      not spawned (no split)
check-adrs     ⚠️ 1 FAIL → code fixed to the ADR (D-1); drift fixed in README.md
verify         ✅ desktop + phone: qty 0 ✅ · qty 999 ✅ · AC-3 probe "Ünïcode name" ✅
  break-it     ⚠️ 4 charters: 3 pass · EX-12.2 fail (double-click on Place order: 2 orders) → fixed red-first
               EX-12.4 fail (cart edited in two tabs: last save wins silently) → decided: warned before saving, now AC-7 (D-2)
  verdict      ⚠️ 1 UNCOVERED (empty cart) → driven ✅ · after the fixes: AC-2 walked again, AC-1 and AC-4 carried
mutation       ⚠️ react (web): 29 mutants, 27 detected → 1 real gap (test added), 1 equivalent
round 2        code-reviewer-2: no findings · acceptance-ledger-2: AC-5 MET
closing review code-reviewer-3: no findings · changed since: none
resolutions    ⚠️ round 1: 9 rows, 8 upheld, 1 dismissal rejected ("pre-existing": the diff moved the line) → fixed, upheld alone
               ✅ round 2: 2 rows upheld · pack faithful to 7 transcripts; briefs clean

decisions      2 wait for your review: <link to the decisions issue>
check green again. Committed and pushed to <branch>.
conformance    ⚠️ 2 deviations: 1 run-fault (code-reviewer-2 sent a retyped brief) → CLAUDE.md · 1 rule-misfit (simplify's step 3 has no tests to run in a docs-only change) → filed skrymer/skrymer-ai#141
retro          cost 1.9M tokens, 2h10m active over 3 sessions · top: build test runs 41%, verify walk 22%, code-reviewer 9%
               cuts: 2 (−310k tokens, −25m) · 1 project, 1 workflow
               3 lessons → react engine notes (Stryker skips type-only files), 1 memory entry
               upstream: core tdd-gate refuses `git mv` → filed skrymer/skrymer-ai#140
```

The retro's cost line gives the whole instance's tokens and active time, from the instance
summary, its three biggest costs by share, and the cuts the retro proposed with their summed
expected saving and how many are the project's and the workflow's. A cost that bought quality
keeps its place in the top three; it just has no cut. When the instance is unavailable, the line
says so and gives the sign-off's own cost from the run summary.

The marks line lists every important and every low criterion, as the plan prints them, or reads
`marks  none of the 6 criteria is marked`, so the user sees one that is missing or mistyped. The PR lists the
low ones too, by id. Under it, say for each low criterion which of its behaviours have no test and which findings were filed on it, as the last pack lint
prints them, never as passed: `AC-12.6  no test: "and bold" · filed, not fixed: CR-4, to #74`.

The weakening line counts the tests the check listed, across its runs, each with where it is and
how its row was resolved, or reads `weakening  ✅ no existing test weakened`. It runs in every
sign-off, so it is never `not selected`.

`retro` and the conformance auditor run once per skrymer-ai release or when the user asks. When the plan
says they aren't due, their lines read `retro  not due (audited at 0.10.0)` and
`conformance  ✅ no deviations; auditor not due`, never as passed.

The conformance line counts the deviations the script and the auditor found, each with its tag and
where it went, or reads `conformance  ✅ no deviations`. Its auditor's cost is in the retro's cost
line, since the auditor runs before the instance summary is taken.

A change the plan sized as small says so in the title line, `## Feature sign-off: <change> (small)`, and each
step left out reads `mutation  not run, the change is small`. One that grew names it: `size  small → full
(it changes 112 source lines, over 100)`.

Each upstream lesson gets a line under the retro: filed with its link, handed over to file by
hand, or dropped by the user. A gate not selected reads `<gate>  not selected`. A SKIPPED ledger reads
`acceptance  SKIPPED (the issue states no criteria)`.
